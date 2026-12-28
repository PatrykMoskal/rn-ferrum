# rn-ferrum-image

Makes JPEG and PNG images smaller in React Native.
Rust does the work on a background thread, so JavaScript is not blocked.

## Install

```sh
npm install --save-exact <path to rn-ferrum-image-1.0.0-rc.1.tgz> @ubjs/react-native@0.31.0-8
```

The app must list `@ubjs/react-native` in its own `package.json`, with this exact version.
Then build the native app again.
Without Expo, run `pod install` in `ios` first.
You do not need Rust.

| Requirement | Version |
| --- | --- |
| React Native | 0.88.2, new architecture |
| Expo, if you use it | SDK 58, in a development build. Expo Go does not work. |
| iOS | 15.1 or later |
| Android | 7 (API 24) or later, `arm64-v8a` or `x86_64` |

## Use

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

| Function | Input | Result |
| --- | --- | --- |
| `resizeImageFile(input, output, options, { signal }?)` | two paths or `file://` URLs | `{ width, height }` |
| `resizeImage(data, options, { signal }?)` | an `ArrayBuffer` | `{ data, width, height }` |

- `maxWidth` and `maxHeight` are from 1 to 16384. The image keeps its ratio and never becomes larger.
- `format` is `OutputFormat.Jpeg` or `OutputFormat.Png`.
- `quality` is from 1 to 100. PNG ignores it.

Both functions apply the EXIF orientation, keep an RGB color profile, and remove other metadata.

## Errors

The promise rejects with an `ImageError`.
Use `ImageError.instanceOf(error)` and then `error.tag`.
The tags are `InvalidOptions`, `UnsupportedFormat`, `TooLarge`, `Decode`, `Encode`, `Io` and `Cancelled`.
`InvalidOptions`, `Decode`, `Encode` and `Io` have a text in `error.inner.reason`.
After an abort, the `name` of the error is `AbortError`.

The [guides](https://github.com/PatrykMoskal/rn-ferrum/tree/master/guide) have more examples, and explain the memory limits and the messages.

## Limits

- HEIC and WebP do not work.
- `content://` and `ph://` URLs do not work.
- The decoded pixels can be at most 256 MiB: about 89 megapixels, or about 67 megapixels with transparency.
  A progressive JPEG, or another JPEG with more than one scan, has a lower limit. It can be less than 20 megapixels.
- A very large transparent image can need almost 1 GB of memory for a short time.
- An abort at the last moment can come too late.
- The tests ran on an iOS simulator and an Android emulator, not on a real phone.

## License

This package has the MIT license. See `LICENSE`.
`THIRD_PARTY_NOTICES.md` contains the licenses of the Rust crates in the native libraries.
