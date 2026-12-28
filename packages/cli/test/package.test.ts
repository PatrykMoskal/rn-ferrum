import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { Platform } from "../dist/machine.js";
import { checkPackage, recordBuild } from "../dist/package.js";
import { cli, directory, writeFiles } from "./support.ts";

const lib = "rust/src/lib.rs";
const iosFile = (path: string) => `ios/my_module.xcframework/${path}`;
const iosBinary = iosFile("ios-arm64/my_module.framework/my_module");
const iosFiles = [
  iosFile("Info.plist"),
  iosBinary,
  iosFile("ios-arm64/my_module.framework/Info.plist"),
  iosFile("ios-arm64_x86_64-simulator/my_module.framework/my_module"),
  iosFile("ios-arm64_x86_64-simulator/my_module.framework/Info.plist"),
];
const privacy = "PrivacyInfo.xcprivacy";
const slices = ["ios-arm64", "ios-arm64_x86_64-simulator"];
/** What `record-build` adds to the output of ubrn. */
const iosManifests = slices.map((slice) => iosFile(`${slice}/my_module.framework/${privacy}`));
// Also proves that the template follows the advice in the messages.
const iosTargets = /^ios:\n {2}targets: .*$/m.exec(
  readFileSync(new URL("../template/ubrn.config.yaml", import.meta.url), "utf8"),
)![0];
const simulatorHint =
  "The library for the simulator must be for both processors. " +
  `For that, ubrn.config.yaml needs these lines:\n${iosTargets}`;
const androidBinary = (abi: string) => `android/src/main/jniLibs/${abi}/libmy_module.so`;

const cargo = (name: string, more = "") =>
  `[package]\nname = "${name}"\nversion = "0.1.0"\nedition = "2021"\n${more}`;

const cdylib = '[lib]\ncrate-type = ["lib", "cdylib"]\n[workspace]\n[dependencies]\n';

/** A module that was not built yet. It uses the crate `helper` in the directory beside it. */
function newModule(t: TestContext): string {
  const root = directory(t);
  writeFiles(root, {
    "my-module/package.json": '{ "name": "my-module", "version": "0.1.0" }',
    "my-module/rust/Cargo.toml": cargo("my_module", `${cdylib}helper = { path = "../../helper" }\n`),
    "my-module/rust/src/lib.rs": "/// Adds.\npub fn add() {}\n",
    "my-module/ubrn.config.yaml": "rust:\n  directory: rust\n",
    [`my-module/${privacy}`]: "reasons",
    "helper/Cargo.toml": cargo("helper"),
    "helper/src/lib.rs": "",
  });
  return join(root, "my-module");
}

/**
 * What `ubrn build jsi2 <platform> --and-generate` does, for the check: it
 * writes the bindings and binaries that belong to the sources.
 */
function buildCommand(platform: Platform, change = ""): string[] {
  const outputs =
    platform === "ios"
      ? [...iosFiles, "MyModule.podspec"]
      : [
          ...["arm64-v8a", "x86_64"].map(androidBinary),
          "android/build.gradle",
          "android/src/main/AndroidManifest.xml",
          "android/src/main/java/com/mymodule/MyModulePackage.java",
        ];
  const script = `
    const fs = require("node:fs");
    const { dirname } = require("node:path");
    const source = fs.readFileSync("${lib}", "utf8");
    const write = (path, text) => {
      fs.mkdirSync(dirname(path), { recursive: true });
      fs.writeFileSync(path, text);
    };
    write("src/index.tsx", "");
    write("src/generated/index.ts", "");
    write("src/generated/my_module.ts", "bindings of " + source);
    write("rust/target/CACHEDIR.TAG", "");
    write("rust/target/output", String(Math.random()));
    for (const path of ${JSON.stringify(outputs)}) write(path, "binary of " + source);
    ${change}`;
  return [process.execPath, "-e", script];
}

const build = (module: string, platform: Platform, change?: string) =>
  recordBuild(module, platform, buildCommand(platform, change));

function builtModule(t: TestContext): string {
  const module = newModule(t);
  build(module, "ios");
  build(module, "android");
  assert.deepEqual(checkPackage(module), []);
  return module;
}

const edit = (module: string, path: string, text: string) => writeFiles(module, { [path]: text });

/** The first problem, or an empty string. */
const stale = (module: string) => checkPackage(module)[0] ?? "";

