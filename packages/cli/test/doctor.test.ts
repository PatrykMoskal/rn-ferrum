import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { CheckResult } from "../dist/check.js";
import { checkMachine } from "../dist/doctor.js";
import { thisMachine, type Machine } from "../dist/machine.js";
import { cli, directory, writeFiles } from "./support.ts";

const sdk = "/sdk";
const home = "/home/me";
const toolchain = "stable-aarch64-apple-darwin";
const rustup = "rustup toolchain list";
const targetList = `rustup target list --installed --toolchain ${toolchain}`;
const targets = [
  "aarch64-linux-android",
  "x86_64-linux-android",
  "aarch64-apple-ios",
  "aarch64-apple-ios-sim",
  "x86_64-apple-ios",
];
const commands: Record<string, string> = {
  [rustup]: `${toolchain} (active, default)\n1.97.1-aarch64-apple-darwin\n`,
  [`cargo +${toolchain} --version`]: "cargo 1.90.0",
  [`rustc +${toolchain} --version`]: "rustc 1.90.0 (1159e78c4 2025-09-14)\n",
  [`cargo +${toolchain} ndk --version`]: "cargo-ndk 4.1.2",
  [targetList]: targets.join("\n") + "\n",
  "bun --version": "1.4.4",
  "which cargo": "/home/me/.cargo/bin/cargo",
  "xcodebuild -version": "Xcode 27.0",
  "pod --version": "1.16.2",
};

/**
 * A Mac that passes all checks. `changes` replaces parts of it.
 * `ndks` maps the directory of an NDK to its version.
 */
function fakeMachine(
  changes: Partial<Machine> & {
    commands?: Record<string, string | null>;
    ndks?: Record<string, string>;
    directories?: string[];
  } = {},
): Machine {
  const {
    commands: replaced,
    ndks = { "/sdk/ndk/28.2.13676358": "28.2.13676358" },
    directories = [sdk],
    ...rest
  } = changes;
  const outputs: Record<string, string | null> = { ...commands, ...replaced };
  return {
    platform: "darwin",
    nodeVersion: "24.11.1",
    env: { ANDROID_HOME: sdk, HOME: home },
    run: (command, args) => outputs[[command, ...args].join(" ")] ?? null,
    listDir(path) {
      const children = [...directories, ...Object.keys(ndks)]
        .filter((entry) => entry.startsWith(`${path}/`))
        .map((entry) => entry.slice(path.length + 1).split("/")[0]!);
      return children.length > 0 || directories.includes(path) ? children : null;
    },
    readFile(path) {
      const version = ndks[path.replace(/\/source\.properties$/, "")];
      return version ? `Pkg.Desc = Android NDK\nPkg.Revision = ${version}\n` : null;
    },
    ...rest,
  };
}

const failed = (results: CheckResult[]) => results.filter((result) => !result.ok);

/** The single failed check. */
function onlyFailure(machine: Machine): CheckResult {
  const failures = failed(checkMachine(machine));
  assert.equal(failures.length, 1, JSON.stringify(failures));
  return failures[0]!;
}

const names = (results: CheckResult[]) => results.map((result) => result.name);

test("complete Mac passes all checks", () => {
  const results = checkMachine(fakeMachine());
  assert.deepEqual(failed(results), []);
  assert.equal(results.length, 14);
});

test("each Mac needs the simulator targets of both processors", () => {
  for (const target of ["aarch64-apple-ios-sim", "x86_64-apple-ios"]) {
    const installed = targets.filter((other) => other !== target).join("\n");
    const machine = fakeMachine({ commands: { [targetList]: installed } });
    assert.equal(onlyFailure(machine).fix, `rustup target add ${target}`);
  }
});

test("another system gives one failed check", () => {
  const results = checkMachine(fakeMachine({ platform: "win32" }));
  assert.equal(results.length, 1);
  assert.equal(results[0]!.ok, false);
  assert.match(results[0]!.fix!, /macOS and Linux.*win32/);
});

test("missing Rust target", () => {
  const installed = targets.filter((target) => target !== "aarch64-linux-android").join("\n");
  const machine = fakeMachine({ commands: { [targetList]: installed } });
  assert.equal(onlyFailure(machine).fix, "rustup target add aarch64-linux-android");
});

test("missing Bun", () => {
  const machine = fakeMachine({ commands: { "bun --version": null } });
  assert.match(onlyFailure(machine).fix!, /https:\/\/bun\.sh/);
});

