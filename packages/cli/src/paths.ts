import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { localCrates, type Crate } from "./cargo.ts";
import { parents, projectDirectories } from "./hashes.ts";

// How the paths of this computer stay out of the binaries
//
// rustc writes the path of a source file into the binary for each place that
// can panic. For a crate from crates.io, that is a path in the home directory.
// `--remap-path-prefix` replaces the start of these paths.
//
// The flag cannot come from RUSTFLAGS or a cargo config. cargo uses only one
// source of flags: RUSTFLAGS would remove the flags in the config of the module
// and those that ubrn sets for Android. So a wrapper around rustc adds the flag
// after all others. cargo does not see it: it does not compile a crate again
// that it compiled without the wrapper. `findPath` finds such a binary.

/** A directory of this computer, and the text that replaces it. */
export type Replacement = [directory: string, text: string];

/**
 * The directories that can name the user or this computer. If a path starts
 * with more than one, the last one counts, as for rustc and clang.
 */
export function replacements(root: string, crate: Crate): Replacement[] {
  const { CARGO_HOME, RUSTUP_HOME } = process.env;
  // Both tools start a relative path at their working directory.
  const absolute = (path: string | undefined) => path && resolve(realPath(join(root, "rust")), path);
  const directories: [string | undefined, string][] = [
    // These can be outside the project and the home directory.
    [crate.buildDir, "build"],
    [crate.targetDir, "target"],
    ...dependencies(crate).map((path): Replacement => [path, basename(path)]),
    [homedir(), "~"],
    [absolute(CARGO_HOME), "~/.cargo"],
    [absolute(RUSTUP_HOME), "~/.rustup"],
    [projectDirectories(root, crate.workspaceDir).at(-1), "."],
  ];
  return directories.flatMap(([directory, text]): Replacement[] => {
    // A short path such as / or /app names no user, and other text can contain it.
    if (!directory || directory.split("/").filter(Boolean).length < 2) return [];
    return [...new Set([directory, realPath(directory)])].map((path) => [path, text]);
  });
}

function dependencies(crate: Crate): string[] {
  try {
    return localCrates(crate, true);
  } catch {
    // `recordBuild` has the same problem, reports it and writes no record.
    return [];
  }
}

function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** The environment for a build that keeps the paths of this computer out of the binary. */
export function buildEnvironment(root: string, paths: Replacement[]): NodeJS.ProcessEnv {
  return { ...process.env, ...cFlags(root, paths), RUSTC_WRAPPER: writeWrapper(root, paths) };
}

/** Writes the wrapper around rustc and returns its path. */
function writeWrapper(root: string, paths: Replacement[]): string {
  const rust = join(root, "rust");
  const { RUSTC, RUSTC_WRAPPER, CARGO_BUILD_RUSTC_WRAPPER } = process.env;
  const sysroot = execFileSync(RUSTC || "rustc", ["--print", "sysroot"], {
    cwd: rust,
    encoding: "utf8",
  }).trim();
  // An empty RUSTC_WRAPPER turns off the wrapper in a cargo config.
  let userWrapper = RUSTC_WRAPPER ?? CARGO_BUILD_RUSTC_WRAPPER;
  // As cargo does, which ubrn starts in rust/. A name without a slash is in PATH.
  if (userWrapper?.includes("/")) userWrapper = resolve(rust, userWrapper);
  const command = [
    "exec",
    ...(userWrapper ? [quote(userWrapper)] : []),
    '"$@"',
    ...paths.map(([path, text]) => quote(`--remap-path-prefix=${path}=${text}`)),
  ];
  const wrapper = join(root, ".ferrum", "rustc");
  mkdirSync(join(root, ".ferrum"), { recursive: true });
  // macOS removes the DYLD variables of cargo when it starts /bin/sh. Without
  // this one, the tool of rustc that strips a library does not find LLVM.
  writeFileSync(
    wrapper,
    `#!/bin/sh
# Written by ferrum record-build, see src/paths.ts in rn-ferrum.
export DYLD_FALLBACK_LIBRARY_PATH=${quote(join(sysroot, "lib"))}":$HOME/lib:/usr/local/lib:/usr/lib"
${command.join(" ")}
`,
  );
  chmodSync(wrapper, 0o755);
  return wrapper;
}

