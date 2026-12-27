import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { createModule } from "../dist/create.js";

const repo = fileURLToPath(new URL("../../..", import.meta.url));

/** A new directory that is removed after the test. */
function directory(t: TestContext): string {
  const path = mkdtempSync(join(tmpdir(), "ferrum-create-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

function filesIn(path: string): string[] {
  return readdirSync(path, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
}

test("replaces all placeholders", (t) => {
  const parentDir = directory(t);

  const module = createModule({ name: "my-module", parentDir });

  assert.equal(module, join(parentDir, "my-module"));
  for (const file of filesIn(module)) {
    assert.ok(!readFileSync(file, "utf8").includes("{{"), file);
  }
  const cargo = readFileSync(join(module, "rust", "Cargo.toml"), "utf8");
  assert.match(cargo, /^name = "my_module"$/m);
  assert.match(cargo, /^rn-ferrum = "0\.1"$/m);
  const manifest = JSON.parse(readFileSync(join(module, "package.json"), "utf8"));
  assert.equal(manifest.name, "my-module");
  assert.equal(manifest.repository.url, "git+https://github.com/OWNER/my-module.git");
  assert.equal(manifest.devDependencies["rn-ferrum"], "^0.1.0");
});

test("writes .gitignore", (t) => {
  const module = createModule({ name: "my-module", parentDir: directory(t) });

  const ignored = readFileSync(join(module, ".gitignore"), "utf8").split("\n");

  for (const entry of [
    "node_modules/",
    "target/",
    ".ferrum/",
    "*.xcframework",
    "jniLibs/",
    "android/build/",
  ]) {
    assert.ok(ignored.includes(entry), entry);
  }
  assert.ok(!existsSync(join(module, "_gitignore")));
});

test("rejects invalid names", (t) => {
  const root = directory(t);
  const parentDir = join(root, "parent");
  mkdirSync(parentDir);

  for (const name of [
    "My-Module",
    "1abc",
    "a b",
    "../x",
    "a--b",
    "core",
    "std",
    "alloc",
    "test",
    "fn",
    "gen",
    // The module depends on crates with these names.
    "rn-ferrum",
    "uniffi",
    "thiserror",
  ]) {
    assert.throws(() => createModule({ name, parentDir }), /name/, name);
  }
  assert.deepEqual(readdirSync(root), ["parent"]);
  assert.deepEqual(readdirSync(parentDir), []);
});

test("does not write to an existing directory", (t) => {
  const parentDir = directory(t);
  const existing = join(parentDir, "my-module");
  mkdirSync(existing);
  writeFileSync(join(existing, "package.json"), "mine");

  assert.throws(() => createModule({ name: "my-module", parentDir }), /already exists/);

  assert.deepEqual(readdirSync(existing), ["package.json"]);
  assert.equal(readFileSync(join(existing, "package.json"), "utf8"), "mine");
});

test("a wrong --local path creates nothing", (t) => {
  const parentDir = directory(t);

  assert.throws(
    () => createModule({ name: "my-module", parentDir, localRepo: parentDir }),
    /is not an rn-ferrum repository/,
  );
  assert.deepEqual(readdirSync(parentDir), []);
});

test("new module passes its own tests", (t) => {
  // The space checks that the paths to the repository are quoted.
  const parentDir = join(directory(t), "new modules");
  mkdirSync(parentDir);
  const module = createModule({ name: "my-module", parentDir, localRepo: repo });
  // With this variable, the inner test runner reports to this one and exits with 0.
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  const bun = (...args: string[]) =>
    execFileSync("bun", args, { cwd: module, env, encoding: "utf8", stdio: "pipe" });

  bun("install");
  const output = bun("run", "test");

  assert.match(output, /pass 3\b/);
});