test("a module that was not built names each missing part", (t) => {
  const problems = checkPackage(newModule(t));
  assert.deepEqual(problems, [
    "src/index.tsx is missing. Run the scripts build:ios and build:android.",
    "src/generated/*.ts is missing. Run the scripts build:ios and build:android.",
    ...[...iosFiles.slice(0, 3), iosManifests[0], ...iosFiles.slice(3), iosManifests[1], "*.podspec"].map(
      (path) => `${path} is missing. Run the script build:ios.`,
    ),
    ...[
      androidBinary("arm64-v8a"),
      androidBinary("x86_64"),
      "android/build.gradle",
      "android/src/main/AndroidManifest.xml",
      "android/src/main/java/**/*Package.java",
    ].map((path) => `${path} is missing. Run the script build:android.`),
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

  edit(module, "rust/src/new.rs", "");
  assert.match(stale(module), /rust\/src\/new\.rs/);
  renameSync(join(module, "rust/src/new.rs"), join(module, "new.rs"));
  assert.equal(stale(module), "");

  edit(module, "../helper/src/lib.rs", "// changed");
  assert.match(stale(module), /\.\.\/helper\/src\/lib\.rs/);
});

test("a changed or missing Cargo.lock", (t) => {
  const module = builtModule(t);
  const lock = join(module, "rust/Cargo.lock");
  writeFileSync(lock, `${readFileSync(lock, "utf8")}\n# changed\n`);
  assert.match(stale(module), /rust\/Cargo\.lock/);

  renameSync(lock, join(module, "Cargo.lock"));
  assert.match(stale(module), /Cargo\.lock.*Run the scripts build:ios and build:android/s);
  assert.ok(!existsSync(lock));
});

test("the workspace of a dependency: its Cargo.toml counts, its Cargo.lock does not", (t) => {
  const module = newModule(t);
  writeFiles(module, {
    "../helper/Cargo.toml": '[workspace]\nmembers = ["inner"]\n[workspace.package]\nedition = "2021"\n',
    "../helper/Cargo.lock": "",
    "../helper/inner/Cargo.toml": '[package]\nname = "helper"\nversion = "0.1.0"\nedition.workspace = true\n',
    "../helper/inner/src/lib.rs": "",
    "../helper/inner/Cargo.lock": "",
    "rust/Cargo.toml": cargo("my_module", `${cdylib}helper = { path = "../../helper/inner" }\n`),
  });
  build(module, "ios");
  build(module, "android");
  edit(module, "../helper/Cargo.lock", "changed");
  edit(module, "../helper/inner/Cargo.lock", "changed");
  assert.equal(stale(module), "");

  const manifest = '[workspace]\nmembers = ["inner"]\n[workspace.package]\nedition = "2024"\n';
  edit(module, "../helper/Cargo.toml", manifest);
  assert.match(stale(module), /build: \.\.\/helper\/Cargo\.toml\./);
});

test("a module inside the crate that it uses", (t) => {
  const root = directory(t);
  const module = join(root, "bindings/my-module");
  writeFiles(root, {
    "Cargo.toml": cargo("core1"),
    "src/lib.rs": "",
    "bindings/my-module/package.json": '{ "name": "my-module", "version": "0.1.0" }',
    "bindings/my-module/ubrn.config.yaml": "",
    [`bindings/my-module/${privacy}`]: "",
    "bindings/my-module/rust/Cargo.toml": cargo(
      "my_module",
      `${cdylib}core1 = { path = "../../.." }\n`,
    ),
    "bindings/my-module/rust/src/lib.rs": "",
  });
  build(module, "ios");
  build(module, "android");
  build(module, "ios");
  assert.deepEqual(checkPackage(module), []);

  // Files of the module that are not Rust sources, and another module.
  edit(module, "src/other.ts", "");
  edit(module, "README.md", "");
  edit(root, "bindings/other/ubrn.config.yaml", "");
  edit(root, "bindings/other/ios/binary", "");
  assert.deepEqual(checkPackage(module), []);

  edit(root, "src/lib.rs", "// changed");
  assert.match(stale(module), /build: \.\.\/\.\.\/src\/lib\.rs\./);
  build(module, "ios");
  build(module, "android");
  edit(module, "rust/src/lib.rs", "// changed");
  assert.match(stale(module), /build: rust\/src\/lib\.rs\./);
});

test("a module in the same directory as the crate that it uses", (t) => {
  const module = newModule(t);
  writeFiles(module, {
    "Cargo.toml": cargo("core1"),
    "src/lib.rs": "",
    "rust/Cargo.toml": cargo("my_module", `${cdylib}core1 = { path = ".." }\n`),
  });
  build(module, "ios");
  build(module, "android");
  assert.deepEqual(checkPackage(module), []);

  // `npm publish` after `npm pack`.
  edit(module, "my-module-0.1.0.tgz", "");
  assert.equal(stale(module), "");
  // A Rust file can include these.
  for (const path of ["README.md", "data/test.tgz", "src/lib.rs"]) {
    edit(module, path, "// changed");
    assert.ok(stale(module).includes(`${path}`), path);
  }
});

const members = (list: string) => `[workspace]\nmembers = [${list}]\nresolver = "2"\n`;
const inherits = '[package]\nname = "helper"\nversion = "0.1.0"\nedition.workspace = true\n';
const edition = (year: number) => `[workspace.package]\nedition = "${year}"\n`;

// cargo refuses some of these crates as the root of a build, but not as a
// dependency. The first file is in the workspace of the helper.
const layouts: Record<string, Record<string, string>> = {
  "is not a member of the workspace above it": {
    "../Cargo.toml": members('"core"'),
    "../core/Cargo.toml": cargo("core1"),
    "../core/src/lib.rs": "",
  },
  "has a workspace with a missing member": {
    "../helper/Cargo.toml": cargo("helper", members('"gone"')),
  },
  "is in a virtual workspace with a glob and a missing member": {
    "../group/Cargo.toml": members('"crates/*", "gone"') + edition(2021),
    "../group/crates/helper/Cargo.toml": inherits,
    "../group/crates/helper/src/lib.rs": "",
  },
  "names its workspace": {
    "../elsewhere/Cargo.toml": members('"../helper"') + edition(2021),
    "../helper/Cargo.toml": inherits.replace("[package]", '[package]\nworkspace = "../elsewhere"'),
  },
  "is excluded from the nearest workspace": {
    "../Cargo.toml": members('"a/helper", "gone"') + edition(2021),
    "../a/Cargo.toml": `${members("")}exclude = ["helper"]\n`,
    "../a/helper/Cargo.toml": inherits,
    "../a/helper/src/lib.rs": "",
  },
};
for (const [layout, files] of Object.entries(layouts)) {
  for (const patch of [false, true]) {
    test(`a ${patch ? "patched" : "path"} dependency that ${layout}`, (t) => {
      const module = newModule(t);
      const manifest = Object.keys(files).find((path) => path.endsWith("helper/Cargo.toml"));
      const path = join("..", manifest ?? "../helper/Cargo.toml", "..");
      const dependency = patch
        ? `helper = "0.1"\n[patch.crates-io]\nhelper = { path = "${path}" }\n`
        : `helper = { path = "${path}" }\n`;
      writeFiles(module, { "rust/Cargo.toml": cargo("my_module", cdylib + dependency), ...files });
      // cargo itself accepts the layout. This also writes Cargo.lock.
      const check = ["check", "--quiet", "--offline"];
      execFileSync("cargo", check, { cwd: join(module, "rust"), stdio: "pipe" });

      build(module, "ios");
      build(module, "android");
      assert.deepEqual(checkPackage(module), []);
      const [workspace, text] = Object.entries(files)[0]!;
      edit(module, workspace, `${text}# changed\n`);
      assert.ok(stale(module).includes(`build: ${workspace}.`), stale(module));
    });
  }
}

test("links in a crate that make a circle, and files that nobody can read", (t) => {
  const module = newModule(t);
  const src = join(module, "../helper/src");
  symlinkSync("..", join(src, "up"));
  symlinkSync("../..", join(src, "root"));
  symlinkSync("self", join(src, "self"));
  symlinkSync("missing", join(src, "dangling"));
  writeFileSync(join(src, "secret"), "", { mode: 0 });
  build(module, "ios");
  build(module, "android");
  assert.deepEqual(checkPackage(module), []);
  edit(module, "../helper/src/lib.rs", "// changed");
  assert.match(stale(module), /build: .*helper\/src\/lib\.rs/);
});

/**
 * A module without a network, that depends on the crate `win` of a registry.
 * It was built before, and `isDownloaded` tells if cargo also has `win`.
 */
function moduleWithoutNetwork(t: TestContext, table: string, isDownloaded = false): string {
  const module = newModule(t);
  const root = join(module, "..");
  writeFiles(root, { "win-1.0.0/Cargo.toml": cargo("win").replace("0.1.0", "1.0.0"), "win-1.0.0/src/lib.rs": "" });
  mkdirSync(join(root, "registry"));
  // Without the extra files that tar adds on a Mac. cargo refuses them.
  const env = { ...process.env, COPYFILE_DISABLE: "1" };
  execFileSync("tar", ["-czf", "registry/win", "win-1.0.0"], { cwd: root, env });
  const cksum = createHash("sha256").update(readFileSync(join(root, "registry/win"))).digest("hex");
  const line = { name: "win", vers: "1.0.0", deps: [], cksum, features: {}, yanked: false };
  writeFiles(root, {
    "index/config.json": JSON.stringify({ dl: `file://${root}/registry/{crate}` }),
    "index/3/w/win": JSON.stringify(line),
    "home/config.toml":
      `[registries.local]\nindex = "file://${root}/index"\n[net]\nretry = 0\ngit-fetch-with-cli = true\n`,
    "my-module/rust/Cargo.toml": cargo(
      "my_module",
      `${cdylib}helper = { path = "../../helper" }\n[${table}]\nwin = { version = "1", registry = "local" }\n`,
    ),
  });
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@localhost", ...args], {
      cwd: join(root, "index"),
      stdio: "pipe",
    });
  git("init", "--quiet");
  git("add", ".");
  git("commit", "--quiet", "--no-gpg-sign", "-m", "index");

  const home = process.env.CARGO_HOME;
  process.env.CARGO_HOME = join(root, "home");
  t.after(() => {
    if (home === undefined) delete process.env.CARGO_HOME;
    else process.env.CARGO_HOME = home;
  });
  const cwd = join(module, "rust");
  if (isDownloaded) execFileSync("cargo", ["fetch", "--quiet"], { cwd, stdio: "pipe" });
  renameSync(join(root, "registry"), join(root, "offline"));
  // cargo can build it.
  execFileSync("cargo", ["check", "--quiet"], { cwd, stdio: "pipe" });
  return module;
}

