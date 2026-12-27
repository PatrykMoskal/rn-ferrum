import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkMachine, thisMachine, type CheckResult, type Machine } from "../dist/doctor.js";

const sdk = "/sdk";
const targets = [
  "aarch64-linux-android",
  "x86_64-linux-android",
  "aarch64-apple-ios",
  "aarch64-apple-ios-sim",
];
const commands: Record<string, string> = {
  "cargo --version": "cargo 1.90.0",
  "cargo ndk --version": "cargo-ndk 4.1.2",
  "rustup target list --installed": targets.join("\n") + "\n",
  "xcodebuild -version": "Xcode 27.0",
  "pod --version": "1.16.2",
};

/** A Mac that passes all checks. `changes` replaces parts of it. */
function fakeMachine(
  changes: Partial<Machine> & {
    commands?: Record<string, string | null>;
    ndks?: string[] | null;
  } = {},
): Machine {
  const { commands: replaced, ndks = ["28.2.13676358"], ...rest } = changes;
  const outputs: Record<string, string | null> = { ...commands, ...replaced };
  const directories: Record<string, string[] | null> = {
    [sdk]: ["ndk", "platforms"],
    [join(sdk, "ndk")]: ndks,
  };
  return {
    platform: "darwin",
    nodeVersion: "24.11.1",
    env: { ANDROID_HOME: sdk },
    run: (command, args) => outputs[[command, ...args].join(" ")] ?? null,
    listDir: (path) => directories[path] ?? null,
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

test("complete Mac passes all checks", () => {
  const results = checkMachine(fakeMachine());
  assert.deepEqual(failed(results), []);
  assert.equal(results.length, 11);
});

test("missing Rust target", () => {
  const installed = targets.filter((target) => target !== "aarch64-linux-android").join("\n");
  const machine = fakeMachine({ commands: { "rustup target list --installed": installed } });
  assert.equal(onlyFailure(machine).fix, "rustup target add aarch64-linux-android");
});

test("missing cargo-ndk", () => {
  const machine = fakeMachine({ commands: { "cargo ndk --version": null } });
  assert.equal(onlyFailure(machine).fix, "cargo install cargo-ndk");
});

test("ANDROID_HOME points to a missing directory", () => {
  const failures = failed(checkMachine(fakeMachine({ env: { ANDROID_HOME: "/no/sdk" } })));
  assert.match(failures[0]!.fix!, /\/no\/sdk does not exist/);
  // The NDK check cannot look for an NDK, but it still says what to do.
  assert.equal(failures.length, 2);
  assert.match(failures[1]!.fix!, /ANDROID_HOME.*NDK 28/);
});

test("ANDROID_HOME is not set", () => {
  const failures = failed(checkMachine(fakeMachine({ env: {} })));
  assert.equal(failures.length, 2);
  assert.match(failures[0]!.fix!, /^Set ANDROID_HOME/);
});

test("only NDK 27", () => {
  assert.match(onlyFailure(fakeMachine({ ndks: ["27.1.12297006"] })).fix!, /NDK 28/);
});

test("no NDK directory", () => {
  assert.match(onlyFailure(fakeMachine({ ndks: null })).fix!, /NDK 28/);
});

test("NDK 9 and 28", () => {
  const machine = fakeMachine({ ndks: ["9.0.1", "28.2.13676358", ".DS_Store"] });
  assert.deepEqual(failed(checkMachine(machine)), []);
});

test("Node 22.12 fails, 22.13 passes", () => {
  assert.match(onlyFailure(fakeMachine({ nodeVersion: "22.12.0" })).fix!, /22\.13/);
  assert.deepEqual(failed(checkMachine(fakeMachine({ nodeVersion: "22.13.0" }))), []);
});

test("Linux skips Xcode and iOS targets", () => {
  const machine = fakeMachine({
    platform: "linux",
    commands: {
      "rustup target list --installed": "aarch64-linux-android\nx86_64-linux-android\n",
      "xcodebuild -version": null,
      "pod --version": null,
    },
  });
  const results = checkMachine(machine);
  assert.deepEqual(failed(results), []);
  assert.equal(results.length, 7);
});

test("a machine with no tools gets a fix for each failed check", () => {
  const machine = fakeMachine({ env: {}, run: () => null, listDir: () => null });
  const results = checkMachine(machine);
  assert.equal(failed(results).length, results.length - 1); // Node is there.
  for (const result of failed(results)) assert.ok(result.fix, result.name);
  // Without rustup, `rustup target add` alone would not work.
  const target = results.find((result) => result.name.includes("aarch64-linux-android"));
  assert.match(target!.fix!, /rustup\.rs.*rustup target add aarch64-linux-android/);
});

test("the real machine gives null and does not use a shell", () => {
  const machine = thisMachine();
  assert.equal(machine.run("ferrum-no-such-command", []), null);
  assert.equal(machine.run(process.execPath, ["-e", "process.exit(1)"]), null);
  const print = ["-e", "process.stdout.write(process.argv[1])", "$HOME; echo"];
  assert.equal(machine.run(process.execPath, print), "$HOME; echo");
  assert.equal(machine.listDir(join(tmpdir(), "ferrum-no-such-directory")), null);
});

test("ferrum doctor prints the fixes and exits with code 1", () => {
  const cli = fileURLToPath(new URL("../dist/index.js", import.meta.url));
  const emptyDir = mkdtempSync(join(tmpdir(), "ferrum-"));
  const { status, stdout } = spawnSync(process.execPath, [cli, "doctor"], {
    env: { PATH: emptyDir },
    encoding: "utf8",
  });
  assert.equal(status, 1);
  assert.match(stdout, /^fail {2}cargo-ndk\n {6}fix: cargo install cargo-ndk$/m);
  assert.match(stdout, /^ok {4}Node 22\.13 or later$/m);
});
