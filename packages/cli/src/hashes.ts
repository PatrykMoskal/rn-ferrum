import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { localCrates, readCrate } from "./cargo.ts";

/** The hash of each file. The keys are paths relative to the module. */
export type Hashes = Record<string, string>;

/**
 * Hashes what a build reads. `root` must be a real path, as cargo returns those.
 *
 * - The crate in rust/ and each crate that it uses from a local directory, also
 *   through `[patch]`, with the Cargo.toml of their workspaces.
 * - The Cargo.lock of the module. cargo ignores the one of a dependency.
 * - The cargo config and toolchain files that cargo and rustup find from rust/
 *   up to the root of the workspace or of the Git repository.
 * - ubrn.config.yaml, and the name and version in package.json.
 *
 * Not covered. A change of these needs a new build, and nothing reports it:
 *
 * - The versions of the tools: Rust (also `rustup update`), Xcode, the NDK, ubrn.
 * - Environment variables, such as RUSTFLAGS.
 * - Cargo config and toolchain files above that root, such as ~/.cargo/config.toml,
 *   the default of rustup, and files that a config names (`include`).
 * - Files outside the crates that a build script or `include_bytes!` reads.
 * - Edited copies of crates from a registry or Git, such as with `cargo vendor`.
 */
export function hashSources(root: string, mayWriteLock: boolean): Hashes {
  const rust = join(root, "rust");
  const crateDirs = localCrates(rust, mayWriteLock);
  // With the directory of the module, as in the build.
  const crates = crateDirs.map((crateDir) => readCrate(crateDir, rust));
  const { workspaceDir } = readCrate(rust);

  const { name, version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const targetDirs = new Set(crates.map((crate) => crate.targetDir));
  // A crate can contain modules, also this one. Only their Rust crates count,
  // and those are in the list if the build uses them.
  const isModule = (path: string) => existsSync(join(path, "ubrn.config.yaml"));
  // A crate can also be in the same directory as the module.
  const outputs = new Set(
    [".ferrum", "ios", "android", "src/generated", "src/index.tsx", "package.json"].map((path) =>
      join(root, path),
    ),
  );
  const skip = (path: string) =>
    targetDirs.has(path) ||
    outputs.has(path) ||
    basename(path) === "Cargo.lock" ||
    path.endsWith(".podspec") ||
    isModule(path);

  return {
    // ubrn writes them to the Info.plist of the framework.
    "name and version in package.json": hash(JSON.stringify([name, version])),
    ...hashFiles(root, crateDirs, skip),
    ...hashFiles(root, [
      "ubrn.config.yaml",
      join(workspaceDir, "Cargo.lock"),
      ...crates.map((crate) => join(crate.workspaceDir, "Cargo.toml")),
      ...configFiles(root, workspaceDir),
    ]),
  };
}

/** The places of cargo config and toolchain files, from rust/ to the outermost root. */
function configFiles(root: string, workspaceDir: string): string[] {
  const parents = [join(root, "rust")];
  while (dirname(parents.at(-1)!) !== parents.at(-1)) parents.push(dirname(parents.at(-1)!));
  const repository = parents.findIndex((path) => existsSync(join(path, ".git")));
  const last = Math.max(parents.indexOf(root), parents.indexOf(workspaceDir), repository);
  return parents
    .slice(0, last + 1)
    .flatMap((path) =>
      [".cargo/config.toml", ".cargo/config", "rust-toolchain.toml", "rust-toolchain"].map((file) =>
        join(path, file),
      ),
    );
}

/**
 * Hashes files and directories with all their files, without those in the
 * directories for which `skip` is true. Ignores paths that do not exist.
 */
export function hashFiles(
  root: string,
  paths: string[],
  skip: (path: string) => boolean = () => false,
): Hashes {
  const hashes: Hashes = {};
  const visit = (path: string) => {
    const stat = statSync(path, { throwIfNoEntry: false });
    if (stat?.isFile()) {
      hashes[relative(root, path)] = hash(readFileSync(path));
    } else if (stat?.isDirectory()) {
      const names = readdirSync(path);
      // cargo puts this file in each target directory.
      if (names.includes("CACHEDIR.TAG")) return;
      for (const name of names) {
        const child = join(path, name);
        if (!ignored.has(name) && !skip(child)) visit(child);
      }
    }
  };
  for (const path of paths) visit(resolve(root, path));
  return hashes;
}

const ignored = new Set([".DS_Store", ".git", "node_modules"]);

const hash = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

export function changedFiles(before: Hashes, after: Hashes): string[] {
  const paths = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...paths].filter((path) => before[path] !== after[path]).sort();
}
