// scripts/check-docs.mjs, in a copy of the directories that it reads.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { directory, repo, writeFiles } from "./support.ts";

/** Runs the script on a repository whose README.md has this text, and returns its problems. */
function problems(t: TestContext, text: string): string {
  const root = directory(t);
  const documents = [
    "CHANGELOG.md",
    "CONTRIBUTING.md",
    "SECURITY.md",
    "crates/rn-ferrum/README.md",
    "guide/guide.md",
    "modules/image/README.md",
    "packages/cli/README.md",
    "packages/cli/template/README.md",
  ];
  writeFiles(root, {
    ...Object.fromEntries(documents.map((path) => [path, ""])),
    "README.md": text,
    "examples/guide/rust/src/lib.rs": "fn one() {}\n",
    "examples/guide/app/app.ts": "",
    "examples/guide/test/test.mts": "",
  });
  cpSync(join(repo, "scripts/check-docs.mjs"), join(root, "scripts/check-docs.mjs"));
  const { status, stderr } = spawnSync(process.execPath, [join(root, "scripts/check-docs.mjs")], {
    encoding: "utf8",
  });
  assert.equal(status, stderr === "" ? 0 : 1);
  return stderr;
}

test("a closing fence can be longer than the opening one", (t) => {
  assert.equal(problems(t, "```rust\nfn one() {}\n`````\n\nText\n"), "");
  // The script still reads what comes after such a block.
  assert.match(problems(t, "```rust\nfn one() {}\n````\n\n[link](missing.md)\n"), /missing\.md does not exist/);
});

test("a shorter fence or one of another character does not close a block", (t) => {
  assert.match(problems(t, "````text\n```\n"), /has no end/);
  assert.match(problems(t, "```text\n~~~~\n"), /has no end/);
});

test("a code block without a fence", (t) => {
  assert.match(problems(t, "Text\n\n    fn two() {}\n"), /without a fence.*\n {4}fn two/);
  assert.match(problems(t, "Text\n\n\tfn two() {}\n"), /without a fence/);
  // A list can continue with spaces, and a block with a fence can contain them.
  assert.equal(problems(t, "1. One\n\n   Text\n\n   ```text\n       code\n   ```\n"), "");
});
