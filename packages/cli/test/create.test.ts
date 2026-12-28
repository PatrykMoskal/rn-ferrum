import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs, {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { createModule } from "../dist/create.js";
import { cli, directory, repo, writeFiles } from "./support.ts";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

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
  // Exactly the version of this CLI: the two are released together.
  assert.ok(cargo.includes(`\nrn-ferrum = "=${version}"\n`), cargo);
  const manifest = JSON.parse(readFileSync(join(module, "package.json"), "utf8"));
  assert.equal(manifest.name, "my-module");
  assert.equal(manifest.repository.url, "git+https://github.com/OWNER/my-module.git");
  assert.equal(manifest.devDependencies["rn-ferrum"], version);
});

test("the privacy manifest declares the file functions of the Rust standard library", (t) => {
  const module = createModule({ name: "my-module", parentDir: directory(t) });
  const text = readFileSync(join(module, "PrivacyInfo.xcprivacy"), "utf8");
  assert.match(text, /<key>NSPrivacyTracking<\/key>\s*<false\/>/);
  assert.match(text, /<key>NSPrivacyCollectedDataTypes<\/key>\s*<array\/>/);
  assert.match(text, /NSPrivacyAccessedAPICategoryFileTimestamp[^]*<string>C617\.1<\/string>/);
  if (process.platform === "darwin") {
    execFileSync("plutil", ["-lint", "PrivacyInfo.xcprivacy"], { cwd: module, stdio: "pipe" });
  }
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
    "android/.cxx/",
    "android/.gradle/",
    "*.tgz",
  ]) {
    assert.ok(ignored.includes(entry), entry);
  }
  assert.ok(!existsSync(join(module, "_gitignore")));
});

test("rejects names that do not work, with the reason", (t) => {
  const root = directory(t);
  const parentDir = join(root, "parent");
  mkdirSync(parentDir);
  const names: [RegExp, string][] = [
    [/lowercase letters/, "My-Module 1abc a_b ../x a--b a- @me/x"],
    [/Rust/, "core std alloc test fn gen"],
    [/JavaScript/, "delete function export"],
    // The hyphens are not in the name of the Java package.
    [/Java /, "int package interface inter-face final-ly"],
    [/depends on/, "uniffi thiserror rn-ferrum react typescript tsx uniffi-bindgen-react-native"],
    [/index\.ts/, "index initialized"],
    [/react-native/, "react-native react-native-image"],
    [/system library/, "log z c m android dl egl glesv2 camera2ndk binder-ndk"],
    [/Node .*built-in/, "path crypto zlib events"],
    [/iOS .*my-security/, "security"],
    [/iOS .*framework/, "vision coredata swiftui avfoundation arkitcore"],
    [/React Native|Expo/, "expo yoga jsi hermes fbjni"],
  ];

  for (const [reason, list] of names) {
    for (const name of list.split(" ")) {
      assert.throws(
        () => createModule({ name, parentDir }),
        (error: Error) => reason.test(error.message) && error.message.includes(`"${name}"`),
        `${name}: ${reason}`,
      );
    }
  }
  assert.deepEqual(readdirSync(root), ["parent"]);
  assert.deepEqual(readdirSync(parentDir), []);
});

test("accepts names that only look like the others", (t) => {
  const parentDir = directory(t);
  // The framework of core-data is core_data.framework.
  for (const name of [
    "image",
    "log-reader",
    "my-react",
    "expo-image",
    "interfaces",
    "a1-2b",
    "core-data",
  ]) {
    createModule({ name, parentDir });
  }
});

