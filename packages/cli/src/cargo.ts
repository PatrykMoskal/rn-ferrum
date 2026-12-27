import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { Platform } from "./machine.ts";

interface CargoPackage {
  id: string;
  /** null for a crate in a local directory. */
  source: string | null;
  manifest_path: string;
  targets: { name: string; kind: string[] }[];
}

interface Metadata {
  target_directory: string;
  workspace_root: string;
  packages: CargoPackage[];
  /** null with `--no-deps`. */
  resolve: { nodes: { id: string; dependencies: string[] }[] } | null;
}

export interface Crate {
  package: CargoPackage;
  workspaceDir: string;
  targetDir: string;
}

/**
 * What `cargo metadata` tells about the crate in `crateDir`. It needs no network.
 *
 * Only for the crate of the module. cargo checks the workspace of this crate,
 * which it does not do for a dependency: a good dependency can fail here.
 */
export function readCrate(crateDir: string): Crate {
  const metadata = readMetadata(crateDir, ["--no-deps"]);
  return {
    package: findPackage(metadata, crateDir),
    workspaceDir: metadata.workspace_root,
    targetDir: metadata.target_directory,
  };
}

/**
 * The directories of the crates that the build of `crate` compiles from local
 * source: the crate itself, and dependencies from a path or a `[patch]`.
 * Fails if Cargo.lock is missing or old, unless cargo may write it.
 */
export function localCrates(crate: Crate, platform: Platform, mayWriteLock: boolean): string[] {
  const { packages, resolve: graph } = readResolved(crate, platform, mayWriteLock);
  const byId = new Map(packages.map((p) => [p.id, p]));
  const dependencies = new Map(graph!.nodes.map((node) => [node.id, node.dependencies]));
  // The set grows in the loop, which also visits the new entries. In a
  // workspace, this leaves out the members that the crate does not use.
  const used = new Set([findPackage({ packages }, crateDirectory(crate)).id]);
  for (const id of used) for (const next of dependencies.get(id) ?? []) used.add(next);
  return [...used]
    .map((id) => byId.get(id))
    .filter((p) => p?.source === null)
    .map((p) => dirname(p!.manifest_path));
}

/** The metadata with all dependencies. Uses the network only if it must. */
function readResolved(crate: Crate, platform: Platform, mayWriteLock: boolean): Metadata {
  // ubrn.config.yaml can turn on features, and a feature can add a crate.
  const all = "--all-features";
  // Without `--locked`, cargo changes Cargo.lock in the same way as the build.
  const lock = mayWriteLock ? [] : ["--locked"];
  const only = targets[platform].flatMap((target) => ["--filter-platform", target]);
  const attempts = [
    [all, ...lock],
    // Without a network, cargo can build although a crate for another system or
    // for a feature was never downloaded. So ask for less.
    [all, ...lock, ...only],
    [...lock, ...only],
  ];
  // With `--offline` and no Cargo.lock, cargo would choose old versions.
  if (existsSync(join(crate.workspaceDir, "Cargo.lock"))) {
    attempts.unshift([all, "--locked", "--offline"]);
  }
  let failure: unknown;
  for (const args of attempts) {
    try {
      return readMetadata(crateDirectory(crate), args);
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}

const targets = {
  ios: ["aarch64-apple-ios", process.arch === "x64" ? "x86_64-apple-ios" : "aarch64-apple-ios-sim"],
  android: ["aarch64-linux-android", "x86_64-linux-android"],
};

const crateDirectory = (crate: Crate) => dirname(crate.package.manifest_path);

function readMetadata(crateDir: string, args: string[]): Metadata {
  const manifest = join(crateDir, "Cargo.toml");
  try {
    return JSON.parse(
      execFileSync(
        "cargo",
        ["metadata", "--format-version", "1", "--manifest-path", manifest, ...args],
        {
          // So that cargo reads the toolchain file and the config of the module.
          // Without the directory, cargo itself reports the missing manifest.
          cwd: existsSync(crateDir) ? crateDir : undefined,
          encoding: "utf8",
          // The default of 1 MiB is not enough for many dependencies.
          maxBuffer: Infinity,
          stdio: ["ignore", "pipe", "pipe"],
        },
      ),
    );
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr?.trim();
    throw stderr ? new Error(stderr) : error;
  }
}

function findPackage({ packages }: Pick<Metadata, "packages">, crateDir: string): CargoPackage {
  const manifest = join(crateDir, "Cargo.toml");
  // In a workspace, the metadata also lists the other members.
  const found = packages.find((p) => resolve(p.manifest_path) === manifest);
  if (!found) throw new Error(`${manifest} has no [package].`);
  return found;
}

/** The name of the dynamic library of the crate, without `lib` and the extension. */
export function libraryName(crate: Crate): string {
  const target = crate.package.targets.find((t) => t.kind.includes("cdylib"));
  if (!target) {
    throw new Error(
      `${crate.package.manifest_path} has no cdylib. ` +
        'Add crate-type = ["lib", "cdylib"] under [lib].',
    );
  }
  return target.name.replaceAll("-", "_");
}
