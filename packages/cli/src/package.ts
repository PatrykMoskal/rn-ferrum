import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { libraryName, readCrate } from "./cargo.ts";
import type { Platform } from "./machine.ts";

// How the check finds stale output
//
// `ferrum record-build` runs a build and then writes the hashes of the Rust
// sources, the bindings and the binaries to .ferrum/builds/<platform>.json.
// `ferrum check-package` compares the files with both records. So the bindings
// and the binaries of both platforms come from the sources that are here now.
//
// Hashes, not file times: Git and copies change the times. The record is not in
// Git, because the binaries are not: a clone has neither, and the check says
// that the binaries are missing. Any change counts, also of a comment: UniFFI
// puts the documentation of a function in its checksum, and an app stops when
// the checksums in the bindings and in the binary differ.

const labels = { ios: "iOS", android: "Android" };
const abis = ["arm64-v8a", "x86_64"];
const bindings = "src/generated";

/** The hash of each file. The keys are paths relative to the module. */
type Hashes = Record<string, string>;

/** Runs the build command for a platform in the module and records what it built. */
export function recordBuild(moduleDir: string, platform: Platform, command: string[]): void {
  const root = resolve(moduleDir);
  const library = libraryName(readCrate(join(root, "rust")));
  const record = recordPath(root, platform);
  rmSync(record, { force: true });

  const before = hashSources(root);
  const [program, ...args] = command;
  execFileSync(program!, args, { cwd: root, stdio: "inherit" });
  const sources = hashSources(root);
  // cargo itself can write Cargo.lock.
  const edited = changedFiles(before, sources).filter((path) => basename(path) !== "Cargo.lock");
  if (edited.length > 0) {
    throw new Error(`${edited.join(", ")} changed during the build. Run the build again.`);
  }

  mkdirSync(dirname(record), { recursive: true });
  const hashes = { ...sources, ...hashOutput(root, library, platform) };
  writeFileSync(record, `${JSON.stringify(hashes, null, 2)}\n`);
}

/** The reasons why the module must not be packed. */
export function checkPackage(moduleDir: string): string[] {
  const root = resolve(moduleDir);
  const library = libraryName(readCrate(join(root, "rust")));
  const sources = hashSources(root);

  const checkPlatform = (platform: Platform): string[] => {
    const run = `Run the script build:${platform}.`;
    const missing = requiredFiles(library, platform).filter((path) => !existsSync(join(root, path)));
    if (missing.length > 0) return missing.map((path) => `${path} is missing. ${run}`);

    const record = recordPath(root, platform);
    if (!existsSync(record)) {
      return [`ferrum has no record of the last ${labels[platform]} build. ${run}`];
    }
    const recorded: Hashes = JSON.parse(readFileSync(record, "utf8"));
    const changed = changedFiles(recorded, { ...sources, ...hashOutput(root, library, platform) });
    if (changed.length === 0) return [];
    const more = changed.length > 3 ? ` and ${changed.length - 3} more` : "";
    const files = changed.slice(0, 3).join(", ") + more;
    return [`Changed since the last ${labels[platform]} build: ${files}. ${run}`];
  };

  const entry = "src/index.tsx";
  return [
    ...(existsSync(join(root, entry))
      ? []
      : [`${entry} is missing. Run the scripts build:ios and build:android.`]),
    ...checkPlatform("ios"),
    ...checkPlatform("android"),
  ];
}

function recordPath(root: string, platform: Platform): string {
  return join(root, ".ferrum", "builds", `${platform}.json`);
}

function requiredFiles(library: string, platform: Platform): string[] {
  return platform === "ios"
    ? [`ios/${library}.xcframework/ios-arm64/${library}.framework/${library}`]
    : abis.map((abi) => `android/src/main/jniLibs/${abi}/lib${library}.so`);
}

/** The files that a build for the platform writes and the package contains. */
function hashOutput(root: string, library: string, platform: Platform): Hashes {
  const binaries = platform === "ios" ? `ios/${library}.xcframework` : "android/src/main/jniLibs";
  return hashFiles(root, [bindings, binaries]);
}

/** The Rust crate, the crates that it uses by path, and the files of their workspace. */
function hashSources(root: string): Hashes {
  const crateDirs = new Set([join(root, "rust")]);
  const workspaceFiles = new Set<string>();
  // The set grows in the loop, which also visits the new entries.
  for (const crateDir of crateDirs) {
    const { package: { dependencies }, workspaceDir } = readCrate(crateDir);
    for (const { path } of dependencies) if (path) crateDirs.add(resolve(path));
    workspaceFiles.add(join(workspaceDir, "Cargo.toml")).add(join(workspaceDir, "Cargo.lock"));
  }
  return hashFiles(root, ["ubrn.config.yaml", ...crateDirs, ...workspaceFiles]);
}

/** Hashes files and directories with all their files. Skips paths that do not exist. */
function hashFiles(root: string, paths: string[]): Hashes {
  const hashes: Hashes = {};
  const visit = (path: string) => {
    const stat = statSync(path, { throwIfNoEntry: false });
    if (stat?.isFile()) {
      hashes[relative(root, path)] = createHash("sha256").update(readFileSync(path)).digest("hex");
    } else if (stat?.isDirectory()) {
      const names = readdirSync(path);
      // cargo puts this file in each target directory.
      if (names.includes("CACHEDIR.TAG")) return;
      for (const name of names) if (!ignored.has(name)) visit(join(path, name));
    }
  };
  for (const path of paths) visit(resolve(root, path));
  return hashes;
}

const ignored = new Set([".DS_Store", ".git", "node_modules"]);

function changedFiles(before: Hashes, after: Hashes): string[] {
  const paths = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...paths].filter((path) => before[path] !== after[path]).sort();
}