test("a failure removes only the new directory", (t) => {
  const parentDir = directory(t);
  writeFileSync(join(parentDir, "mine"), "");
  let calls = 0;
  const original = fs.writeFileSync;
  t.mock.method(fs, "writeFileSync", (...args: Parameters<typeof original>) => {
    if (++calls === 3) throw new Error("no space left");
    original(...args);
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });

  assert.throws(() => createModule({ name: "my-module", parentDir }), /no space left/);

  assert.equal(calls, 3);
  assert.deepEqual(readdirSync(parentDir), ["mine"]);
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

/** The files of scripts/pack.sh that `create --local` looks for. */
function packed(parentDir: string): void {
  writeFiles(parentDir, {
    "vendor/rn-ferrum/Cargo.toml": "",
    [`vendor/rn-ferrum-${version}.tgz`]: "",
  });
}

test("--local with the files of scripts/pack.sh gives relative paths", (t) => {
  const parentDir = directory(t);
  packed(parentDir);
  mkdirSync(join(parentDir, "modules"));

  const { status, stdout } = ferrum(join(parentDir, "modules"), "create", "my-module", "--local", "../vendor");

  assert.equal(status, 0);
  assert.match(stdout, /relative paths.*same repository/s);
  const module = join(parentDir, "modules/my-module");
  const cargo = readFileSync(join(module, "rust/Cargo.toml"), "utf8");
  assert.ok(cargo.includes('\nrn-ferrum = { path = "../../../vendor/rn-ferrum" }\n'), cargo);
  const manifest = JSON.parse(readFileSync(join(module, "package.json"), "utf8"));
  assert.equal(manifest.devDependencies["rn-ferrum"], `file:../../vendor/rn-ferrum-${version}.tgz`);
});

const ferrum = (cwd: string, ...args: string[]) =>
  spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });

test("ferrum create without --local names the packages that the module needs", (t) => {
  const parentDir = directory(t);
  const { status, stdout } = ferrum(parentDir, "create", "my-module");
  assert.equal(status, 0);
  assert.equal(
    stdout,
    "Created my-module. Read its README.md.\n" +
      `The module needs rn-ferrum ${version} from npm and crates.io. ` +
      "If that version is not there, create the module with --local.\n",
  );
});

test("ferrum create --local says what to change before sharing", (t) => {
  const parentDir = directory(t);
  const { status, stdout } = ferrum(parentDir, "create", "my-module", "--local", repo);
  assert.equal(status, 0);
  assert.match(stdout, /refers to a directory on this computer/);
  assert.ok(stdout.includes(`"rn-ferrum": "${version}"`), stdout);
  assert.ok(stdout.includes(`rn-ferrum = "=${version}"`), stdout);
});

test("help and version", (t) => {
  const cwd = directory(t);
  for (const args of [["--help"], ["-h"], ["create", "--help"], ["record-build", "-h"], ["doctor", "--help"]]) {
    const { status, stdout, stderr } = ferrum(cwd, ...args);
    assert.equal(status, 0, args.join(" "));
    assert.match(stdout, /^Usage: ferrum create/);
    assert.equal(stderr, "");
  }
  const { status, stdout } = ferrum(cwd, "--version");
  assert.equal(status, 0);
  assert.equal(stdout, `${version}\n`);
});

test("wrong arguments give the usage and exit code 1", (t) => {
  const cwd = directory(t);
  for (const args of [[], ["toString"], ["create"], ["create", "a", "b"]]) {
    const { status, stderr } = ferrum(cwd, ...args);
    assert.equal(status, 1, args.join(" "));
    assert.match(stderr, /^Usage: ferrum create/);
  }
  assert.deepEqual(readdirSync(cwd), []);
});

test("cargo accepts a module inside another workspace", (t) => {
  const parentDir = directory(t);
  writeFiles(parentDir, {
    "Cargo.toml": '[workspace]\nresolver = "2"\nmembers = ["app"]\n',
    "app/Cargo.toml": '[package]\nname = "app"\nversion = "0.1.0"\nedition = "2021"\n',
    "app/src/lib.rs": "",
  });
  const module = createModule({ name: "my-module", parentDir });

  const args = ["metadata", "--no-deps", "--format-version", "1"];
  execFileSync("cargo", args, { cwd: join(module, "rust"), stdio: "pipe" });
});

test("new module passes its own tests", (t) => {
  // The space checks that the paths to the repository are quoted.
  const parentDir = join(directory(t), "new modules");
  mkdirSync(parentDir);
  const module = createModule({ name: "my-module", parentDir, localRepo: repo });
  // With this variable, the inner test runner reports to this one and exits with 0.
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  const run = (command: string, ...args: string[]) =>
    spawnSync(command, args, { cwd: module, env, encoding: "utf8" });

  assert.equal(run("bun", "install").status, 0);
  const { stdout, stderr } = run("bun", "run", "test");
  assert.match(stdout, /pass 3\b/, stderr);

  const pack = run("npm", "pack", "--dry-run");
  assert.notEqual(pack.status, 0);
  assert.match(pack.stderr, /src\/index\.tsx is missing/);
});