const windowsOnly = "target.'cfg(windows)'.dependencies";

test("a build without a network, when cargo has all crates", (t) => {
  const module = moduleWithoutNetwork(t, windowsOnly, true);
  const warn = t.mock.method(console, "warn", () => {});
  build(module, "ios");
  build(module, "android");
  assert.equal(warn.mock.callCount(), 0);
  assert.deepEqual(checkPackage(module), []);
  edit(module, "../helper/src/lib.rs", "// changed");
  assert.match(stale(module), /build: \.\.\/helper\/src\/lib\.rs\./);
});

for (const [crate, table] of Object.entries({
  "a crate for another system": windowsOnly,
  "a crate for tests": "dev-dependencies",
})) {
  test(`${crate} that was not downloaded: the build runs and is not recorded`, (t) => {
    const module = moduleWithoutNetwork(t, table);
    const warn = t.mock.method(console, "warn", () => {});
    build(module, "ios");
    assert.ok(existsSync(join(module, iosBinary)));
    assert.ok(!existsSync(join(module, ".ferrum/builds/ios.json")));
    assert.match(String(warn.mock.calls[0]?.arguments[0]), /did not record the build.*win/s);
  });
}

test("a crate from [patch.crates-io]", (t) => {
  const module = newModule(t);
  writeFiles(module, {
    "rust/Cargo.toml": cargo(
      "my_module",
      `${cdylib}patched = "1"\n[patch.crates-io]\npatched = { path = "../../patched" }\n`,
    ),
    "../patched/Cargo.toml": cargo("patched").replace("0.1.0", "1.0.0"),
    "../patched/src/lib.rs": "",
    // So that the test needs no network.
    "rust/Cargo.lock":
      'version = 4\n[[package]]\nname = "my_module"\nversion = "0.1.0"\ndependencies = ["patched"]\n' +
      '[[package]]\nname = "patched"\nversion = "1.0.0"\n',
  });
  build(module, "ios");
  build(module, "android");
  edit(module, "../patched/src/lib.rs", "// changed");
  assert.match(stale(module), /\.\.\/patched\/src\/lib\.rs/);
});

