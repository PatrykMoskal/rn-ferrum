import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, renameSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { Platform } from "../dist/machine.js";
import { checkPackage, recordBuild } from "../dist/package.js";
import { cli, directory, writeFiles } from "./support.ts";

const lib = "rust/src/lib.rs";
const iosBinary = "ios/my_module.xcframework/ios-arm64/my_module.framework/my_module";
const androidBinary = (abi: string) => `android/src/main/jniLibs/${abi}/libmy_module.so`;

const cargo = (name: string, more = "") =>
  `[package]\nname = "${name}"\nversion = "0.1.0"\nedition = "2021"\n${more}`;

/** A module that was not built yet. It uses the crate `helper` in the directory beside it. */
function newModule(t: TestContext): string {
  const root = directory(t);
  const cdylib = '[lib]\ncrate-type = ["lib", "cdylib"]\n[workspace]\n[dependencies]\n';
  writeFiles(root, {
    "my-module/rust/Cargo.toml": cargo("my_module", `${cdylib}helper = { path = "../../helper" }\n`),
    "my-module/rust/src/lib.rs": "/// Adds.\npub fn add() {}\n",
    "my-module/ubrn.config.yaml": "rust:\n  directory: rust\n",
    "helper/Cargo.toml": cargo("helper"),
    "helper/src/lib.rs": "",
  });
  return join(root, "my-module");
}

/**
 * What `ubrn build jsi2 <platform> --and-generate` does, for the check: it
 * writes the bindings and binaries that belong to the sources.
 */
function build(module: string, platform: Platform, change = ""): void {
  const outputs = platform === "ios" ? [iosBinary] : ["arm64-v8a", "x86_64"].map(androidBinary);
  const script = `
    const fs = require("node:fs");
    const { dirname } = require("node:path");
    const source = fs.readFileSync("${lib}", "utf8");
    const write = (path, text) => {
      fs.mkdirSync(dirname(path), { recursive: true });
      fs.writeFileSync(path, text);
    };
    write("src/index.tsx", "");
    write("src/generated/my_module.ts", "bindings of " + source);
    write("rust/Cargo.lock", "written by the first build");
    write("rust/target/CACHEDIR.TAG", "");
    write("rust/target/output", String(Math.random()));
    for (const path of ${JSON.stringify(outputs)}) write(path, "binary of " + source);
    ${change}`;
  recordBuild(module, platform, [process.execPath, "-e", script]);
}

function builtModule(t: TestContext): string {
  const module = newModule(t);
  build(module, "ios");
  build(module, "android");
  assert.deepEqual(checkPackage(module), []);
  return module;
}

const edit = (module: string, path: string, text: string) =>
  writeFileSync(join(module, path), text);

test("a module that was not built names each missing part", (t) => {
  const problems = checkPackage(newModule(t));
  assert.deepEqual(problems, [
    "src/index.tsx is missing. Run the scripts build:ios and build:android.",
    `${iosBinary} is missing. Run the script build:ios.`,
    `${androidBinary("arm64-v8a")} is missing. Run the script build:android.`,
    `${androidBinary("x86_64")} is missing. Run the script build:android.`,
  ]);
});

test("one missing ABI", (t) => {
  const module = builtModule(t);
  renameSync(join(module, androidBinary("x86_64")), join(module, "moved"));
  assert.deepEqual(checkPackage(module), [
    `${androidBinary("x86_64")} is missing. Run the script build:android.`,
  ]);
});

test("a changed documentation comment makes both platforms stale", (t) => {
  const module = builtModule(t);
  const before = readFileSync(join(module, lib), "utf8");
  edit(module, lib, before.replace("Adds.", "Adds nothing."));
  assert.deepEqual(checkPackage(module), [
    `Changed since the last iOS build: ${lib}. Run the script build:ios.`,
    `Changed since the last Android build: ${lib}. Run the script build:android.`,
  ]);

  // The new bindings do not match the old iOS binary.
  build(module, "android");
  const problems = checkPackage(module);
  assert.equal(problems.length, 1);
  assert.match(problems[0]!, /iOS build: rust\/src\/lib\.rs, src\/generated\/my_module\.ts\./);

  build(module, "ios");
  assert.deepEqual(checkPackage(module), []);
});