test("a build of the CLI removes old files from dist", (t) => {
  const copy = directory(t);
  const source = join(repo, "packages/cli");
  for (const path of ["src", "tsconfig.json", "package.json"]) {
    cpSync(join(source, path), join(copy, path), { recursive: true });
  }
  symlinkSync(join(repo, "node_modules"), join(copy, "node_modules"), "dir");
  writeFiles(copy, { "dist/old.js": "" });
  execFileSync("bun", ["run", "build"], { cwd: copy, stdio: "pipe" });
  assert.ok(existsSync(join(copy, "dist/index.js")));
  assert.ok(!existsSync(join(copy, "dist/old.js")));
});

test("scripts/pack.sh leaves no directory after a failure", (t) => {
  const root = directory(t);
  const manifest = (name: string, prepack: string) =>
    JSON.stringify({ name, version: "1.0.0", scripts: { prepack } });
  writeFiles(root, {
    "packages/cli/package.json": manifest("cli", "true"),
    "modules/image/package.json": manifest("image", "true"),
  });
  cpSync(join(repo, "scripts/pack.sh"), join(root, "scripts/pack.sh"));
  const pack = () => execFileSync(join(root, "scripts/pack.sh"), [join(root, "out")], { stdio: "pipe" });
  // The packages are ready, and the crate is missing.
  assert.throws(pack);
  assert.ok(!existsSync(join(root, "out")));

  writeFiles(root, {
    "crates/rn-ferrum/Cargo.toml": "",
    "crates/rn-ferrum/LICENSE": "MIT",
    "crates/rn-ferrum/README.md": "",
    "crates/rn-ferrum/src/lib.rs": "",
  });
  pack();
  assert.ok(existsSync(join(root, "out/image-1.0.0.tgz")));
  assert.ok(existsSync(join(root, "out/rn-ferrum/src/lib.rs")));
  assert.ok(existsSync(join(root, "out/rn-ferrum/LICENSE")));
  // Cargo.toml names it, so cargo needs it.
  assert.ok(existsSync(join(root, "out/rn-ferrum/README.md")));
  // Fails before it packs: npm prints nothing.
  const noParent = join(root, "missing/out");
  const { status, stdout, stderr } = spawnSync(join(root, "scripts/pack.sh"), [noParent], {
    encoding: "utf8",
  });
  assert.equal(status, 1);
  assert.equal(stdout, "");
  assert.match(stderr, /missing is not a directory/);
  // A second run must not change the files.
  assert.throws(pack);
  assert.ok(!existsSync(join(root, "out/files")));
});

test("scripts/pack.sh --no-image needs no builds of the image module", (t) => {
  const root = directory(t);
  writeFiles(root, {
    "packages/cli/package.json": '{ "name": "cli", "version": "1.0.0" }',
    // Without a build, its prepack script fails.
    "modules/image/package.json":
      '{ "name": "image", "version": "1.0.0", "scripts": { "prepack": "false" } }',
    "crates/rn-ferrum/Cargo.toml": "",
    "crates/rn-ferrum/LICENSE": "MIT",
    "crates/rn-ferrum/README.md": "",
    "crates/rn-ferrum/src/lib.rs": "",
  });
  cpSync(join(repo, "scripts/pack.sh"), join(root, "scripts/pack.sh"));
  const pack = (...args: string[]) =>
    spawnSync(join(root, "scripts/pack.sh"), args, { cwd: root, encoding: "utf8" });

  assert.notEqual(pack("out").status, 0);
  const { status, stderr } = pack("--no-image", "out");
  assert.equal(status, 0, stderr);
  assert.deepEqual(readdirSync(join(root, "out")).sort(), ["cli-1.0.0.tgz", "rn-ferrum"]);

  // A wrong option must not become the name of a directory.
  for (const args of [["--no-images"], ["--no-image"], ["--no-images", "new"], ["new", "--no-image"]]) {
    const wrong = pack(...args);
    assert.equal(wrong.status, 1);
    assert.match(wrong.stderr, /^Usage: /);
  }
  assert.deepEqual(readdirSync(root).sort(), ["crates", "modules", "out", "packages", "scripts"]);
});
