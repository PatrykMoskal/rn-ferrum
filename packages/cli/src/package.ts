import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { libraryName, readCrate } from "./cargo.ts";
import { changedFiles, hashFiles, hashSources, type Hashes } from "./hashes.ts";
import type { Platform } from "./machine.ts";
import { buildEnvironment, findPath, replacements } from "./paths.ts";

// How the check finds stale output
//
// `ferrum record-build` runs a build and then writes the hashes of the sources,
// the bindings and the binaries to .ferrum/builds/<platform>.json.
// `ferrum check-package` compares the files with both records. So the bindings
// and the binaries of both platforms come from the sources that are here now.
// hashes.ts lists the sources, and what the check cannot see.
//
// Hashes, not file times: Git and copies change the times. The record is not in
// Git, because the binaries are not: a clone has neither, and the check says
// that the binaries are missing. Any change counts, also of a comment: UniFFI
// puts the documentation of a function in its checksum, and an app stops when
// the checksums in the bindings and in the binary differ.
//
// The record also names the first binary that contains a path of the computer
// that built it. Only that computer knows its paths, and another one can pack.

interface BuildRecord {
  hashes: Hashes;
  /** A binary, never the path in it: that can name the user. */
  fileWithPath?: string;
}

const labels = { ios: "iOS", android: "Android" };
const bindings = "src/generated";

/** What both builds write. `*` is any text in a name, and `**` any directories. */
const sharedFiles = ["src/index.tsx", `${bindings}/*.ts`];

const simulatorSlice = "ios-arm64_x86_64-simulator";

// Without this setting, ubrn builds only for the processor of the Mac. The
// modules of the first versions of `ferrum create` do not have it.
const simulatorHint =
  "The library for the simulator must be for both processors. " +
  "For that, ubrn.config.yaml needs these lines:\n" +
  "ios:\n  targets: [aarch64-apple-ios, aarch64-apple-ios-sim, x86_64-apple-ios]";

// Apple wants this file in each framework that uses some functions of the system,
// such as `fstat`. The Rust standard library uses `fstat`, so each module does.
// The author edits the one beside package.json, and `recordBuild` copies it.
const privacyManifest = "PrivacyInfo.xcprivacy";

function privacyProblem(root: string): string | null {
  if (existsSync(join(root, privacyManifest))) return null;
  const template = fileURLToPath(new URL(`../template/${privacyManifest}`, import.meta.url));
  return (
    `${privacyManifest} is missing. Apple asks for this file in each iOS framework. In the ` +
    `directory of the module, run \`cp '${relative(root, realpathSync(template))}' .\`. ` +
    "Then check that its reasons are true for your code, and run the script build:ios."
  );
}

/** If more files are missing, the build has a different problem. */
const isSettingMissing = (missing: string[]) =>
  missing.some((path) => !path.endsWith(privacyManifest)) &&
  missing.every((path) => path.includes(`/${simulatorSlice}/`));

function platformFiles(library: string, platform: Platform): string[] {
  if (platform === "android") {
    return [
      ...["arm64-v8a", "x86_64"].map((abi) => `android/src/main/jniLibs/${abi}/lib${library}.so`),
      "android/build.gradle",
      "android/src/main/AndroidManifest.xml",
      "android/src/main/java/**/*Package.java",
    ];
  }
  const frameworks = ["ios-arm64", simulatorSlice].flatMap((slice) =>
    [library, "Info.plist", privacyManifest].map((file) => `${slice}/${library}.framework/${file}`),
  );
  return [
    ...["Info.plist", ...frameworks].map((file) => `ios/${library}.xcframework/${file}`),
    "*.podspec",
  ];
}

/** The bindings and the binaries: the output that depends on the Rust code. */
function codeOutput(library: string, platform: Platform): string[] {
  const binaries = platform === "ios" ? `ios/${library}.xcframework` : "android/src/main/jniLibs";
  return [binaries, bindings];
}

