import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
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
 *   up to the outermost of: the module, its workspace, the Git repository.
 * - ubrn.config.yaml, and the name and version in package.json.
 *
 * Not covered. A change of these needs a new build, and nothing reports it:
 *
 * - The versions of the tools: Rust (also `rustup update`), Xcode, the NDK, ubrn.
 * - Environment variables, such as RUSTFLAGS.
 * - Cargo config and toolchain files above that directory, such as
 *   ~/.cargo/config.toml, the default of rustup, and files that a config names
 *   (`include`).
 * - Files outside the crates that a build script or `include_bytes!` reads, and
 *   files in the crates that nobody can read.
 * - Edited copies of crates from a registry or Git, such as with `cargo vendor`,
 *   outside the directories of the crates above.
 */
export function hashSources(root: string, mayWriteLock: boolean): Hashes {
  const crate = readCrate(join(root, "rust"));
  const crateDirs = localCrates(crate, mayWriteLock);
  const { name, version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  // A crate can be in the same directory as the module. All other files there
  // count, because Rust can include any file, such as README.md.
  const outputs = new Set(
    [".ferrum", "ios", "android", "src/generated", "src/index.tsx", "package.json"].map((path) =>
      join(root, path),
    ),
  );
  const skip = (path: string) =>
    path === crate.targetDir ||
    outputs.has(path) ||
    basename(path) === "Cargo.lock" ||
    // `npm pack` and ubrn write these beside package.json.
    (dirname(path) === root && [".tgz", ".podspec"].includes(extname(path))) ||
    // A crate can contain modules, also this one. Only their Rust crates count,
    // and those are in the list if the build uses them.
    existsSync(join(path, "ubrn.config.yaml"));

  return {
    // ubrn writes them to the Info.plist of the framework.
    "name and version in package.json": hash(JSON.stringify([name, version])),
    ...hashFiles(root, crateDirs, skip),
    ...hashFiles(root, [
      "ubrn.config.yaml",
      join(crate.workspaceDir, "Cargo.toml"),
      join(crate.workspaceDir, "Cargo.lock"),
      ...crateDirs.flatMap(workspaceManifests),
      ...configFiles(root, crate.workspaceDir),
    ]),
  };
}

/**
 * The Cargo.toml files from which the crate can inherit values: each one above
 * it, and the one that `package.workspace` names. That can be more than cargo
 * reads, because this does not parse TOML. It must not ask cargo, see readCrate.
 */
function workspaceManifests(crateDir: string): string[] {
  const manifest = readFileSync(join(crateDir, "Cargo.toml"), "utf8");
  const named = [...manifest.matchAll(/\bworkspace["']?\s*=\s*(["'])(.*?)\1/g)].map((match) =>
    resolve(crateDir, match[2]!),
  );
  return [...parents(crateDir).slice(1), ...named].map((path) => join(path, "Cargo.toml"));
}

/** The directory and all directories above it. */
export function parents(directory: string): string[] {
  const parent = dirname(directory);
  return parent === directory ? [directory] : [directory, ...parents(parent)];
}

/** The directories from rust/ up to the outermost of: the module, its workspace, the Git repository. */
export function projectDirectories(root: string, workspaceDir: string): string[] {
  const directories = parents(join(root, "rust"));
  const repository = directories.findIndex((path) => existsSync(join(path, ".git")));
  const last = Math.max(directories.indexOf(root), directories.indexOf(workspaceDir), repository);
  return directories.slice(0, last + 1);
}

/** The places of cargo config and toolchain files. */
function configFiles(root: string, workspaceDir: string): string[] {
  return projectDirectories(root, workspaceDir).flatMap((path) =>
    [".cargo/config.toml", ".cargo/config", "rust-toolchain.toml", "rust-toolchain"].map((file) =>
      join(path, file),
    ),
  );
}

/**
 * Hashes files and directories with all their files, without the paths for
 * which `skip` is true. Ignores paths that do not exist. A path that cannot be
 * read does not fail, because cargo can build the crate without it.
 *
 * Also ignores the output of cargo below `paths`, but never one of `paths`
 * itself: a target directory can be the directory of a crate.
 */
export function hashFiles(
  root: string,
  paths: string[],
  skip: (path: string) => boolean = () => false,
): Hashes {
  const hashes: Hashes = {};
  // A link to a directory above it makes a circle. So visit each one only once.
  const visited = new Set<string>();
  const visit = (path: string, isGiven: boolean) => {
    const stat = statSync(path, { throwIfNoEntry: false });
    if (stat?.isFile()) {
      hashes[relative(root, path)] = hash(readFileSync(path));
    } else if (stat?.isDirectory()) {
      const real = realpathSync(path);
      if (visited.has(real)) return;
      // Sorted, so that a copy of the files gives the same paths.
      const names = readdirSync(path).sort();
      if (!isGiven && names.some((name) => cargoFiles.has(name))) return;
      visited.add(real);
      for (const name of names) {
        if (!ignored.has(name) && !skip(join(real, name))) tryVisit(join(path, name));
      }
    }
  };
  const tryVisit = (path: string, isGiven = false) => {
    try {
      visit(path, isGiven);
    } catch (error) {
      hashes[relative(root, path)] = `not read: ${(error as NodeJS.ErrnoException).code}`;
    }
  };
  for (const path of paths) tryVisit(resolve(root, path), true);
  return hashes;
}

/**
 * cargo writes the first two to a target directory, the first only if it made
 * the directory, and the last one to the directory of a profile, such as debug.
 */
const cargoFiles = new Set(["CACHEDIR.TAG", ".rustc_info.json", ".cargo-lock"]);

const ignored = new Set([".DS_Store", ".git", "node_modules", ...cargoFiles]);

const hash = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

export function changedFiles(before: Hashes, after: Hashes): string[] {
  const paths = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...paths].filter((path) => before[path] !== after[path]).sort();
}
