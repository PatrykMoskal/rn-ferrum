// Paths of this computer must not be in the binaries. These tests run cargo.
import assert from "node:assert/strict";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  symlinkSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { readCrate } from "../dist/cargo.js";
import { checkPackage, recordBuild } from "../dist/package.js";
import { replacements } from "../dist/paths.js";
import { directory, writeFiles } from "./support.ts";

/** Compiles the module for this computer and puts the library in the place of the iOS binary. */
const compile = `
  const { execFileSync, spawnSync } = require("node:child_process");
  const fs = require("node:fs");
  const { dirname } = require("node:path");
  const write = (path, data) => {
    fs.mkdirSync(dirname(path), { recursive: true });
    fs.writeFileSync(path, data);
  };
  const cargo = spawnSync("cargo", ["build", "--quiet", "--release"], { cwd: "rust" });
  write("cargo.log", cargo.stderr);
  const isMac = process.platform === "darwin";
  const built = "rust/target/release/libmy_module." + (isMac ? "dylib" : "so");
  // As ubrn does. The linker sets the path of the file as the name.
  if (isMac) execFileSync("install_name_tool", ["-id", "my_module", built], { stdio: "ignore" });
  const library = fs.readFileSync(built);
  for (const slice of ["ios-arm64", "ios-arm64_x86_64-simulator"]) {
    const framework = "ios/my_module.xcframework/" + slice + "/my_module.framework/";
    write(framework + "my_module", library);
    write(framework + "Info.plist", "");
  }
  write("ios/my_module.xcframework/Info.plist", "");
  write("MyModule.podspec", "");
  write("src/index.tsx", "");
  write("src/generated/my_module.ts", "");`;

const binary = "ios/my_module.xcframework/ios-arm64/my_module.framework/my_module";

/** The code of a function that keeps the text of an expression in the library. */
const keep = (name: string, text: string) =>
  `#[no_mangle] pub extern "C" fn ${name}() -> *const u8 { ${text}.as_ptr() }\n`;

function newModule(t: TestContext, files: Record<string, string> = {}): string {
  const root = realpathSync(directory(t));
  const manifest = (name: string) =>
    `[package]\nname = "${name}"\nversion = "0.1.0"\nedition = "2021"\n`;
  writeFiles(root, {
    ".git/HEAD": "",
    "my-module/package.json": '{ "name": "my-module", "version": "0.1.0" }',
    "my-module/ubrn.config.yaml": "",
    "my-module/PrivacyInfo.xcprivacy": "",
    "my-module/rust/Cargo.toml":
      `${manifest("my_module")}[lib]\ncrate-type = ["lib", "cdylib"]\n[workspace]\n` +
      '[dependencies]\nhelper = { path = "../../helper" }\n',
    "my-module/rust/src/lib.rs": keep("in_module", "helper::FILE"),
    "helper/Cargo.toml": manifest("helper"),
    "helper/src/lib.rs": "pub const FILE: &str = file!();\n",
    ...files,
  });
  return join(root, "my-module");
}

/** Sets environment variables for one test. */
function setEnv(t: TestContext, values: Record<string, string>): void {
  const old = { ...process.env };
  Object.assign(process.env, values);
  t.after(() => {
    for (const name of Object.keys(values)) delete process.env[name];
    Object.assign(process.env, old);
  });
}

const build = (module: string, script = compile) =>
  recordBuild(module, "ios", [process.execPath, "-e", script]);

const pathProblems = (module: string) =>
  checkPackage(module).filter((problem) => problem.includes("contains a path"));

const readBinary = (module: string) => readFileSync(join(module, binary), "latin1");

/** Collects the warnings, so that they are not in the output of the tests. */
function warnings(t: TestContext): () => string[] {
  const { mock } = t.mock.method(console, "warn", () => {});
  return () => mock.calls.map((call) => String(call.arguments[0]));
}

test("a build has no paths of this computer", (t) => {
  const module = newModule(t);
  build(module);
  // Also no warning, such as from a tool of rustc that does not start.
  assert.equal(readFileSync(join(module, "cargo.log"), "utf8"), "");
  const text = readFileSync(join(module, binary), "latin1");
  assert.ok(!text.includes(join(module, "..")));
  assert.ok(text.includes("./helper/src/lib.rs"));
  assert.deepEqual(pathProblems(module), []);
});