/** What the build reads. An edit of the privacy manifest does not change the Android library. */
function sourceHashes(root: string, platform: Platform, mayWriteLock: boolean): Hashes {
  const hashes = hashSources(root, mayWriteLock);
  return platform === "ios" ? { ...hashes, ...hashFiles(root, [privacyManifest]) } : hashes;
}

/** ubrn writes only the library and Info.plist to the framework of each slice. */
function copyPrivacyManifest(root: string, library: string): void {
  const xcframework = join(root, "ios", `${library}.xcframework`);
  if (!existsSync(xcframework)) return;
  for (const slice of readdirSync(xcframework)) {
    const framework = join(xcframework, slice, `${library}.framework`);
    if (existsSync(framework)) {
      copyFileSync(join(root, privacyManifest), join(framework, privacyManifest));
    }
  }
}

/** Options of ubrn that leave old output in place. */
const partialBuild = ["--no-cargo", "--no-jniLibs", "--no-xcodebuild", "--no-xcframework"];

/** Runs the build command for a platform in the module and records what it built. */
export function recordBuild(moduleDir: string, platform: Platform, command: string[]): void {
  const option = command.find((arg) => partialBuild.includes(arg));
  if (option) {
    throw new Error(
      `${option} skips a part of the build, so ferrum cannot record the build. ` +
        "Remove the option, or run ubrn without ferrum record-build.",
    );
  }
  const root = realpathSync(moduleDir);
  const problem = platform === "ios" ? privacyProblem(root) : null;
  if (problem) throw new Error(problem);
  const crate = readCrate(join(root, "rust"));
  const library = libraryName(crate);
  const readOutput = () => hashFiles(root, codeOutput(library, platform));

  // This can fail where the build does not, for example without a network.
  let before: Hashes | undefined;
  let failure: unknown;
  try {
    before = sourceHashes(root, platform, true);
  } catch (error) {
    failure = error;
  }
  const oldOutput = new Map(Object.keys(readOutput()).map((path) => [path, version(root, path)]));
  const [program, ...args] = command;
  // If this fails, the old record stays. It still fits output that did not change.
  const paths = replacements(root, crate);
  const env = buildEnvironment(root, paths);
  execFileSync(program!, args, { cwd: root, env, stdio: "inherit" });
  if (platform === "ios") copyPrivacyManifest(root, library);

  if (!before) {
    console.warn(
      "The build is ready, but ferrum did not record the build, because cargo could not list the " +
        `dependencies:\n${(failure as Error).message}\nBefore you publish, run the build again.`,
    );
    return;
  }
  const sources = sourceHashes(root, platform, true);
  // cargo itself can write Cargo.lock.
  const edited = changedFiles(before, sources).filter((path) => basename(path) !== "Cargo.lock");
  if (edited.length > 0) {
    throw new Error(`${shortList(edited)} changed during the build. Run the build again.`);
  }

  // Old binaries must not get a new record. ubrn writes each of these files in
  // each build. The packaging files only have to exist: `excludeFiles` in
  // ubrn.config.yaml keeps an own version of them, and they contain no Rust code.
  const output = readOutput();
  const missing = missingFiles(root, [...platformFiles(library, platform), ...sharedFiles]);
  const notWritten = [
    ...missing,
    ...Object.keys(output).filter((path) => oldOutput.get(path) === version(root, path)),
  ];
  if (notWritten.length > 0) {
    throw new Error(
      `The build command did not write ${shortList(notWritten)}. ferrum did not record the build. ` +
        (isSettingMissing(missing)
          ? simulatorHint
          : "If the module does not need an old file any more, delete it."),
    );
  }

  const found = findPath(root, paths, Object.keys(output));
  if (found) {
    const [file, path] = found;
    console.warn(
      `${file} contains the path ${path}, which names a directory of this computer. ` +
        `Before you publish, run \`cargo clean\` in rust/, and then the script build:${platform}. ` +
        "If the path is still there, look for `env!` in the Rust code, or for a build script " +
        "that writes the path.",
    );
  }
  const record: BuildRecord = { hashes: { ...sources, ...output }, fileWithPath: found?.[0] };
  const file = recordPath(root, platform);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
}

