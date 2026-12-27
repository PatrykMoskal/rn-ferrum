// Calls the Rust code of this module from Node.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { countPrimes, PrimeError } from "../.ferrum/node/{{crate}}.ts";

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
  // Large enough to run much longer than the 100 ms before the abort.
  const limit = 2_000_000;
  let start = process.cpuUsage();
  const startTime = performance.now();
  await countPrimes(limit);
  const fullCpu = cpuMs(start);
  const fullTime = performance.now() - startTime;
  assert.ok(fullTime > 400, `the full run took only ${fullTime} ms. Raise the limit.`);

  const controller = new AbortController();
  start = process.cpuUsage();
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