test("the rustflags of the module and a compiler wrapper stay", (t) => {
  // Without quotes in the flags, to keep the test readable.
  const flags = "[build]\nrustflags = ['--cfg', 'from_config']\n";
  const module = newModule(t, {
    "my-module/rust/.cargo/config.toml": flags,
    "my-module/rust/src/lib.rs":
      keep("in_module", "helper::FILE") + `#[cfg(from_config)]\n${keep("flag", '"flag-from-config"')}`,
    // The space is there to test the quotes.
    "my wrapper": '#!/bin/sh\necho called >> "$0.log"\nexec "$@"\n',
  });
  const wrapper = join(module, "../my wrapper");
  chmodSync(wrapper, 0o755);
  setEnv(t, { RUSTC_WRAPPER: wrapper });
  const warned = warnings(t);
  build(module);
  // `rustflags` is not a flag for C.
  assert.deepEqual(warned(), []);
  const text = readFileSync(join(module, binary), "latin1");
  assert.ok(text.includes("flag-from-config"));
  assert.ok(text.includes("./helper/src/lib.rs"));
  assert.ok(existsSync(`${wrapper}.log`));
});

test("the C compiler of a build script gets the paths too, after the flags of the user", (t) => {
  const module = newModule(t);
  setEnv(t, { CFLAGS_aarch64_linux_android: "-DMINE" });
  build(
    module,
    `${compile}
    const { CFLAGS, CXXFLAGS, CFLAGS_aarch64_linux_android } = process.env;
    write("flags.json", JSON.stringify([CFLAGS, CXXFLAGS, CFLAGS_aarch64_linux_android]));`,
  );
  const flags: string[] = JSON.parse(readFileSync(join(module, "flags.json"), "utf8"));
  for (const flag of flags) {
    assert.ok(flag.includes(`-ffile-prefix-map=${join(module, "..")}=.`), flag);
  }
  assert.match(flags[2]!, /^-DMINE /);
});

test("a relative compiler wrapper and a wrapper for the workspace", (t) => {
  // Not /bin/sh: macOS would again remove the variable that the wrapper of ferrum
  // sets. The log is not in rust/, because that would change the sources.
  const log = `#!${process.execPath}
    const { basename, join } = require("node:path");
    const [, script, program, ...args] = process.argv;
    require("node:fs").writeFileSync(join(__dirname, "../..", basename(script) + ".log"), "");
    const { status } = require("node:child_process").spawnSync(program, args, { stdio: "inherit" });
    process.exit(status);`;
  const module = newModule(t, {
    "my-module/rust/tools/w": log,
    "my-module/rust/tools/workspace": log,
  });
  chmodSync(join(module, "rust/tools/w"), 0o755);
  chmodSync(join(module, "rust/tools/workspace"), 0o755);
  // cargo runs in rust/, and starts a relative path from there.
  setEnv(t, { CARGO_BUILD_RUSTC_WRAPPER: "tools/w", RUSTC_WORKSPACE_WRAPPER: "tools/workspace" });
  build(module);
  // The log has a warning about the job server, as node does not pass its files on.
  assert.doesNotMatch(readFileSync(join(module, "cargo.log"), "utf8"), /objcopy/);
  assert.ok(existsSync(join(module, "w.log")));
  assert.ok(existsSync(join(module, "workspace.log")));
  assert.ok(readBinary(module).includes("./helper/src/lib.rs"));
});

