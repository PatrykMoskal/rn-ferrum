import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { crc32, deflateSync } from "node:zlib";
// index.ts compares the checksums of the bindings and the library.
import "../.ferrum/node/index.ts";
import * as image from "../.ferrum/node/ferrum_image.ts";

const { ImageError, ImageError_Tags, OutputFormat } = image;

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

/**
 * An RGB image, returned in an ArrayBuffer of its own: a gradient with 8 bits,
 * or 16 bits and the Paeth filter, which is slow to decode.
 */
function png(width: number, height: number, bits: 8 | 16 = 8): ArrayBuffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([bits, 2], 8); // bit depth, color type RGB

  const pixel = (bits / 8) * 3;
  const stride = 1 + width * pixel; // each row starts with its filter type
  const rows = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    rows[y * stride] = bits === 16 ? 4 : 0;
    for (let x = 0; x < width; x++) {
      rows.set([x & 255, y & 255, (x + y) & 255], y * stride + 1 + x * pixel);
    }
  }

  const file = Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows, { level: 1 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return new Uint8Array(file).buffer;
}

const options = { maxWidth: 80, maxHeight: 80, format: OutputFormat.Png, quality: 80 };

const invalidOptions = (e: unknown) => ImageError.InvalidOptions.instanceOf(e);

test("resizes PNG bytes", async () => {
  const result = await image.resizeImage(png(400, 300), options);

  assert.equal(result.width, 80);
  assert.equal(result.height, 60);
  assert.ok(result.data instanceof ArrayBuffer);
});

test("resizes a file", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "ferrum-image-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const input = join(directory, "in.png");
  const output = join(directory, "out.jpg");
  writeFileSync(input, new Uint8Array(png(400, 300)));

  const size = await image.resizeImageFile(input, output, {
    ...options,
    format: OutputFormat.Jpeg,
  });

  assert.equal(size.width, 80);
  assert.equal(size.height, 60);
  assert.equal(readFileSync(output).subarray(0, 2).toString("hex"), "ffd8");
});

test("a URL with another scheme rejects with an Io error", async () => {
  await assert.rejects(
    image.resizeImageFile("content://media/external/images/1", "out.jpg", options),
    (e: unknown) => {
      assert.ok(ImageError.Io.instanceOf(e));
      assert.equal(
        e.inner.reason,
        "content:// is not supported, only paths and file:// URLs work",
      );
      return true;
    },
  );
});

test("negative width rejects", async () => {
  await assert.rejects(image.resizeImage(png(4, 4), { ...options, maxWidth: -1 }), invalidOptions);
});

test("quality above the u8 range rejects", async () => {
  await assert.rejects(image.resizeImage(png(4, 4), { ...options, quality: 257 }), invalidOptions);
});

test("damaged input rejects", async () => {
  const damaged = new Uint8Array([1, 2, 3, 4]).buffer;

  await assert.rejects(image.resizeImage(damaged, options), (e: unknown) => {
    assert.ok(ImageError.instanceOf(e));
    assert.equal(e.tag, ImageError_Tags.UnsupportedFormat);
    return true;
  });
});

test("abort rejects", async () => {
  const controller = new AbortController();
  const result = image.resizeImage(png(400, 300), options, { signal: controller.signal });
  controller.abort();

  await assert.rejects(result, { name: "AbortError" });
});

/** The CPU time of this process, which includes the Rust threads. */
function cpuMs(since?: NodeJS.CpuUsage): number {
  const { user, system } = process.cpuUsage(since);
  return (user + system) / 1000;
}

test("abort stops the running work", async () => {
  // The resize to a slightly smaller size and the encoding are more than half
  // of the work. An abort during the decoding must prevent both.
  const slow = { ...options, maxWidth: 1999, maxHeight: 16384 };
  let input: ArrayBuffer;
  let fullCpu = 0;
  let fullTime = 0;
  let height = 500;
  // Measure, because the time depends on the machine and on the build profile.
  do {
    height *= 2;
    input = png(2000, height, 16);
    const start = process.cpuUsage();
    const startTime = performance.now();
    await image.resizeImage(input, slow);
    fullCpu = cpuMs(start);
    fullTime = performance.now() - startTime;
  } while (fullCpu < 500 && height < 16000);

  const controller = new AbortController();
  const result = image.resizeImage(input, slow, { signal: controller.signal });
  const rejected = assert.rejects(result, { name: "AbortError" });
  let start = process.cpuUsage();
  const deadline = performance.now() + 10_000;
  // The decoding is more than 20 % of the work, so it runs at this moment.
  while (cpuMs(start) < fullCpu * 0.03) {
    assert.ok(performance.now() < deadline, "the work did not start");
    await sleep(1);
  }
  start = process.cpuUsage();
  controller.abort();
  await rejected;

  // The rest of the decoding is about 20 % of a full run. Work that ignores
  // the abort would use about 97 %.
  await sleep(fullTime * 1.5);
  const cpuAfterAbort = cpuMs(start);
  assert.ok(
    cpuAfterAbort < fullCpu * 0.7,
    `${cpuAfterAbort} ms of CPU after the abort, ${fullCpu} ms for a full run`,
  );
});

test("JS thread stays free", async () => {
  const input = png(4000, 3000);
  const result = image.resizeImage(input, options);

  // Timed from here: the call above copies the input on the JS thread.
  const start = performance.now();
  let last = start;
  let largestGap = 0;
  const tick = () => {
    const now = performance.now();
    largestGap = Math.max(largestGap, now - last);
    last = now;
  };
  const timer = setInterval(tick, 1);
  try {
    await result;
  } finally {
    clearInterval(timer);
    tick();
  }

  // A fast resize would prove nothing.
  assert.ok(last - start > 100, `the resize took only ${last - start} ms`);
  assert.ok(largestGap < 50, `the JS thread stopped for ${largestGap} ms`);
});
