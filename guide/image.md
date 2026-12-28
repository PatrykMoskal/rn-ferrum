# Resize images

`rn-ferrum-image` makes JPEG and PNG images smaller, on a background thread.
It has two functions.
[Use rn-ferrum in your repository](use-in-your-repo.md) shows how to install it.

Each example is a complete file from [`examples/guide/app`](../examples/guide/app).

## resizeImageFile

This function reads a file and writes a new file.
Use it for photos, because the image does not go through JavaScript.

```ts
import { type ImageSize, OutputFormat, resizeImageFile } from "rn-ferrum-image";

export async function makeThumbnail(photo: string, thumbnail: string): Promise<ImageSize> {
  return resizeImageFile(photo, thumbnail, {
    maxWidth: 400,
    maxHeight: 400,
    format: OutputFormat.Jpeg,
    quality: 80,
  });
}
```

It returns the `width` and `height` of the new image.

- Each argument is an absolute path or a `file://` URL.
- In a `file://` URL, encode `?` as `%3F`, `#` as `%23` and `%` as `%25`. The function rejects a URL with a raw `?` or `#`.
  Do not put `file://` before a plain path. Pass the path alone, because it needs no encoding.
- `content://` and `ph://` URLs do not work. Copy such an image to a file first.
- The directory of the output must exist.
- The function replaces an output file that exists. The two arguments can name the same file.
- If the output is a symbolic link, a regular file replaces the link. The file that it points to does not change.
- After an error, the old output file is still complete.

In an app with Expo, `expo-file-system` gives you a directory for the output.
Install it with `npx expo install expo-file-system`, and build the native app again.

This example uses the function above from the file `thumbnail.ts`:

```ts
import { File, Paths } from "expo-file-system";
import { makeThumbnail } from "./thumbnail";

export async function thumbnailInCache(photoUri: string): Promise<string> {
  const thumbnail = new File(Paths.cache, `thumbnail-${Date.now()}.jpg`);
  await makeThumbnail(photoUri, thumbnail.uri);
  return thumbnail.uri;
}
```

`bun run check` checks only the types of this example. The tests run the others in Node.

## resizeImage

This function gets the bytes of an image and returns the bytes of a new image.
Use it for data that is already in memory, such as a download.

```ts
import { OutputFormat, resizeImage, type ResizedImage } from "rn-ferrum-image";

export async function downloadSmall(url: string): Promise<ResizedImage> {
  const response = await fetch(url);
  const photo = await response.arrayBuffer();
  return resizeImage(photo, {
    maxWidth: 800,
    maxHeight: 600,
    format: OutputFormat.Png,
    quality: 100, // PNG ignores it, but it must be from 1 to 100.
  });
}
```