/** Writes the flags that a build script gets to flags/<name> in the module. */
const printFlags = `fn main() {
  std::fs::create_dir_all("../flags").unwrap();
  for (name, value) in std::env::vars() {
    if name.contains("FLAGS") { std::fs::write(std::path::Path::new("../flags").join(name), value).unwrap(); }
  }
}`;
const variables = [
  "CFLAGS",
  "CXXFLAGS",
  "TARGET_CFLAGS",
  "HOST_CXXFLAGS",
  "CFLAGS_aarch64_linux_android",
  "CXXFLAGS_aarch64-linux-android",
];
/** Other ways to write `[env] CFLAGS = "-DMINE"` in TOML. */
const spellings = [
  '[env]\n"CFLAGS" = "-DMINE"\n',
  "[env]\n  'CFLAGS'='-DMINE'\n",
  '[env]\n"\\u0043FLAGS" = "-DMINE"\n',
  '[env]\n"\\U00000043FLAGS" = "-DMINE"\n',
  'env.CFLAGS = "-DMINE"\n',
  'env . "CFLAGS" = "-DMINE"\n',
  'env = { CFLAGS = "-DMINE" }\n',
  '[env.CFLAGS]\nvalue = "-DMINE"\n',
  '[env]\nCFLAGS.value = "-DMINE"\n',
];
/** Ways to include more.toml, which sets the flags. */
const includes = [
  'include = ["more.toml"]\n',
  'include = [\n  { path = "more.toml" },\n]\n',
  '"include" = ["more.toml"]\n',
  '"incl\\u0075de" = ["more.toml"]\n',
  '[[include]]\npath = "more.toml"\n',
  '[[ "include" ]]\npath = "more.toml"\n',
];
const inRust = "my-module/rust/.cargo/config.toml";
const configs: [name: string, variable: string, files: Record<string, string>][] = [
  ...variables.map((variable): [string, string, Record<string, string>] => [
    `${variable} in a cargo config`,
    variable,
    { [inRust]: `[env]\n${variable} = "-DMINE"\n` },
  ]),
  ...spellings.map((text): [string, string, Record<string, string>] => [
    JSON.stringify(text),
    "CFLAGS",
    { [inRust]: text },
  ]),
  ...includes.map((text): [string, string, Record<string, string>] => [
    JSON.stringify(text),
    "CFLAGS",
    { [inRust]: text, "my-module/rust/.cargo/more.toml": '[env]\nCFLAGS = "-DMINE"\n' },
  ]),
  ["force", "CFLAGS", { [inRust]: '[env]\nCFLAGS = { value = "-DMINE", force = true }\n' }],
  ["a config above the project", "CFLAGS", { ".cargo/config.toml": '[env]\nCFLAGS = "-DMINE"\n' }],
  ["CARGO_HOME", "CFLAGS", { "cargo-home/config.toml": '[env]\nCFLAGS = "-DMINE"\n' }],
];
for (const [name, variable, files] of configs) {
  test(`the C flags of the user stay: ${name}`, (t) => {
    const module = newModule(t, { "my-module/rust/build.rs": printFlags, ...files });
    setEnv(t, { CARGO_HOME: join(module, "../cargo-home") });
    const warned = warnings(t);
    build(module);
    assert.equal(readFileSync(join(module, "flags", variable), "utf8"), "-DMINE");
    assert.equal(warned().length, 1);
    assert.match(warned()[0]!, /config.*C code/s);
    // The Rust paths do not depend on this.
    assert.ok(readBinary(module).includes("./helper/src/lib.rs"));
  });
}

/** Builds the module, and checks that a build script gets only the flag of the user. */
function assertFlagsStay(t: TestContext, module: string): void {
  const warned = warnings(t);
  build(module);
  assert.equal(readFileSync(join(module, "flags/CFLAGS"), "utf8"), "-DMINE");
  assert.equal(warned().length, 1);
}
const setsFlags = '[env]\nCFLAGS = "-DMINE"\n';

test("the C flags of the user stay: a relative CARGO_HOME", (t) => {
  // cargo runs in rust/, and starts the path from there. The tests run elsewhere.
  const module = newModule(t, {
    "my-module/rust/build.rs": printFlags,
    "cargo-home/config.toml": setsFlags,
  });
  setEnv(t, { CARGO_HOME: "../../cargo-home" });
  assertFlagsStay(t, module);
});

test("the C flags of the user stay: an empty CARGO_HOME", (t) => {
  // cargo then uses .cargo in the home directory. HOME moves it for the test,
  // and RUSTUP_HOME keeps the toolchains.
  const rustup = process.env.RUSTUP_HOME || join(homedir(), ".rustup");
  const module = newModule(t, {
    "my-module/rust/build.rs": printFlags,
    "home/.cargo/config.toml": setsFlags,
  });
  setEnv(t, { CARGO_HOME: "", HOME: join(module, "../home"), RUSTUP_HOME: rustup });
  assertFlagsStay(t, module);
});

/** Makes rust/ a symlink to crates/rust in a new directory, and returns that directory. */
function moveRust(t: TestContext, module: string): string {
  const far = realpathSync(directory(t));
  cpSync(join(module, "../helper"), join(far, "helper"), { recursive: true });
  mkdirSync(join(far, "crates"));
  renameSync(join(module, "rust"), join(far, "crates/rust"));
  symlinkSync(join(far, "crates/rust"), join(module, "rust"), "dir");
  writeFiles(far, { "crates/rust/build.rs": printFlags.replaceAll("../flags", join(module, "flags")) });
  return far;
}

test("the C flags of the user stay: rust/ is a symlink", (t) => {
  // cargo sees the real path of its directory, so it reads the config above that.
  const module = newModule(t);
  writeFiles(moveRust(t, module), { ".cargo/config.toml": setsFlags });
  assertFlagsStay(t, module);
});

test("the option --config for cargo in ubrn.config.yaml", (t) => {
  const module = newModule(t, {
    "my-module/ubrn.config.yaml": "ios:\n  cargoExtras: [--config, more.toml]\n",
  });
  const warned = warnings(t);
  build(module, `${compile}\nwrite("flags", String(process.env.CFLAGS));`);
  assert.equal(readFileSync(join(module, "flags"), "utf8"), "undefined");
  assert.equal(warned().length, 1);
});

