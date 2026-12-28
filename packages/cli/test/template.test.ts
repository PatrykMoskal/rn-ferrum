// The template and the module in this repository must not drift apart.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { checkMachine } from "../dist/doctor.js";
import { thisMachine } from "../dist/machine.js";
import { repo } from "./support.ts";

const read = (path: string) => readFileSync(join(repo, path), "utf8");
const template = (path: string) => read(join("packages/cli/template", path));
const image = (path: string) => read(join("modules/image", path));

test("package.json of the template and of modules/image agree", () => {
  const shared = (text: string) => {
    const manifest = JSON.parse(text);
    const { "rn-ferrum": _, ...devDependencies } = manifest.devDependencies;
    const { main, types, files, scripts, dependencies, peerDependencies } = manifest;
    return {
      main,
      types,
      "react-native": manifest["react-native"],
      files,
      scripts,
      dependencies,
      peerDependencies,
      devDependencies,
    };
  };
  assert.deepEqual(shared(template("package.json")), shared(image("package.json")));
});

test("all parts have the same version", () => {
  const npm = (text: string) => JSON.parse(text).version;
  const crate = (text: string) => JSON.parse(cargoValue(text, "version"));
  const { version } = JSON.parse(read("packages/cli/package.json"));
  assert.deepEqual(
    [
      npm(image("package.json")),
      crate(image("rust/Cargo.toml")),
      crate(read("crates/rn-ferrum/Cargo.toml")),
    ],
    [version, version, version],
  );
});

test("React versions agree with the workspace", () => {
  const { devDependencies } = JSON.parse(template("package.json"));
  const { react, "react-native": reactNative } = devDependencies;
  assert.deepEqual({ react, "react-native": reactNative }, JSON.parse(read("package.json")).overrides);
});

test("the other configuration files agree", () => {
  for (const file of ["tsconfig.json", "ubrn.config.yaml"]) {
    assert.equal(template(file), image(file), file);
  }
});

/** The value of a line such as `uniffi = "=0.31"`. */
function cargoValue(manifest: string, key: string): string {
  const value = new RegExp(`^${key} = (.*)$`, "m").exec(manifest)?.[1];
  assert.ok(value, key);
  return value;
}

test("Cargo.toml of the template and of modules/image agree", () => {
  for (const key of ["edition", "crate-type", "uniffi", "thiserror", "codegen-units"]) {
    const value = cargoValue(template("rust/Cargo.toml"), key);
    assert.equal(value, cargoValue(image("rust/Cargo.toml"), key), key);
  }
  // rn-ferrum must catch panics, and UniFFI reads the symbols.
  for (const manifest of [template("rust/Cargo.toml"), image("rust/Cargo.toml")]) {
    assert.doesNotMatch(manifest, /^(panic|strip)\b/m);
  }
});

test("ferrum doctor asks for the Rust version of the template, which rn-ferrum accepts", () => {
  const minor = (manifest: string) =>
    Number(/^"1\.(\d+)"$/.exec(cargoValue(manifest, "rust-version"))![1]);
  const wanted = minor(template("rust/Cargo.toml"));
  assert.ok(wanted >= minor(read("crates/rn-ferrum/Cargo.toml")));

  const names = checkMachine({ ...thisMachine(), run: () => null }).map(({ name }) => name);
  assert.ok(names.includes(`Rust 1.${wanted} or later`), names.join("\n"));
  assert.ok(template("README.md").includes(`Rust 1.${wanted}`));
});

test("the versions in the README are the versions of the template", () => {
  const { devDependencies } = JSON.parse(template("package.json"));
  const readme = template("README.md");
  for (const name of ["react-native", "react", "@ubjs/react-native"]) {
    assert.ok(readme.includes(devDependencies[name]), name);
  }
});

test("the build makes a library for each iOS target that ferrum doctor asks for", () => {
  const config = template("ubrn.config.yaml");
  const names = checkMachine({ ...thisMachine(), platform: "darwin", run: () => null }, ["ios"]).map(
    ({ name }) => name,
  );
  const targets = /^ios:\n {2}targets: \[(.*)\]$/m.exec(config)?.[1]?.split(", ") ?? [];
  assert.deepEqual(
    targets.map((target) => `Rust target ${target}`),
    names.filter((name) => name.startsWith("Rust target")),
  );
  for (const target of targets) assert.ok(template("README.md").includes(`\`${target}\``), target);
});