test("a change that was undone is not stale", (t) => {
  const module = builtModule(t);
  const before = readFileSync(join(module, lib), "utf8");
  edit(module, lib, "");
  assert.equal(checkPackage(module).length, 2);
  edit(module, lib, before);
  assert.deepEqual(checkPackage(module), []);
});

test("new file times and a new location are not stale", (t) => {
  const module = builtModule(t);
  utimesSync(join(module, lib), new Date(), new Date(Date.now() + 60_000));
  utimesSync(join(module, iosBinary), new Date(0), new Date(0));
  assert.deepEqual(checkPackage(module), []);

  const copy = directory(t);
  cpSync(join(module, ".."), copy, { recursive: true });
  assert.deepEqual(checkPackage(join(copy, "my-module")), []);
});

test("new, removed and local dependency files are stale", (t) => {
  const module = builtModule(t);
  const stale = () => checkPackage(module)[0] ?? "";

  edit(module, "rust/src/new.rs", "");
  assert.match(stale(), /rust\/src\/new\.rs/);
  renameSync(join(module, "rust/src/new.rs"), join(module, "new.rs"));
  assert.equal(stale(), "");

  renameSync(join(module, "rust/Cargo.lock"), join(module, "Cargo.lock"));
  assert.match(stale(), /rust\/Cargo\.lock/);
  renameSync(join(module, "Cargo.lock"), join(module, "rust/Cargo.lock"));

  edit(module, "../helper/src/lib.rs", "// changed");
  assert.match(stale(), /\.\.\/helper\/src\/lib\.rs/);
});

test("build output, Finder files and files beside the framework do not count", (t) => {
  const module = builtModule(t);
  edit(module, "rust/target/output", "changed");
  edit(module, "rust/src/.DS_Store", "");
  edit(module, "ios/notes.txt", "");
  assert.deepEqual(checkPackage(module), []);
});

test("binaries and bindings from another build are stale", (t) => {
  const module = builtModule(t);
  edit(module, androidBinary("arm64-v8a"), "from an old build");
  assert.match(checkPackage(module)[0]!, /Android build: android\/.*libmy_module\.so/);
  build(module, "android");

  // For example, Git restored the bindings.
  edit(module, "src/generated/my_module.ts", "old");
  assert.equal(checkPackage(module).length, 2);
});

test("binaries without a record", (t) => {
  const module = builtModule(t);
  renameSync(join(module, ".ferrum"), join(module, "moved"));
  assert.match(checkPackage(module)[0]!, /^ferrum has no record of the last iOS build\. Run/);
});

test("a failed build leaves no record", (t) => {
  const module = builtModule(t);
  assert.throws(() => build(module, "ios", "process.exit(1)"));
  assert.match(checkPackage(module)[0]!, /no record of the last iOS build/);
});

test("a source that changes during the build", (t) => {
  const module = builtModule(t);
  const change = `write("${lib}", "// newer");`;
  assert.throws(() => build(module, "ios", change), /rust\/src\/lib\.rs changed during the build/);
  assert.match(checkPackage(module)[0]!, /no record of the last iOS build/);
});

test("ferrum record-build and check-package", (t) => {
  const module = newModule(t);
  const ferrum = (...args: string[]) =>
    spawnSync(process.execPath, [cli, ...args], { cwd: module, encoding: "utf8" });

  const check = ferrum("check-package");
  assert.equal(check.status, 1);
  assert.match(check.stderr, /^src\/index\.tsx is missing.*\n.*my_module is missing/);

  // The options belong to the build command.
  const print = [process.execPath, "-p", "process.argv[1]", "--", "--help"];
  const record = ferrum("record-build", "ios", ...print);
  assert.equal(record.status, 0, record.stderr);
  assert.equal(record.stdout, "--help\n");
  assert.ok(existsSync(join(module, ".ferrum/builds/ios.json")));

  for (const args of [[], ["web", "true"], ["ios"]]) {
    const { status, stderr } = ferrum("record-build", ...args);
    assert.equal(status, 1);
    assert.match(stderr, /^Usage/);
  }

  build(module, "ios");
  build(module, "android");
  const { status, stdout, stderr } = ferrum("check-package");
  // Silent, because `npm pack --json` prints to the same output.
  assert.deepEqual([status, stdout, stderr], [0, "", ""]);
});