/**
 * The variables from which build scripts take the flags for the C compiler,
 * with a flag for each path after the flags of the user.
 */
function cFlags(root: string, paths: Replacement[]): NodeJS.ProcessEnv {
  const config = cFlagsConfig(root);
  if (config) {
    // A variable here can hide the one in the config, or the other way round.
    console.warn(
      `${config} can set flags for the C compiler, so ferrum does not add its own. ` +
        "If the module compiles C code, the library can contain paths of this computer. " +
        "ferrum searches for them after the build.",
    );
    return {};
  }
  // Build scripts split the flags at spaces, and clang splits a flag at the first `=`.
  const isPlain = ([path]: Replacement) => !/[\s='"\\]/.test(path);
  const left = paths.filter((path) => !isPlain(path)).map(([path]) => path);
  if (left.length > 0) {
    console.warn(
      `ferrum cannot replace these paths in C code, because of a space, a quote, a backslash or ` +
        `an equals sign: ${left.join(", ")}. ` +
        "If the module compiles C code, the library can contain them. " +
        "ferrum searches for them after the build.",
    );
  }
  const flags = paths.filter(isPlain).map(([path, text]) => `-ffile-prefix-map=${path}=${text}`);
  const names = ["CFLAGS", "CXXFLAGS", ...Object.keys(process.env)].filter((name) =>
    /^((HOST|TARGET)_)?C(XX)?FLAGS(_.+)?$/.test(name),
  );
  return Object.fromEntries(
    names.map((name) => [name, [process.env[name], ...flags].filter(Boolean).join(" ")]),
  );
}

/**
 * The first file that can give cargo flags for the C compiler. This does not
 * parse TOML. So the words count in any place, also in a comment, and so does
 * each escape such as \u0043, which can hide a word. A warning without a reason
 * is better than a lost flag.
 */
function cFlagsConfig(root: string): string | undefined {
  const rust = join(root, "rust");
  // If rust/ is a symlink, cargo sees only the real path.
  const real = realPath(rust);
  // As cargo does, which ubrn starts in rust/. An empty variable does not count.
  const cargoHome = resolve(real, process.env.CARGO_HOME || join(homedir(), ".cargo"));
  const above = [...parents(rust), ...parents(real)];
  const directories = [...above.map((path) => join(path, ".cargo")), cargoHome];
  const configs = directories.flatMap((path) => [join(path, "config.toml"), join(path, "config")]);
  const contains = (path: string, text: RegExp) =>
    existsSync(path) && text.test(readFileSync(path, "utf8"));
  const ubrnConfig = join(root, "ubrn.config.yaml");
  return (
    configs.find((path) => contains(path, /C(XX)?FLAGS|include|\\[uUx]/)) ??
    // `cargoExtras` can contain an option `--config` for cargo.
    (contains(ubrnConfig, /--config\b/) ? ubrnConfig : undefined)
  );
}

const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

/** The first file with a path of this computer, and the path. */
export function findPath(
  root: string,
  paths: Replacement[],
  files: string[],
): [file: string, path: string] | undefined {
  for (const file of files) {
    const text = readFileSync(join(root, file), "latin1");
    for (const [directory] of paths) {
      // latin1 keeps each byte, so compare the bytes of the directory too.
      const start = text.indexOf(`${Buffer.from(directory).toString("latin1")}/`);
      if (start < 0) continue;
      const [path] = /^[^\0-\x1f"']{1,200}/.exec(text.slice(start, start + 200))!;
      return [file, Buffer.from(path, "latin1").toString()];
    }
  }
  return undefined;
}
