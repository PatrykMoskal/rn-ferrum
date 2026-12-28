import { ImageError, OutputFormat, resizeImage, type ResizedImage } from "rn-ferrum-image";
import { FIXTURE_BASE64 } from "./fixture";

export type CheckResult = { name: string; ok: boolean; detail: string };

/** The longest time in ms that the JS thread can stop while Rust works. */
const MAX_JS_GAP = 50;
const MAX_SAMPLES = 3;

const options = { maxWidth: 800, maxHeight: 800, format: OutputFormat.Jpeg, quality: 80 };

let fixture: ArrayBuffer | undefined;

/** A JPEG gradient of 4000x3000 pixels, 341 KB. A photo has more detail. */
export function fixtureBytes(): ArrayBuffer {
  fixture ??= Uint8Array.from(atob(FIXTURE_BASE64), (char) => char.charCodeAt(0)).buffer;
  return fixture;
}

export function resizeFixture(): Promise<ResizedImage> {
  return resizeImage(fixtureBytes(), options);
}

/** Returns what `promise` rejects with. Throws if it resolves. */
async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("the call did not reject");
}

function expect(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function resize(): Promise<string> {
  const { width, height, data } = await resizeFixture();
  const size = `${width}x${height}`;
  const [first, second] = new Uint8Array(data);

  expect(size === "800x600", `expected 800x600, got ${size}`);
  expect(first === 0xff && second === 0xd8, "the result is not a JPEG");
  return `${size}, ${data.byteLength} bytes`;
}

async function typedError(): Promise<string> {
  const error = await rejection(resizeImage(fixtureBytes(), { ...options, maxWidth: -1 }));

  expect(ImageError.InvalidOptions.instanceOf(error), `got ${error}`);
  return `ImageError.InvalidOptions: ${error.inner.reason}`;
}

async function abort(): Promise<string> {
  const controller = new AbortController();
  const call = resizeImage(fixtureBytes(), options, { signal: controller.signal });
  controller.abort();
  const error = await rejection(call);

  expect(error instanceof Error && error.name === "AbortError", `got ${error}`);
  return error.name;
}

async function sampleJsGap(): Promise<{ ok: boolean; detail: string }> {
  const input = fixtureBytes();
  // Almost full size, because a fast phone makes the 800x600 image in one frame.
  const slow = { ...options, maxWidth: 3999, maxHeight: 3999, quality: 100 };
  const called = performance.now();
  const call = resizeImage(input, slow);

  // Timed from here: the call above copies the input on the JS thread.
  const start = performance.now();
  let last = start;
  let gap = 0;
  let ticks = 0;
  const tick = () => {
    const now = performance.now();
    gap = Math.max(gap, now - last);
    last = now;
  };
  const timer = setInterval(() => {
    ticks++;
    tick();
  }, 1);
  try {
    await call;
  } finally {
    clearInterval(timer);
    tick();
  }

  const detail =
    `largest gap ${gap.toFixed(1)} ms, ${ticks} ticks in ${(last - start).toFixed(1)} ms, ` +
    `call ${(start - called).toFixed(1)} ms`;
  // A resize shorter than the limit would pass even on a stopped JS thread.
  if (last - start <= MAX_JS_GAP) {
    return { ok: false, detail: `the resize was too short to measure: ${detail}` };
  }
  return { ok: gap < MAX_JS_GAP, detail };
}

/**
 * Passes on the first good sample. A busy device can pause the JS thread once,
 * but a resize that blocks the thread does so in every sample.
 */
async function freeJsThread(): Promise<string> {
  const details: string[] = [];
  while (details.length < MAX_SAMPLES) {
    const { ok, detail } = await sampleJsGap();
    details.push(detail);
    if (ok) return describe(details);
  }
  throw new Error(describe(details));
}

function describe(details: string[]): string {
  return `${details.length} of ${MAX_SAMPLES} samples used: ${details.join("; ")}`;
}

const checks: [name: string, check: () => Promise<string>][] = [
  ["resize", resize],
  ["typed error", typedError],
  ["abort", abort],
  ["free JS thread", freeJsThread],
];

/**
 * Runs each check on this device. Logs FERRUM_CHECK with the details for each
 * check that passes and FERRUM_FAIL for each that fails. If all pass, logs
 * FERRUM_OK at the end.
 */
export async function runChecks(): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  // One at a time, so that no check disturbs the timing of another.
  for (const [name, check] of checks) {
    try {
      results.push({ name, ok: true, detail: await check() });
    } catch (error) {
      results.push({ name, ok: false, detail: error instanceof Error ? error.message : String(error) });
    }
  }

  for (const { name, ok, detail } of results) {
    console.log(`${ok ? "FERRUM_CHECK" : "FERRUM_FAIL"} ${name}: ${detail}`);
  }
  if (results.every(({ ok }) => ok)) console.log("FERRUM_OK");
  return results;
}