test("relative homes of cargo and rustup are replaced as the absolute paths that rustc writes", (t) => {
  const module = newModule(t);
  const crate = readCrate(join(module, "rust"));
  setEnv(t, { CARGO_HOME: "../../homes/cargo", RUSTUP_HOME: "../../homes/rustup" });
  const paths = new Map(replacements(module, crate));
  assert.equal(paths.get(join(module, "../homes/cargo")), "~/.cargo");
  assert.equal(paths.get(join(module, "../homes/rustup")), "~/.rustup");
  assert.deepEqual([...paths.keys()].filter((path) => !path.startsWith("/")), []);
});

test("the C flags of the user stay: a relative CARGO_HOME, and rust/ is a symlink", (t) => {
  // cargo starts the path at the real directory of rust/.
  const module = newModule(t);
  const far = moveRust(t, module);
  writeFiles(far, { "cargo-home/config.toml": setsFlags });
  setEnv(t, { CARGO_HOME: "../../cargo-home" });
  assertFlagsStay(t, module);
});

test("a directory with a space or an equals sign", (t) => {
  for (const name of ["my project", "a=b"]) {
    const root = join(realpathSync(directory(t)), name);
    cpSync(join(newModule(t), ".."), root, { recursive: true });
    const module = join(root, "my-module");
    const warned = warnings(t);
    build(module, `${compile}\nwrite("flags", process.env.CFLAGS);`);
    const text = readBinary(module);
    assert.ok(!text.includes(root), name);
    assert.ok(text.includes("./helper/src/lib.rs"), name);
    assert.ok(!readFileSync(join(module, "flags"), "utf8").includes(root), name);
    assert.equal(warned().length, 1);
    assert.ok(warned()[0]!.includes(root), warned()[0]);
    t.mock.restoreAll();
  }
});

test("the directories of cargo and a crate outside the project and the home directory", (t) => {
  const root = realpathSync(directory(t));
  const module = newModule(t, {
    "my-module/rust/build.rs":
      'fn main() { let dir = std::env::var("OUT_DIR").unwrap();' +
      'std::fs::write(dir + "/made.rs", "pub const MADE: &str = file!();").unwrap(); }',
    "my-module/rust/src/lib.rs":
      'include!(concat!(env!("OUT_DIR"), "/made.rs"));\n' +
      keep("in_module", "helper::FILE") +
      keep("made", "MADE"),
  });
  cpSync(join(module, "../helper"), join(root, "far/helper"), { recursive: true });
  const manifest = join(module, "rust/Cargo.toml");
  writeFiles(module, {
    "rust/Cargo.toml": readFileSync(manifest, "utf8").replace("../../helper", join(root, "far/helper")),
  });
  setEnv(t, {
    CARGO_TARGET_DIR: join(root, "far/target"),
    CARGO_BUILD_BUILD_DIR: join(root, "far/build"),
  });
  build(module, compile.replaceAll("rust/target", join(root, "far/target")));
  const text = readBinary(module);
  assert.ok(!text.includes(root));
  assert.ok(text.includes("helper/src/lib.rs"));
  assert.ok(text.includes("made.rs"));
  assert.deepEqual(pathProblems(module), []);
});

test("a path in the code: the build names it, and check-package knows it on another computer", (t) => {
  const module = newModule(t, {
    "my-module/rust/src/lib.rs": keep("in_module", 'env!("CARGO_MANIFEST_DIR")'),
  });
  const root = join(module, "..");
  const warned = warnings(t);
  build(module);
  assert.equal(warned().length, 1);
  assert.ok(warned()[0]!.includes(`${binary} contains the path ${root}/`), warned()[0]);
  assert.match(warned()[0]!, /cargo clean.*build:ios/s);

  const copy = realpathSync(directory(t));
  cpSync(root, copy, { recursive: true });
  const other = join(copy, "my-module");
  const problems = pathProblems(other);
  assert.equal(problems.length, 1);
  assert.ok(problems[0]!.startsWith(`${binary} contains a path of the computer that built it`), problems[0]);
  assert.ok(!readFileSync(join(other, ".ferrum/builds/ios.json"), "utf8").includes(root));
});

test("a record of an older version of ferrum does not count", (t) => {
  const module = newModule(t);
  build(module);
  const path = join(module, ".ferrum/builds/ios.json");
  const { hashes } = JSON.parse(readFileSync(path, "utf8"));
  writeFiles(module, { ".ferrum/builds/ios.json": JSON.stringify(hashes) });
  assert.ok(checkPackage(module).some((problem) => problem.includes("no record of the last iOS build")));
});
