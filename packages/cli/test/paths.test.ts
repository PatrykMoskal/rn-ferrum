// Paths of this computer must not be in the binaries. These tests run cargo.
import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { checkPackage, recordBuild } from "../dist/package.js";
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
  for (const slice of ["ios-arm64", "ios-arm64-simulator"]) {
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
  checkPackage(module).filter((problem) => problem.includes("contains the path"));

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
  build(module);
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

test("check-package finds a path that the code itself contains", (t) => {
  const module = newModule(t, {
    "my-module/rust/src/lib.rs": keep("in_module", 'env!("CARGO_MANIFEST_DIR")'),
  });
  build(module);
  const problems = pathProblems(module);
  assert.equal(problems.length, 1);
  assert.ok(problems[0]!.startsWith(`${binary} contains the path ${join(module, "..")}/`), problems[0]);
  assert.match(problems[0]!, /cargo clean.*build:ios/s);
});
