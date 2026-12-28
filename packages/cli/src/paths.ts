import { chmodSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Crate } from "./cargo.ts";
import { projectDirectories } from "./hashes.ts";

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
// that it compiled without the wrapper. `checkPackage` finds such a binary.

/**
 * The directories that can name the user, with the text that replaces them. If
 * a path starts with more than one, the last one counts, as for rustc and clang.
 */
function replacements(root: string, crate: Crate): [directory: string, text: string][] {
  const { CARGO_HOME, RUSTUP_HOME } = process.env;
  const directories: [string | undefined, string][] = [
    [homedir(), "~"],
    [CARGO_HOME, "~/.cargo"],
    [RUSTUP_HOME, "~/.rustup"],
    [projectDirectories(root, crate.workspaceDir).at(-1), "."],
  ];
  return directories.flatMap(([directory, text]): [string, string][] => {
    // A short path such as / or /app names no user, and other text can contain it.
    if (!directory || directory.split("/").filter(Boolean).length < 2) return [];
    return [...new Set([directory, realPath(directory)])].map((path) => [path, text]);
  });
}

function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** The environment for a build that keeps the paths of this computer out of the binary. */
export function buildEnvironment(root: string, crate: Crate): NodeJS.ProcessEnv {
  const paths = replacements(root, crate);
  const env = { ...process.env };

  // An empty RUSTC_WRAPPER turns off the wrapper in a cargo config.
  const userWrapper = env.RUSTC_WRAPPER ?? env.CARGO_BUILD_RUSTC_WRAPPER;
  const command = [
    "exec",
    ...(userWrapper ? [quote(userWrapper)] : []),
    '"$@"',
    ...paths.map(([path, text]) => quote(`--remap-path-prefix=${path}=${text}`)),
  ];
  const wrapper = join(root, ".ferrum", "rustc");
  mkdirSync(join(root, ".ferrum"), { recursive: true });
  writeFileSync(wrapper, `${wrapperStart}${command.join(" ")}\n`);
  chmodSync(wrapper, 0o755);
  env.RUSTC_WRAPPER = wrapper;

  // Build scripts pass these to the C compiler, and split them at spaces.
  const flags = paths
    .filter(([path]) => !/\s/.test(path))
    .map(([path, text]) => `-ffile-prefix-map=${path}=${text}`);
  const isFlags = /^((HOST|TARGET)_)?C(XX)?FLAGS(_.+)?$/;
  for (const name of ["CFLAGS", "CXXFLAGS", ...Object.keys(process.env)]) {
    if (isFlags.test(name)) env[name] = [process.env[name], ...flags].filter(Boolean).join(" ");
  }
  return env;
}

// macOS removes the DYLD variables of cargo when it starts /bin/sh. Without this
// one, the tool of rustc that strips a library does not find LLVM. $1 is rustc.
const wrapperStart = `#!/bin/sh
# Written by ferrum record-build, see src/paths.ts in rn-ferrum.
export DYLD_FALLBACK_LIBRARY_PATH="\${1%/bin/rustc}/lib:$HOME/lib:/usr/local/lib:/usr/lib"
`;

const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

/** The first file with a path of this computer, and the path. */
export function findPath(root: string, crate: Crate, files: string[]): [string, string] | undefined {
  const directories = replacements(root, crate).map(([directory]) => directory);
  for (const file of files) {
    const text = readFileSync(join(root, file), "latin1");
    for (const directory of directories) {
      // latin1 keeps each byte, so compare the bytes of the directory too.
      const start = text.indexOf(`${Buffer.from(directory).toString("latin1")}/`);
      if (start < 0) continue;
      const [path] = /^[^\0-\x1f"']{1,200}/.exec(text.slice(start, start + 200))!;
      return [file, Buffer.from(path, "latin1").toString()];
    }
  }
  return undefined;
}
