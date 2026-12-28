// Runs the examples of guide/image.md. The bindings come from the tests of
// modules/image, so those must run first.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { OutputFormat, resizeImage } from "rn-ferrum-image";
import { downloadSmall } from "../app/download.ts";
import { describeImageError } from "../app/image-errors.ts";
import { makeThumbnail } from "../app/thumbnail.ts";
import { makeThumbnails } from "../app/thumbnails.ts";

/** A PNG with 4 x 2 pixels. */
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAIUlEQVR4nAXBMQEAAAzCsApDCUo4K2oClwAGh4dQU1evPlmWCDki8juXAAAAAElFTkSuQmCC",
  "base64",
);

// The space becomes %20 in a file:// URL.
const directory = mkdtempSync(join(tmpdir(), "ferrum guide "));
after(() => rmSync(directory, { recursive: true, force: true }));
const photo = join(directory, "photo.png");
writeFileSync(photo, png);

test("makes a file from a file, with a path or a file:// URL", async () => {
  const output = join(directory, "thumbnail.jpg");
  // The image is smaller than the box, so its size stays.
  assert.deepEqual(await makeThumbnail(pathToFileURL(photo).href, output), { width: 4, height: 2 });
  assert.equal(readFileSync(output).subarray(0, 2).toString("hex"), "ffd8");
});

test("resizes bytes from the network", async () => {
  const server = createServer((_, response) => response.end(png)).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const { width, height, data } = await downloadSmall(`http://127.0.0.1:${port}`);
    assert.deepEqual([width, height], [4, 2]);
    assert.equal(Buffer.from(data).subarray(1, 4).toString(), "PNG");
  } finally {
    server.close();
  }
});

test("describes the errors that a caller can cause", async () => {
  const message = (call: Promise<unknown>) =>
    call.then(
      () => "no error",
      (error: unknown) => describeImageError(error),
    );
  const options = { maxWidth: 10, maxHeight: 10, format: OutputFormat.Jpeg, quality: 80 };
  const resize = (data: Uint8Array, changes = {}) =>
    message(resizeImage(new Uint8Array(data).buffer, { ...options, ...changes }));
  const output = join(directory, "output.jpg");

  assert.equal(
    await resize(png, { maxWidth: 0 }),
    "Wrong options: max_width and max_height must be from 1 to 16384",
  );
  assert.equal(await resize(png, { quality: 0 }), "Wrong options: quality must be from 1 to 100");
  assert.equal(await resize(new Uint8Array(8)), "The image is not a JPEG or a PNG.");
  assert.match(await resize(png.subarray(0, 50)), /^The image is damaged: ./);
  assert.equal(
    await message(makeThumbnail(directory, output)),
    "A file cannot be read or written: the input is a directory",
  );
  assert.equal(
    await message(makeThumbnail("ph://1", output)),
    "A file cannot be read or written: ph:// is not supported, only paths and file:// URLs work",
  );
  assert.ok(!existsSync(output));
});

test("stops a list of files", async () => {
  const controller = new AbortController();
  assert.deepEqual(await makeThumbnails([photo], controller.signal), [`${photo}.small.jpg`]);

  const second = join(directory, "second.png");
  writeFileSync(second, png);
  controller.abort();
  await assert.rejects(makeThumbnails([second], controller.signal), { name: "AbortError" });
  assert.ok(!existsSync(`${second}.small.jpg`));
});