test("cargo config and toolchain files, up to the root of the repository", (t) => {
  const module = newModule(t);
  mkdirSync(join(module, "../.git"));
  build(module, "ios");
  build(module, "android");
  for (const path of [
    "rust/.cargo/config.toml",
    ".cargo/config.toml",
    ".cargo/config",
    "../.cargo/config.toml",
    "rust-toolchain.toml",
    "../rust-toolchain",
  ]) {
    assert.equal(stale(module), "", path);
    // `[alias]` is valid in a config. The toolchain is the active one.
    const isConfig = path.includes("config");
    edit(module, path, isConfig ? "[alias]\n" : `[toolchain]\ncomponents = ["cargo"]\n`);
    assert.ok(stale(module).includes(`build: ${path}.`), `${path}: ${stale(module)}`);
    renameSync(join(module, path), join(module, "../moved"));
  }
});

test("the name and version in package.json count, the rest does not", (t) => {
  const module = builtModule(t);
  edit(module, "package.json", '{ "name": "my-module", "version": "0.1.0", "license": "MIT" }');
  assert.equal(stale(module), "");
  for (const manifest of [
    '{ "name": "my-module", "version": "0.2.0" }',
    '{ "name": "other", "version": "0.1.0" }',
  ]) {
    edit(module, "package.json", manifest);
    assert.match(stale(module), /name and version in package\.json/);
  }
});

