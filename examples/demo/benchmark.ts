import { decode, encode } from "jpeg-js";
import { OutputFormat, resizeImage } from "rn-ferrum-image";
import { fixtureBytes } from "./checks";

export type BenchmarkResult = { label: string; medianMs: number; longestStallMs: number };

const WIDTH = 800;
const HEIGHT = 600;
const QUALITY = 80;
const RUST_RUNS = 10;

type Pixels = { width: number; height: number; data: Uint8Array };

/** What a reader must know about the figures. */
export const BENCHMARK_NOTE =
  "React Native runs timers at most one time per frame, about every 17 ms at 60 Hz. " +
  "So the longest stall is never much shorter than a frame, also without work. " +
  "Compare it with the row that only waits. " +
  "The two resize methods use different filters. JavaScript runs one time, without a warm-up.";

/**
 * Resizes a gradient of 4000x3000 pixels with Rust and with JavaScript. The
 * JavaScript blocks the app until it ends.
 *
 * The row that only waits has the same number of runs and about the same time
 * as the one of Rust. Its stall is the floor of the measurement.
 */
export async function runBenchmark(): Promise<BenchmarkResult[]> {
  const input = fixtureBytes();
  const options = {
    maxWidth: WIDTH,
    maxHeight: HEIGHT,
    format: OutputFormat.Jpeg,
    quality: QUALITY,
  };

  await resizeImage(input, options); // The warm-up is not measured.
  const rust: Sample[] = [];
  while (rust.length < RUST_RUNS) rust.push(await measure(() => resizeImage(input, options)));
  const rustResult = summary(`Rust (rn-ferrum-image), ${RUST_RUNS} runs`, rust);

  const idle: Sample[] = [];
  while (idle.length < RUST_RUNS) idle.push(await measure(() => wait(rustResult.medianMs)));
  const js = await measure(async () => resizeWithJs(input));

  const results = [
    rustResult,
    summary(`No work, only a wait, ${RUST_RUNS} runs`, idle),
    summary("JavaScript (jpeg-js), 1 run", [js]),
  ];
  for (const { label, medianMs, longestStallMs } of results) {
    console.log(
      `FERRUM_BENCHMARK ${label}: median ${medianMs.toFixed(1)} ms, ` +
        `longest stall ${longestStallMs.toFixed(1)} ms`,
    );
  }
  return results;
}

type Sample = { ms: number; stallMs: number };

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Measures the time of `work`, and the longest time in which no timer ran. That
 * is about one frame if JavaScript is free, see `BENCHMARK_NOTE`.
 */
async function measure(work: () => Promise<unknown>): Promise<Sample> {
  // Work that waits from before, such as a render, must not count.
  await wait(100);

  const start = performance.now();
  let last = start;
  let stallMs = 0;
  const tick = () => {
    const now = performance.now();
    stallMs = Math.max(stallMs, now - last);
    last = now;
  };
  const timer = setInterval(tick, 1);
  try {
    await work();
  } finally {
    clearInterval(timer);
    tick();
  }
  return { ms: last - start, stallMs };
}

function summary(label: string, samples: Sample[]): BenchmarkResult {
  const times = samples.map(({ ms }) => ms).sort((a, b) => a - b);
  const middle = times.length / 2;
  return {
    label,
    medianMs: (times[Math.ceil(middle) - 1]! + times[Math.floor(middle)]!) / 2,
    longestStallMs: Math.max(...samples.map(({ stallMs }) => stallMs)),
  };
}

export function resizeWithJs(jpeg: ArrayBuffer): Uint8Array {
  const source = decode(jpeg, { useTArray: true });
  const output = boxResize(source, WIDTH, HEIGHT);

  // The encoder of jpeg-js returns a Buffer, which React Native does not have.
  const scope = globalThis as { Buffer?: unknown };
  if (scope.Buffer) return encode(output, QUALITY).data;
  scope.Buffer = { from: (bytes: number[]) => Uint8Array.from(bytes) };
  try {
    return encode(output, QUALITY).data;
  } finally {
    // Other code must not find a Buffer that has only one function.
    delete scope.Buffer;
  }
}

/** Each output pixel is the average of the source pixels that it covers. RGBA only. */
export function boxResize(source: Pixels, width: number, height: number): Pixels {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const top = Math.floor((y * source.height) / height);
    const bottom = Math.max(top + 1, Math.floor(((y + 1) * source.height) / height));
    for (let x = 0; x < width; x++) {
      const left = Math.floor((x * source.width) / width);
      const right = Math.max(left + 1, Math.floor(((x + 1) * source.width) / width));
      let red = 0;
      let green = 0;
      let blue = 0;
      let alpha = 0;
      for (let row = top; row < bottom; row++) {
        const end = (row * source.width + right) * 4;
        for (let index = (row * source.width + left) * 4; index < end; index += 4) {
          red += source.data[index]!;
          green += source.data[index + 1]!;
          blue += source.data[index + 2]!;
          alpha += source.data[index + 3]!;
        }
      }
      const count = (bottom - top) * (right - left);
      const target = (y * width + x) * 4;
      data[target] = Math.round(red / count);
      data[target + 1] = Math.round(green / count);
      data[target + 2] = Math.round(blue / count);
      data[target + 3] = Math.round(alpha / count);
    }
  }
  return { width, height, data };
}