It returns `data` (an `ArrayBuffer`), `width` and `height`.
JavaScript waits while the bytes are copied. See [Bytes or file paths](writing-modules.md#bytes-or-file-paths).

## Options

| Option | Values | Effect |
| --- | --- | --- |
| `maxWidth` | 1 to 16384 | the largest width of the new image |
| `maxHeight` | 1 to 16384 | the largest height of the new image |
| `format` | `OutputFormat.Jpeg` or `OutputFormat.Png` | the format of the new image |
| `quality` | 1 to 100 | the JPEG quality. A higher number gives a larger file. PNG ignores it. |

You must set all four options.
Use whole numbers in the ranges above.
The function rejects a number that is out of its range, with two exceptions:

- It removes a fraction, so 80.5 becomes 80.
- A number of 2 to the power of 32 or more wraps. So 4294967297 becomes 1, and the function accepts it.

The input format does not have to be the same as the output format.

The new image:

- keeps the ratio of width and height
- is never larger than the original
- has the correct orientation, because the function applies the EXIF orientation
- keeps an RGB color profile, but no other metadata, such as the date or the location
- has 8 bits for each color
- has a white background if the original is transparent and the output is JPEG.

## Cancellation

Both functions accept an `AbortSignal`:

```ts
import { OutputFormat, resizeImageFile } from "rn-ferrum-image";

export async function makeThumbnails(photos: string[], signal: AbortSignal): Promise<string[]> {
  const thumbnails: string[] = [];
  // One after the other. A file that is ready stays, also after an abort.
  for (const photo of photos) {
    const thumbnail = `${photo}.small.jpg`;
    const options = { maxWidth: 400, maxHeight: 400, format: OutputFormat.Jpeg, quality: 80 };
    await resizeImageFile(photo, thumbnail, options, { signal });
    thumbnails.push(thumbnail);
  }
  return thumbnails;
}
```

The promise rejects with an error whose `name` is `AbortError`.
An abort at the last moment can come too late.
Then `resizeImageFile` still replaces the output file.

## Errors

```ts
import { ImageError, ImageError_Tags } from "rn-ferrum-image";

export function describeImageError(error: unknown): string {
  if (error instanceof Error && ImageError.instanceOf(error)) {
    switch (error.tag) {
      case ImageError_Tags.InvalidOptions:
        return `Wrong options: ${error.inner.reason}`;
      case ImageError_Tags.UnsupportedFormat:
        return "The image is not a JPEG or a PNG.";
      case ImageError_Tags.TooLarge:
        return "The image is too large.";
      case ImageError_Tags.Decode:
        return `The image is damaged: ${error.inner.reason}`;
      case ImageError_Tags.Encode:
        return `The result cannot be written as an image: ${error.inner.reason}`;
      case ImageError_Tags.Io:
        return `A file cannot be read or written: ${error.inner.reason}`;
      case ImageError_Tags.Cancelled:
        return "The resize stopped.";
    }
  }
  return String(error);
}
```

| Tag | Cause | `inner.reason` |
| --- | --- | --- |
| `InvalidOptions` | An option is out of its range. | yes |
| `UnsupportedFormat` | The input is not a JPEG or a PNG. | no |
| `TooLarge` | The image is larger than a [limit](#limits). | no |
| `Decode` | The image is damaged or not complete. | yes |
| `Encode` | The encoder failed. | yes |
| `Io` | The function cannot read the input file or write the output file. | yes |
| `Cancelled` | The caller aborted. Usually you get `AbortError` and not this tag. | no |

[Errors](writing-modules.md#errors) explains `tag` and `inner`.

## Limits

- The input is JPEG or PNG. HEIC and WebP do not work. Photos of an iPhone can be HEIC.
- The decoded pixels can be at most 256 MiB.
  That is about 89 megapixels without transparency, and about 67 megapixels with it.
- Some JPEG files have a lower limit, because the decoder must hold data of the whole image.
  These are progressive files, and other files with more than one scan. Most photos of a camera have one scan.
  The table below shows the limits.
- One side of the original can be at most 65535 pixels.
- The input file can be at most 320 MiB.
- The decoder is strict. It rejects a JPEG that is not complete, and some files that other programs show.

A JPEG can store its colors with full or reduced detail.
4:4:4 is full detail, and 4:2:0 is a usual form for photos.
These limits are calculated from the memory that the decoder needs:

| JPEG file | 4:2:0 | 4:4:4 |
| --- | --- | --- |
| one scan | 89 megapixels | 89 megapixels |
| progressive | 43 megapixels | 28 megapixels |
| not progressive, more than one scan | 29 megapixels | 17 megapixels |

A file with four colors (CMYK) and more than one scan can have a limit of about 14 megapixels.

### Memory

All calls share a memory budget of 512 MiB.
A call that does not fit waits until other calls are complete.
Calls start in the sequence of the requests, so one large image delays the calls after it.
A waiting call keeps its thread, so it can also delay small images.

An image that needs more than the budget runs alone.
A transparent image of 64 megapixels can need almost 1 GB for a short time.
A phone with little memory can stop the app.

The budget does not include `data` of calls that wait, or results that you keep.
So do not start many calls of `resizeImage` at the same time.
Use `resizeImageFile` for many images.

### Files on Android

The app must have permission to read the input and to write the output.
On the Android 16 emulator, an app replaced its own files in Download, Pictures and DCIM without a permission.
Nobody has tested files of other apps.
