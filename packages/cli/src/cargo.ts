import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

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
 * cargo takes the toolchain file and the config from `cwd`.
 */
export function readCrate(crateDir: string, cwd = crateDir): Crate {
  const metadata = readMetadata(crateDir, cwd, ["--no-deps"]);
  return {
    package: findPackage(metadata, crateDir),
    workspaceDir: metadata.workspace_root,
    targetDir: metadata.target_directory,
  };
}

/**
 * The directories of the crates that the build of `crateDir` compiles from
 * local source: the crate itself, and dependencies from a path or a `[patch]`.
 * Fails if Cargo.lock is missing or old, unless cargo may write it.
 */
export function localCrates(crateDir: string, mayWriteLock: boolean): string[] {
  const { packages, resolve: graph } = readResolved(crateDir, mayWriteLock);
  const byId = new Map(packages.map((p) => [p.id, p]));
  const dependencies = new Map(graph!.nodes.map((node) => [node.id, node.dependencies]));
  // The set grows in the loop, which also visits the new entries. In a
  // workspace, this leaves out the members that the crate does not use.
  const used = new Set([findPackage({ packages }, crateDir).id]);
  for (const id of used) for (const next of dependencies.get(id) ?? []) used.add(next);
  return [...used]
    .map((id) => byId.get(id)!)
    .filter((p) => p.source === null)
    .map((p) => dirname(p.manifest_path));
}

/** The metadata with all dependencies. Uses the network only if it must. */
function readResolved(crateDir: string, mayWriteLock: boolean): Metadata {
  // ubrn.config.yaml can turn on features, and a feature can add a crate.
  const read = (...args: string[]) => readMetadata(crateDir, crateDir, ["--all-features", ...args]);
  const hasLock = existsSync(join(readCrate(crateDir).workspaceDir, "Cargo.lock"));
  // Without `--locked` this is the same change of Cargo.lock that the build makes.
  if (!hasLock && mayWriteLock) return read();
  try {
    return read("--locked", "--offline");
  } catch {
    // For example, a crate for another system was not downloaded yet.
  }
  try {
    return read("--locked");
  } catch (error) {
    if (!mayWriteLock) throw error;
    return read();
  }
}

function readMetadata(crateDir: string, cwd: string, args: string[]): Metadata {
  const manifest = join(crateDir, "Cargo.toml");
  try {
    return JSON.parse(
      execFileSync(
        "cargo",
        ["metadata", "--format-version", "1", "--manifest-path", manifest, ...args],
        {
          // Without the directory, cargo itself reports the missing manifest.
          cwd: existsSync(cwd) ? cwd : undefined,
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
