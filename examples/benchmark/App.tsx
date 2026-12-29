// Measures the same functions in Rust (bench-rust) and in C++ (bench-nitro).
// README.md tells you how to run it.
import { useEffect, useState } from "react";
import { ScrollView, Text } from "react-native";
import * as rust from "bench-rust";
import { nitro } from "bench-nitro";

type Lib = typeof nitro;
const libs: Record<"rust" | "nitro", Lib> = { rust: rust as unknown as Lib, nitro };
const names = ["rust", "nitro"] as const;

const median = (v: number[]) => v.slice().sort((a, b) => a - b)[v.length >> 1];
const quantile = (v: number[], q: number) => v.slice().sort((a, b) => a - b)[Math.floor((v.length - 1) * q)];
const gc = () => (globalThis as any).gc?.();
const pause = () => new Promise<void>((r) => setTimeout(r, 5));
function check(ok: boolean, what: string) { if (!ok) throw new Error("wrong result: " + what); }

const lines: string[] = [];
function report(name: string, unit: string, samples: Record<string, number[]>) {
  const f = (v: number[]) => `${median(v).toFixed(3)} [${quantile(v, 0.1).toFixed(3)}..${quantile(v, 0.9).toFixed(3)}]`;
  const line = `BENCH | ${name} | ${unit} | rust ${f(samples.rust)} | nitro ${f(samples.nitro)}`;
  lines.push(line);
  console.log(line);
}

/** Time of one call in microseconds. The loop repeats the call for about 15 ms per sample. */
async function sync(name: string, call: (l: Lib) => void, rounds = 21) {
  const n: Record<string, number> = {};
  for (const lib of names) {
    let count = 1;
    for (;;) {
      const start = performance.now();
      for (let i = 0; i < count; i++) call(libs[lib]);
      const ms = performance.now() - start;
      if (ms > 8) { n[lib] = Math.max(1, Math.round((count * 15) / ms)); break; }
      count *= 2;
    }
  }
  const samples: Record<string, number[]> = { rust: [], nitro: [] };
  for (let r = 0; r < rounds; r++) {
    for (const lib of r % 2 ? names : [...names].reverse()) {
      gc();
      await pause();
      const l = libs[lib], count = n[lib];
      const start = performance.now();
      for (let i = 0; i < count; i++) call(l);
      samples[lib].push(((performance.now() - start) * 1000) / count);
    }
  }
  report(name, "us per call", samples);
}

/** Time in ms until the result, and the part of it that blocks the JS thread at the start. */
async function async_(name: string, call: (l: Lib) => Promise<unknown>, rounds = 15, repeat = 1) {
  const total: Record<string, number[]> = { rust: [], nitro: [] };
  const blocked: Record<string, number[]> = { rust: [], nitro: [] };
  for (let r = -2; r < rounds; r++) {
    for (const lib of r % 2 ? names : [...names].reverse()) {
      gc();
      await pause();
      const l = libs[lib];
      let held = 0;
      const start = performance.now();
      for (let i = 0; i < repeat; i++) {
        const t = performance.now();
        const p = call(l);
        held += performance.now() - t;
        await p;
      }
      const end = performance.now();
      if (r < 0) continue;
      total[lib].push(((end - start) * 1000) / repeat);
      blocked[lib].push((held * 1000) / repeat);
    }
  }
  report(name, "us until result", total);
  report(name + " (JS thread held by the call)", "us", blocked);
}

async function verify(image: ArrayBuffer) {
  const bytes = new Uint8Array(image);
  const touched = bytes.length + bytes[0] + bytes[bytes.length - 1];
  for (const lib of names) {
    const l = libs[lib];
    check(l.add(1, 2) === 3 && (await l.addAsync(1, 2)) === 3, lib + " add");
    check(l.echoString("zażółć 🦀") === "zażółć 🦀", lib + " string");
    check(JSON.stringify(l.echoItems(items(3))) === JSON.stringify(items(3)), lib + " items");
    check(l.touchBytes(image) === touched && (await l.touchBytesAsync(image)) === touched, lib + " bytes");
    const made = new Uint8Array(l.makeBytes(10));
    check(made.length === 10 && made.every((v) => v === 7), lib + " make");
    check((await l.countPrimes(1_000_000)) === 78498, lib + " primes");
  }
  const a = new Uint8Array(await libs.rust.downscale(image, 4000, 3000, 5));
  const b = new Uint8Array(await libs.nitro.downscale(image, 4000, 3000, 5));
  check(a.length === 800 * 600 * 4 && a.length === b.length && a.every((v, i) => v === b[i]), "downscale");
  console.log("BENCH results of both libraries are equal");
}

const items = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: i, name: `item ${i}`, x: i / 3, y: -i, active: i % 2 === 0 }));

async function run() {
  const image = new ArrayBuffer(4000 * 3000 * 4);
  const words = new Uint32Array(image);
  for (let i = 0; i < words.length; i++) words[i] = Math.imul(i + 1, 2654435761);
  const small = new ArrayBuffer(1024), mb = new ArrayBuffer(1 << 20);
  const list = items(100), text = "a string of 26 characters.", long = "x".repeat(10_000);
  await verify(image);
  await sync("empty JS loop", () => {});
  await sync("add(a, b)", (l) => { l.add(1, 2); });
  await sync("echo string, 26 chars", (l) => { l.echoString(text); });
  await sync("echo string, 10000 chars", (l) => { l.echoString(long); });
  await sync("echo 100 objects", (l) => { l.echoItems(list); });
  await sync("pass 1 KB", (l) => { l.touchBytes(small); });
  await sync("pass 1 MB", (l) => { l.touchBytes(mb); });
  await sync("pass 48 MB", (l) => { l.touchBytes(image); });
  await sync("return 1 MB", (l) => { l.makeBytes(1 << 20); });
  await async_("async add", (l) => l.addAsync(1, 2), 21, 100);
  await async_("async pass 48 MB", (l) => l.touchBytesAsync(image));
  await async_("downscale 4000x3000 to 800x600", (l) => l.downscale(image, 4000, 3000, 5));
  await async_("count primes to 5M", (l) => l.countPrimes(5_000_000), 7);
  await async_("count primes to 2M, 8 at once", (l) => Promise.all(Array.from({ length: 8 }, () => l.countPrimes(2_000_000))), 9);
  console.log("BENCH_DONE");
}

export default function App() {
  const [text, setText] = useState("running");
  useEffect(() => {
    setTimeout(() => run().then(() => setText(lines.join("\n")), (e) => { console.log("BENCH_FAIL " + e); setText(String(e)); }), 1500);
  }, []);
  return <ScrollView style={{ paddingTop: 72 }}><Text>{text}</Text></ScrollView>;
}
