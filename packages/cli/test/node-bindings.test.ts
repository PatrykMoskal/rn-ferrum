import assert from "node:assert/strict";
import { cpSync, existsSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { nodeBindings } from "../dist/node-bindings.js";
import { directory, repo, writeFiles } from "./support.ts";

const fixture = fileURLToPath(new URL("fixtures/add", import.meta.url));

/** Copies the fixture crate to `<moduleDir>/rust`. */
function copyFixture(moduleDir: string): void {
  const rust = join(moduleDir, "rust");
  cpSync(fixture, rust, { recursive: true });
  const manifest = join(rust, "Cargo.toml");
  const text = readFileSync(manifest, "utf8");
  writeFileSync(manifest, text.replace(/path = ".*"/, `path = "${join(repo, "crates/rn-ferrum")}"`));
  symlinkSync(join(repo, "node_modules"), join(moduleDir, "node_modules"), "dir");
}

const output = (moduleDir: string) => join(moduleDir, ".ferrum", "node", "ferrum_add.ts");

test("works in a path with a space, and rejects after a panic in Rust", async () => {
  // Node keeps the library open, so the directory stays until all tests end.
  const moduleDir = join(directory({ after }), "my module");
  copyFixture(moduleDir);

  nodeBindings(moduleDir);

  const bindings = await import(pathToFileURL(output(moduleDir)).href);
  assert.equal(bindings.add(2, 3), 5);

  for (const [input, message] of [[0, "panic on the pool"], [1, "panic in the future"]]) {
    await assert.rejects(bindings.panicBelowTwo(input), (error: Error) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, new RegExp(`${message}`));
      return true;
    });
    // The panic did not stop the library.
    assert.equal(await bindings.panicBelowTwo(7), 7);
    assert.equal(bindings.add(2, 3), 5);
  }
});

test("a crate without a cdylib names the missing line", (t) => {
  const moduleDir = directory(t);
  writeFiles(moduleDir, {
    "rust/Cargo.toml":
      '[package]\nname = "no_cdylib"\nversion = "0.1.0"\nedition = "2021"\n\n[workspace]\n',
    "rust/src/lib.rs": "",
  });

  assert.throws(() => nodeBindings(moduleDir), /crate-type = \["lib", "cdylib"\]/);
});

test("uses the cargo config in the Rust directory", (t) => {
  const moduleDir = directory(t);
  copyFixture(moduleDir);
  writeFiles(moduleDir, { "rust/.cargo/config.toml": '[build]\ntarget-dir = "elsewhere"\n' });

  nodeBindings(moduleDir);

  assert.ok(existsSync(output(moduleDir)));
});

test("another system gives the same message as ferrum doctor", (t) => {
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
  t.after(() => Object.defineProperty(process, "platform", platform));
  Object.defineProperty(process, "platform", { ...platform, value: "win32" });

  assert.throws(() => nodeBindings("missing"), /works only on macOS and Linux.*win32/);
});