test("build output, Finder files and files beside the framework do not count", (t) => {
  const module = builtModule(t);
  edit(module, "rust/target/output", "changed");
  // A build of the helper alone. cargo tags only a target directory that it made.
  edit(module, "../helper/target/CACHEDIR.TAG", "");
  edit(module, "../helper/target/output", "");
  edit(module, "../helper/out/.rustc_info.json", "");
  edit(module, "../helper/out/output", "");
  edit(module, "rust/src/.DS_Store", "");
  edit(module, "ios/notes.txt", "");
  assert.deepEqual(checkPackage(module), []);

  // A target directory without the tag of cargo.
  edit(module, "rust/.cargo/config.toml", '[build]\ntarget-dir = "out"\n');
  build(module, "ios");
  build(module, "android");
  edit(module, "rust/out/output", "");
  assert.deepEqual(checkPackage(module), []);
});

test("a crate directory that is also the target directory", (t) => {
  const module = newModule(t);
  edit(module, "rust/.cargo/config.toml", '[build]\ntarget-dir = "."\n');
  // Real output of cargo, before and during the build.
  const compile = (...args: string[]) =>
    execFileSync("cargo", ["build", "--quiet", ...args], { cwd: join(module, "rust"), stdio: "pipe" });
  compile();
  assert.ok(existsSync(join(module, "rust/.rustc_info.json")));
  const release = `require("node:child_process").execFileSync("cargo", ["build", "--quiet", "--release"], { cwd: "rust" });`;
  build(module, "ios", release);
  build(module, "android", release);
  assert.deepEqual(checkPackage(module), []);
  edit(module, lib, "// changed");
  assert.match(stale(module), /build: rust\/src\/lib\.rs\./);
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

test("a failed build keeps the working output and its record", (t) => {
  const module = builtModule(t);
  assert.throws(() => recordBuild(module, "ios", [process.execPath, "-e", "process.exit(1)"]));
  assert.deepEqual(checkPackage(module), []);
});

test("a source that changes during the build", (t) => {
  const module = builtModule(t);
  const change = `write("${lib}", "// newer");`;
  assert.throws(() => build(module, "ios", change), /rust\/src\/lib\.rs changed during the build/);
  assert.match(stale(module), /iOS build: rust\/src\/lib\.rs/);
});

test("a command that does not write each output is not a build", (t) => {
  const module = builtModule(t);
  edit(module, lib, "// newer");

  const nothing = [process.execPath, "-e", ""];
  assert.throws(() => recordBuild(module, "ios", nothing), /did not write ios\/my_module/);
  assert.throws(() => recordBuild(module, "android", nothing), /did not write android\/src\/main/);
  // All but one file.
  for (const path of [iosFiles[3]!, "src/generated/index.ts"]) {
    const keep = buildCommand("ios").at(-1)!.replace("fs.writeFileSync(", `path !== "${path}" && fs.writeFileSync(`);
    assert.throws(
      () => recordBuild(module, "ios", [process.execPath, "-e", keep]),
      (error: Error) => error.message.includes(`did not write ${path}.`),
    );
  }
  assert.equal(checkPackage(module).length, 2);

  // The same content, written again, is a new build.
  build(module, "ios");
  build(module, "ios");
  assert.equal(checkPackage(module).length, 1);
});

test("a build for one processor of the simulator names the setting that is missing", (t) => {
  const module = newModule(t);
  build(module, "android");
  const [program, option, script] = buildCommand("ios") as [string, string, string];
  const oneProcessor = script.replaceAll("ios-arm64_x86_64-simulator", "ios-arm64-simulator");
  assert.throws(
    () => recordBuild(module, "ios", [program, option, oneProcessor]),
    (error: Error) => error.message.endsWith(simulatorHint) && !error.message.includes("delete"),
  );
  assert.deepEqual(checkPackage(module), [
    ...[...iosFiles.slice(3), iosManifests[1]].map((path) => `${path} is missing. Run the script build:ios.`),
    simulatorHint,
  ]);
});

test("the build puts the privacy manifest in each framework", (t) => {
  const module = builtModule(t);
  for (const path of iosManifests) assert.equal(readFileSync(join(module, path), "utf8"), "reasons");

  // An edit needs a new build for iOS only.
  edit(module, privacy, "more reasons");
  assert.deepEqual(checkPackage(module), [
    `Changed since the last iOS build: ${privacy}. Run the script build:ios.`,
  ]);
  build(module, "ios");
  assert.deepEqual(checkPackage(module), []);
  for (const path of iosManifests) assert.equal(readFileSync(join(module, path), "utf8"), "more reasons");

  renameSync(join(module, iosManifests[1]!), join(module, "moved"));
  assert.deepEqual(checkPackage(module), [
    `${iosManifests[1]} is missing. Run the script build:ios.`,
  ]);
});

test("a module from before the privacy manifest says how to add it", (t) => {
  const module = newModule(t);
  renameSync(join(module, privacy), join(module, "moved"));
  build(module, "android");
  // Before the build, because that takes minutes.
  let message = "";
  assert.throws(
    () => build(module, "ios"),
    (error: Error) => {
      message = error.message;
      return message.startsWith(`${privacy} is missing.`);
    },
  );
  assert.ok(!existsSync(join(module, iosBinary)));
  assert.ok(checkPackage(module).includes(message), message);

  const [, command] = /`(cp .*)`/.exec(message)!;
  execFileSync("sh", ["-c", command!], { cwd: module });
  build(module, "ios");
  assert.deepEqual(checkPackage(module), []);
});

test("a build that writes nothing does not blame the setting for the simulator", (t) => {
  assert.throws(
    () => recordBuild(newModule(t), "ios", [process.execPath, "-e", ""]),
    (error: Error) =>
      error.message.startsWith("The build command did not write ") &&
      !error.message.includes(simulatorHint),
  );
});

test("options that skip a part of the build", (t) => {
  const module = newModule(t);
  for (const option of ["--no-cargo", "--no-jniLibs", "--no-xcodebuild", "--no-xcframework"]) {
    assert.throws(
      () => recordBuild(module, "ios", [...buildCommand("ios"), "--", option]),
      (error: Error) => error.message.startsWith(`${option} skips a part of the build`),
    );
  }
  assert.ok(!existsSync(join(module, "src")));
});

test("ferrum record-build and check-package", (t) => {
  const module = newModule(t);
  const ferrum = (...args: string[]) =>
    spawnSync(process.execPath, [cli, ...args], { cwd: module, encoding: "utf8" });

  const check = ferrum("check-package");
  assert.equal(check.status, 1);
  assert.match(check.stderr, /^src\/index\.tsx is missing.*\n[^]*my_module is missing/);

  // `--help` after the platform belongs to the build command.
  const [node, ...rest] = buildCommand("ios", "console.log(process.argv[1]);");
  const record = ferrum("record-build", "ios", node!, ...rest, "--", "--help");
  assert.equal(record.status, 0, record.stderr);
  assert.equal(record.stdout, "--help\n");
  assert.ok(existsSync(join(module, ".ferrum/builds/ios.json")));
  const help = ferrum("record-build", "--help");
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^Usage/);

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
