// Runs the examples of guide/first-module.md and guide/writing-modules.md, and
// checks what the text says about them.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import * as native from "my-native";
import {
  edits,
  findErrors,
  messageFor,
  searchAgain,
  sortedWords,
  visitedWords,
  volumeOrDefault,
} from "../app/writing.ts";

const { countWords, SearchError, SearchOptions, WordList } = native;

const directory = mkdtempSync(join(tmpdir(), "ferrum-guide-"));
after(() => rmSync(directory, { recursive: true, force: true }));
const log = join(directory, "app.log");
writeFileSync(log, "start\nERROR one\nwork\nerror two\n");

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => assert.fail("the call did not reject"),
    (error: unknown) => error,
  );
}

test("counts words", () => {
  assert.equal(countWords("one two  three"), 3);
});

test("a record has default values", async () => {
  assert.deepEqual(await findErrors(log), ["2: ERROR one", "4: error two"]);
  const options = SearchOptions.create({ text: "error", ignoreCase: true, maxResults: 1 });
  assert.equal((await native.searchFile(log, options)).length, 1);
});

test("a new search stops the old one", async () => {
  const large = join(directory, "large.log");
  writeFileSync(large, "error\n".repeat(1_000_000));
  const old = searchAgain(large, "error");
  const [match] = (await searchAgain(log, "one"))!;
  assert.deepEqual(match, { lineNumber: 2, line: "ERROR one" });
  assert.equal(await old, undefined);
});

test("errors have a tag and data", async () => {
  const empty = await rejection(native.searchFile(log, SearchOptions.create({ text: "" })));
  assert.equal(messageFor(empty), "Type a text to search for.");
  assert.equal((empty as Error).message, "SearchError.EmptyText");

  const missing = await rejection(native.searchFile("/missing", SearchOptions.create({ text: "a" })));
  assert.equal(messageFor(missing), "Cannot read /missing: No such file or directory (os error 2)");
  assert.ok(SearchError.Io.instanceOf(missing));
  assert.equal(messageFor(new Error("other")), "Error: other");
});

test("enums with data", () => {
  assert.deepEqual(edits(), ["one two", "   one", ""]);
});

test("an option is a value or undefined", () => {
  assert.equal(native.firstWord("one two"), "one");
  assert.equal(native.firstWord(""), undefined);
});

test("f64 lets Rust see a wrong number", () => {
  assert.equal(volumeOrDefault(100), 100);
  for (const wrong of [-1, 1.5, 101, NaN, 2 ** 32 + 1]) assert.equal(volumeOrDefault(wrong), 50);
});

// Only for Node. In an app, C++ code converts an argument.
test("numbers as arguments stop at the limit and lose their fraction", () => {
  assert.equal(native.received(-1), 0);
  assert.equal(native.received(2 ** 32 + 1), 2 ** 32 - 1);
  assert.equal(native.received(1.9), 1);
});

test("numbers in a record wrap and lose their fraction", () => {
  const received = (small: number, number: number) => native.receivedInRecord({ small, number });
  assert.deepEqual(received(257, 2 ** 32 + 1), { small: 1, number: 1 });
  assert.deepEqual(received(1.9, -1), { small: 1, number: 2 ** 32 - 1 });
});

test("bytes are an ArrayBuffer and u64 is a bigint", async () => {
  assert.equal(await native.sumBytes(new Uint8Array([1, 2, 255]).buffer), 258n);
});

test("objects keep data between calls", async () => {
  assert.deepEqual(sortedWords(["b", "a"]), ["a", "b"]);

  const list = new WordList();
  list.add("one");
  list.add("two");
  assert.deepEqual(await visitedWords(list), ["one", "two"]);

  // A listener can use the list, because `visit` does not hold the lock.
  await list.visit({ onWord: (word) => list.add(`${word}!`) });
  assert.deepEqual(list.words(), ["one", "two", "one!", "two!"]);
  list.uniffiDestroy();
  assert.throws(() => list.words());
});

test("an error in a listener rejects the call", async () => {
  const list = new WordList();
  list.add("one");
  const onWord = () => {
    throw new Error("from the listener");
  };
  await assert.rejects(list.visit({ onWord }), /from the listener/);
  // The library still works.
  assert.deepEqual(list.words(), ["one"]);
});