/**
 * Differs after each write of the file, also of the same content. Not mtime: a
 * copy can keep the mtime of its source, but no program can set the ctime.
 */
function version(root: string, path: string): string {
  const { ino, ctimeNs } = statSync(join(root, path), { bigint: true });
  return `${ino} ${ctimeNs}`;
}

/** The reasons why the module must not be packed. */
export function checkPackage(moduleDir: string): string[] {
  const root = realpathSync(moduleDir);
  const crate = readCrate(join(root, "rust"));
  const library = libraryName(crate);
  const bothScripts = "Run the scripts build:ios and build:android.";

  const problems = missingFiles(root, sharedFiles).map(
    (path) => `${path} is missing. ${bothScripts}`,
  );
  const privacy = privacyProblem(root);
  if (privacy) problems.push(privacy);
  const complete = (["ios", "android"] as const).filter((platform) => {
    const missing = missingFiles(root, platformFiles(library, platform));
    problems.push(...missing.map((path) => `${path} is missing. ${runScript(platform)}`));
    if (isSettingMissing(missing)) problems.push(simulatorHint);
    return missing.length === 0;
  });
  for (const platform of complete) {
    let sources: Hashes;
    try {
      sources = sourceHashes(root, platform, false);
    } catch (error) {
      // For example, Cargo.lock is missing or does not fit Cargo.toml.
      return [...problems, `${(error as Error).message}\n${bothScripts}`];
    }
    const output = hashFiles(root, codeOutput(library, platform));
    const problem = recordProblem(root, platform, { ...sources, ...output });
    if (problem) problems.push(problem);
  }
  return problems;
}

function recordProblem(root: string, platform: Platform, current: Hashes): string | null {
  const file = recordPath(root, platform);
  const record: Partial<BuildRecord> = existsSync(file)
    ? JSON.parse(readFileSync(file, "utf8"))
    : {};
  // Also a record of an older version of ferrum, which had only the hashes.
  if (!record.hashes) {
    return `ferrum has no record of the last ${labels[platform]} build. ${runScript(platform)}`;
  }
  const changed = changedFiles(record.hashes, current);
  if (changed.length > 0) {
    return `Changed since the last ${labels[platform]} build: ${shortList(changed)}. ${runScript(platform)}`;
  }
  if (record.fileWithPath) {
    return (
      `${record.fileWithPath} contains a path of the computer that built it. ` +
      `Run \`cargo clean\` in rust/, and then the script build:${platform}. ` +
      "If the path is still there, the build prints it."
    );
  }
  return null;
}

const runScript = (platform: Platform) => `Run the script build:${platform}.`;

const recordPath = (root: string, platform: Platform) =>
  join(root, ".ferrum", "builds", `${platform}.json`);

function shortList(paths: string[]): string {
  const more = paths.length > 3 ? ` and ${paths.length - 3} more` : "";
  return paths.slice(0, 3).join(", ") + more;
}

/** The patterns that no file matches. */
function missingFiles(root: string, patterns: string[]): string[] {
  return patterns.filter((pattern) => !hasFile(root, pattern.split("/")));
}

// `globSync` of Node 22 prints a warning, because it is experimental there.
function hasFile(path: string, [name, ...rest]: string[]): boolean {
  const stat = statSync(path, { throwIfNoEntry: false });
  if (name === undefined) return stat?.isFile() ?? false;
  if (!stat?.isDirectory()) return false;
  if (name === "**") {
    const inside = readdirSync(path).some((child) => hasFile(join(path, child), [name, ...rest]));
    return inside || hasFile(path, rest);
  }
  if (!name.includes("*")) return hasFile(join(path, name), rest);
  const [start, end] = name.split("*") as [string, string];
  return readdirSync(path).some(
    (child) => child.startsWith(start) && child.endsWith(end) && hasFile(join(path, child), rest),
  );
}
