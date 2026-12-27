import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { nodeBindings } from "../dist/node-bindings.js";

const fixture = fileURLToPath(new URL("fixtures/add", import.meta.url));
const nodeModules = fileURLToPath(new URL("../../../node_modules", import.meta.url));

test("works in a path with a space", async () => {
  const moduleDir = join(mkdtempSync(join(tmpdir(), "ferrum-")), "my module");
  cpSync(fixture, join(moduleDir, "rust"), { recursive: true });
  symlinkSync(nodeModules, join(moduleDir, "node_modules"), "dir");

  nodeBindings(moduleDir);

  const output = join(moduleDir, ".ferrum", "node", "ferrum_add.ts");
  const bindings = await import(pathToFileURL(output).href);
  assert.equal(bindings.add(2, 3), 5);
});

test("a crate without a cdylib names the missing line", () => {
  const moduleDir = mkdtempSync(join(tmpdir(), "ferrum-"));
  mkdirSync(join(moduleDir, "rust", "src"), { recursive: true });
  writeFileSync(
    join(moduleDir, "rust", "Cargo.toml"),
    '[package]\nname = "no_cdylib"\nversion = "0.1.0"\nedition = "2021"\n\n[workspace]\n',
  );
  writeFileSync(join(moduleDir, "rust", "src", "lib.rs"), "");

  assert.throws(() => nodeBindings(moduleDir), /crate-type = \["lib", "cdylib"\]/);
});

test("uses the cargo config in the Rust directory", () => {
  const moduleDir = mkdtempSync(join(tmpdir(), "ferrum-"));
  cpSync(fixture, join(moduleDir, "rust"), { recursive: true });
  mkdirSync(join(moduleDir, "rust", ".cargo"));
  writeFileSync(
    join(moduleDir, "rust", ".cargo", "config.toml"),
    '[build]\ntarget-dir = "elsewhere"\n',
  );
  symlinkSync(nodeModules, join(moduleDir, "node_modules"), "dir");

  nodeBindings(moduleDir);

  assert.ok(existsSync(join(moduleDir, ".ferrum", "node", "ferrum_add.ts")));
});