test("missing cargo-ndk", () => {
  const machine = fakeMachine({ commands: { [`cargo +${toolchain} ndk --version`]: null } });
  assert.equal(onlyFailure(machine).fix, "cargo install cargo-ndk");
});

test("Rust 1.87 fails, 1.88 and 1.100 pass", () => {
  const withRust = (version: string) =>
    fakeMachine({ commands: { [`rustc +${toolchain} --version`]: `rustc ${version} (x)` } });
  assert.equal(onlyFailure(withRust("1.87.0")).fix, "rustup update");
  assert.deepEqual(failed(checkMachine(withRust("1.88.0"))), []);
  assert.deepEqual(failed(checkMachine(withRust("1.100.0"))), []);
});

/** The fix for the check that Rust comes from rustup. */
function rustupFix(replaced: Record<string, string | null>): string {
  const results = failed(checkMachine(fakeMachine({ commands: replaced })));
  assert.equal(results[0]!.name, "Rust from rustup");
  // The other checks of Rust cannot run. They must say so, and must not
  // suggest a command that fails.
  for (const { name, fix } of results.slice(1)) assert.match(fix!, /^First fix "Rust from/, name);
  return results[0]!.fix!;
}

test("no Rust", () => {
  assert.match(rustupFix({ [rustup]: null, "which cargo": null }), /^Install Rust.*rustup\.rs/);
});

test("Rust from Homebrew, without rustup", () => {
  const fix = rustupFix({ [rustup]: null, "which cargo": "/opt/homebrew/bin/cargo\n" });
  assert.match(fix, /\/opt\/homebrew\/bin\/cargo is not from rustup.*brew uninstall rust/);
});

test("Rust from Homebrew, before rustup in PATH", () => {
  // Only the cargo of rustup knows `+toolchain`.
  const fix = rustupFix({
    [`cargo +${toolchain} --version`]: null,
    "which cargo": "/opt/homebrew/bin/cargo\n",
  });
  assert.match(fix, /\/opt\/homebrew\/bin\/cargo is not from rustup.*PATH/);
});

test("the directory asks for a toolchain that is not installed", () => {
  assert.match(rustupFix({ [rustup]: `${toolchain} (default)\n` }), /rustup toolchain install/);
});

test("rustup before 1.28", () => {
  // The output of `list_toolchains` in rustup 1.24.3 to 1.27.1.
  for (const status of ["(default)", "(default) (override)", "(override)"]) {
    const fix = rustupFix({ [rustup]: `1.70.0-x\n${toolchain} ${status}\n` });
    assert.match(fix, /rustup 1\.28 or later.*rustup self update/);
  }
});

test("ANDROID_HOME points to a missing directory", () => {
  const machine = fakeMachine({ env: { ANDROID_HOME: "/no/sdk", HOME: home } });
  const failures = failed(checkMachine(machine));
  assert.match(failures[0]!.fix!, /ANDROID_HOME.*\/no\/sdk/);
  // The NDK check finds no NDK, but it still says what to do.
  assert.equal(failures.length, 2);
  assert.match(failures[1]!.fix!, /ANDROID_HOME.*NDK 28/);
});

test("ANDROID_HOME is not set", () => {
  const failures = failed(checkMachine(fakeMachine({ env: { HOME: home } })));
  assert.equal(failures.length, 2);
  assert.match(failures[0]!.fix!, /^Set ANDROID_HOME/);
});

test("ANDROID_SDK_ROOT works alone, and in place of a wrong ANDROID_HOME for Gradle", () => {
  const alone = fakeMachine({ env: { ANDROID_SDK_ROOT: sdk, HOME: home } });
  assert.deepEqual(failed(checkMachine(alone)), []);

  // cargo-ndk reads only the first variable that is set. Gradle skips it.
  const env = { ANDROID_HOME: "/no/sdk", ANDROID_SDK_ROOT: sdk, HOME: home };
  const failure = onlyFailure(fakeMachine({ env }));
  assert.equal(failure.name, "Android NDK 28 or later");
  assert.match(failure.fix!, /ANDROID_HOME/);
});

test("ANDROID_HOME and ANDROID_SDK_ROOT are different", () => {
  const env = { ANDROID_HOME: sdk, ANDROID_SDK_ROOT: "/other", HOME: home };
  const { fix } = onlyFailure(fakeMachine({ env, directories: [sdk, "/other"] }));
  assert.match(fix!, /ANDROID_HOME.*\/sdk.*ANDROID_SDK_ROOT.*\/other/);
  const same = { ANDROID_HOME: sdk, ANDROID_SDK_ROOT: `${sdk}/`, HOME: home };
  assert.deepEqual(failed(checkMachine(fakeMachine({ env: same, directories: [sdk, "/sdk/"] }))), []);
});

test("only NDK 27", () => {
  const ndks = { "/sdk/ndk/27.1.12297006": "27.1.12297006" };
  assert.match(onlyFailure(fakeMachine({ ndks })).fix!, /NDK 28/);
});

test("no NDK", () => {
  assert.match(onlyFailure(fakeMachine({ ndks: {} })).fix!, /NDK 28/);
});

test("NDK 9 and 28", () => {
  const ndks = { "/sdk/ndk/9.0.1": "9.0.1", "/sdk/ndk/28.2.1": "28.2.1", "/sdk/ndk/.DS_Store": "" };
  assert.deepEqual(failed(checkMachine(fakeMachine({ ndks }))), []);
});

test("the variables of cargo-ndk come before the SDK, in its order", () => {
  const ndks = {
    "/sdk/ndk/28.2.1": "28.2.1",
    "/old": "26.1.10909125",
    "/new": "29.0.1",
    "/versions/27.0.1": "27.0.1",
  };
  const withEnv = (env: Record<string, string>) =>
    fakeMachine({ ndks, env: { ANDROID_HOME: sdk, HOME: home, ...env } });

  for (const name of ["ANDROID_NDK_HOME", "ANDROID_NDK_ROOT", "ANDROID_NDK_PATH", "NDK_HOME"]) {
    assert.match(onlyFailure(withEnv({ [name]: "/old" })).fix!, new RegExp(`^${name} is /old`));
    assert.deepEqual(failed(checkMachine(withEnv({ [name]: "/new" }))), []);
  }
  const both = { ANDROID_NDK_ROOT: "/old", ANDROID_NDK_HOME: "/new" };
  assert.deepEqual(failed(checkMachine(withEnv(both))), []);
  // cargo-ndk also accepts a directory with one NDK for each version.
  assert.match(onlyFailure(withEnv({ NDK_HOME: "/versions" })).fix!, /^NDK_HOME/);
  assert.match(onlyFailure(withEnv({ NDK_HOME: "/none" })).fix!, /^NDK_HOME is \/none/);
});

test("cargo-ndk falls back to the standard SDK directory", () => {
  const at = (platform: NodeJS.Platform, directory: string) =>
    fakeMachine({ platform, ndks: { [`${home}/${directory}/ndk/28.2.1`]: "28.2.1" } });
  assert.deepEqual(failed(checkMachine(at("darwin", "Library/Android/sdk"))), []);
  assert.deepEqual(failed(checkMachine(at("linux", "Android/Sdk"))), []);
});

test("Node 22.12 fails, 22.13 passes", () => {
  assert.match(onlyFailure(fakeMachine({ nodeVersion: "22.12.0" })).fix!, /22\.13/);
  assert.deepEqual(failed(checkMachine(fakeMachine({ nodeVersion: "22.13.0" }))), []);
});

test("Linux skips Xcode and iOS targets", () => {
  const machine = fakeMachine({
    platform: "linux",
    commands: {
      [targetList]: "aarch64-linux-android\nx86_64-linux-android\n",
      "xcodebuild -version": null,
      "pod --version": null,
    },
  });
  const results = checkMachine(machine);
  assert.deepEqual(failed(results), []);
  assert.equal(results.length, 9);
});

test("--ios and --android limit the checks", () => {
  const ios = names(checkMachine(fakeMachine(), ["ios"]));
  const android = names(checkMachine(fakeMachine(), ["android"]));
  assert.deepEqual(ios, [
    "Node 22.13 or later",
    "Bun",
    "Rust from rustup",
    "Rust 1.88 or later",
    "Rust target aarch64-apple-ios",
    "Rust target aarch64-apple-ios-sim",
    "Rust target x86_64-apple-ios",
    "Xcode",
    "CocoaPods",
  ]);
  assert.deepEqual(android, [
    "Node 22.13 or later",
    "Bun",
    "Rust from rustup",
    "Rust 1.88 or later",
    "Rust target aarch64-linux-android",
    "Rust target x86_64-linux-android",
    "cargo-ndk",
    "Android SDK",
    "Android NDK 28 or later",
  ]);
});

test("--ios on Linux fails", () => {
  const failures = failed(checkMachine(fakeMachine({ platform: "linux" }), ["ios"]));
  assert.equal(failures.length, 1);
  assert.match(failures[0]!.fix!, /macOS/);
});

test("a machine with no tools gets a fix for each failed check", () => {
  const machine = fakeMachine({ env: {}, run: () => null, listDir: () => null });
  const results = checkMachine(machine);
  assert.equal(failed(results).length, results.length - 1); // Node is there.
  for (const result of failed(results)) assert.ok(result.fix, result.name);
});

test("the real machine gives null and does not use a shell", (t) => {
  const machine = thisMachine();
  assert.equal(machine.run("ferrum-no-such-command", []), null);
  assert.equal(machine.run(process.execPath, ["-e", "process.exit(1)"]), null);
  const print = ["-e", "process.stdout.write(process.argv[1])", "$HOME; echo"];
  assert.equal(machine.run(process.execPath, print), "$HOME; echo");
  assert.equal(machine.listDir(join(directory(t), "missing")), null);
  assert.equal(machine.readFile(join(directory(t), "missing")), null);
});

test("a stuck command gives null", () => {
  const stuck = "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)";
  const start = performance.now();
  assert.equal(thisMachine({ timeout: 500 }).run(process.execPath, ["-e", stuck]), null);
  assert.ok(performance.now() - start < 10_000);
});

/** Runs `ferrum doctor` in `bin`, with only the given shell scripts in PATH. */
function doctor(bin: string, scripts: Record<string, string>, ...args: string[]) {
  for (const [name, body] of Object.entries(scripts)) {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  }
  return spawnSync(process.execPath, [cli, "doctor", ...args], {
    cwd: bin,
    env: { PATH: bin },
    encoding: "utf8",
  });
}

test("ferrum doctor uses the toolchain of rust/ in a module", (t) => {
  const module = directory(t);
  const logDirectory = `pwd -P >> "${join(module, "log")}"`;
  const log = () => new Set(readFileSync(join(module, "log"), "utf8").trim().split("\n"));
  const rust = join(realpathSync(module), "rust");

  doctor(module, { rustup: logDirectory });
  assert.deepEqual([...log()], [realpathSync(module)]);

  writeFiles(module, { "rust/Cargo.toml": "", log: "" });
  doctor(module, { rustup: logDirectory });
  assert.deepEqual([...log()], [rust]);
});

test("ferrum doctor prints the fixes and exits with code 1", (t) => {
  const { status, stdout } = doctor(directory(t), {});
  assert.equal(status, 1);
  assert.match(stdout, /^fail {2}Rust from rustup\n {6}fix: Install Rust/m);
  assert.match(stdout, /^ok {4}Node 22\.13 or later$/m);
});

test("ferrum doctor --ios --android checks both, and rejects other options", (t) => {
  const bin = directory(t);
  assert.match(doctor(bin, {}, "--android").stdout, /cargo-ndk/);
  assert.doesNotMatch(doctor(bin, {}, "--ios").stdout, /cargo-ndk/);
  assert.match(doctor(bin, {}, "--ios", "--android").stdout, /Rust target .*-ios\n[^]*cargo-ndk/);
  const { status, stderr } = doctor(bin, {}, "--web");
  assert.equal(status, 1);
  assert.match(stderr, /--web/);
});

// A rustup command that has to pick the toolchain itself installs the one that
// rust-toolchain.toml names, also `rustup toolchain list`.
test("ferrum doctor gives rustup no reason to install a toolchain", (t) => {
  const bin = directory(t);
  const log = join(bin, "log");
  const logCall = `echo "$RUSTUP_AUTO_INSTALL $(/usr/bin/basename "$0") $*" >> "${log}"`;
  doctor(bin, {
    rustup: `${logCall}\necho "stable (active, default)"`,
    cargo: logCall,
    rustc: logCall,
  });

  assert.ok(existsSync(log));
  const calls = readFileSync(log, "utf8").trim().split("\n");
  assert.ok(calls.length >= 5, calls.join("\n"));
  for (const call of calls) {
    assert.match(
      call,
      /^0 (rustup toolchain list$|rustup target list --installed --toolchain stable$|(cargo|rustc) \+stable )/,
    );
  }
});
