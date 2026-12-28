// Calls the Rust code of this module from Node.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
// index.ts prepares the library. Without it, a call from Rust to JavaScript fails.
import "../.ferrum/node/index.ts";
import { countPrimes, countWords, PrimeError } from "../.ferrum/node/my_native.ts";
import { tomlKeys } from "../.ferrum/node/my_native.ts";

test("counts primes", async () => {
  assert.equal(await countPrimes(100), 25);
});

test("a limit above the maximum rejects", async () => {
  await assert.rejects(countPrimes(50_000_001), (e: unknown) =>
    PrimeError.LimitTooLarge.instanceOf(e),
  );
});

/** The CPU time of this process, which includes the Rust threads. */
function cpuMs(since?: NodeJS.CpuUsage): number {
  const { user, system } = process.cpuUsage(since);
  return (user + system) / 1000;
}

test("abort stops the running work", async () => {
  // The full run must take much longer than the 100 ms before the abort. The
  // time depends on the machine and on the build profile, so measure it.
  const maxLimit = 50_000_000;
  let limit = 500_000;
  let fullCpu = 0;
  let fullTime = 0;
  do {
    limit = Math.min(limit * 2, maxLimit);
    const start = process.cpuUsage();
    const startTime = performance.now();
    await countPrimes(limit);
    fullCpu = cpuMs(start);
    fullTime = performance.now() - startTime;
  } while (fullTime <= 400 && limit < maxLimit);
  assert.ok(
    fullTime > 400,
    `countPrimes(${limit}) takes only ${Math.round(fullTime)} ms on this machine. ` +
      "This test needs more than 400 ms: raise MAX_LIMIT in rust/src/lib.rs and maxLimit here.",
  );

  const controller = new AbortController();
  let start = process.cpuUsage();
  const result = countPrimes(limit, { signal: controller.signal });
  const rejected = assert.rejects(result, { name: "AbortError" });
  await sleep(100);
  // Without this, the abort could reach work that did not start.
  assert.ok(cpuMs(start) > 10, "the work did not run before the abort");
  start = process.cpuUsage();
  controller.abort();
  await rejected;

  // Work that continues after the abort would use this time on the CPU.
  await sleep(fullTime);
  const cpuAfterAbort = cpuMs(start);
  assert.ok(
    cpuAfterAbort < fullCpu / 4,
    `${cpuAfterAbort} ms of CPU after the abort, ${fullCpu} ms for a full run`,
  );
});

test("counts words", () => {
  assert.equal(countWords("one two  three"), 3);
});

test("reads the names in a TOML text", async () => {
  assert.deepEqual(await tomlKeys("a = 1\n[b]\nc = 2\n"), ["a", "b"]);
});
