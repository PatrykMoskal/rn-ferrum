# Changelog

The crate `rn-ferrum`, the npm package `rn-ferrum` and the npm package `rn-ferrum-image` always have the same version.
[Version numbers](guide/how-it-works.md#version-numbers) says what a version number promises.

## 1.0.0-rc.1

This is the first release candidate.
Test it in your app before you use it in production.

The packages are not on npm or crates.io yet.
To use them in another repository, build `modules/image` for iOS and for Android, and then run `scripts/pack.sh <new directory>`.
It writes the npm packages and the Rust crate to that directory.
If you need only your own modules, use the option `--no-image`. Then you do not need the builds.

The code generator that rn-ferrum uses, `uniffi-bindgen-react-native`, is itself a pre-release.
This version works only with `uniffi-bindgen-react-native` and `@ubjs/*` 0.31.0-8, and with UniFFI 0.31.

### What is included

The Rust crate `rn-ferrum`:

- `run` does slow work on a background thread, so the JavaScript thread stays free.
- An `AbortSignal` in JavaScript sets a token. Your Rust code reads the token and stops.
- A panic in Rust rejects the promise. The app does not stop.
- `Bytes` passes large data between JavaScript and Rust. It copies all bytes at once, and `Vec<u8>` one byte at a time.

The command line tool `ferrum`:

- `create` writes a new module with a Rust crate, tests and build scripts.
- `doctor` checks the tools on your computer and tells you how to install what is missing.
- `node-bindings` lets you test a module in Node, without a phone.
- `record-build` runs a build and records what it used. It also keeps the paths of your computer out of the native library.
- `check-package` stops `npm pack` when a build is missing or old, or when a file contains a path of your computer.

For iOS, a module needs the file `PrivacyInfo.xcprivacy` beside its `package.json`. `create` writes it.
A module from an older version does not have it. Then `record-build` and `check-package` print how to add it.

For iOS, a module needs three Rust targets: `aarch64-apple-ios`, `aarch64-apple-ios-sim` and `x86_64-apple-ios`.
They are in `ubrn.config.yaml`, under `ios.targets`.
A release build of an app for the simulator needs both simulator targets.

The module `rn-ferrum-image`:

- `resizeImage` and `resizeImageFile` make JPEG and PNG images smaller.
- They apply the EXIF orientation and keep the color profile.
- All calls share one memory budget.
- A `file://` URL with a raw `?` or `#` rejects. Encode the URL, or pass a plain path.
- The iOS framework contains a privacy manifest.

### Known limits

Platforms:

- The tests ran only on an iOS simulator and on an Android emulator, both arm64. No test ran on a real phone.
- Expo Go does not work. Use a development build.
- The web is not supported.
- 32-bit Android is not supported. The ABIs are `arm64-v8a` and `x86_64`.
- You can build for iOS only on macOS. The tools are written for macOS and Linux, but nobody has tried a build on Linux.
- `ferrum check-package` needs a build for iOS and a build for Android.
  So `npm pack` and `npm publish` stop for an author who has only Linux, and for a module that is only for Android.
  `npm pack --ignore-scripts` leaves the check out.
- Nobody has uploaded an app with these modules to the App Store.
  `rn-ferrum-image` and new modules have a privacy manifest for iOS, but Apple did not check its reasons.
- The framework `UniffiRuntimeJsi` of `@ubjs/react-native` 0.31.0-8 uses `fstat` and has no privacy manifest.
  Apple can refuse an app for this reason. rn-ferrum cannot change that package.
- iOS crash reports do not show the names of private Rust functions, because the build removes them.

Numbers:

- The generated code does not check numbers from JavaScript.
  A number that does not fit its Rust type becomes a different number.
  In a record, an option, a list or a field of an enum, a `u32` wraps at 2 to the power of 32.
  So 4294967297 becomes 1.
  The code removes fractions, so 1.9 becomes 1.

Images:

- HEIC and WebP do not work. Only JPEG and PNG do.
- The input is bytes, a path or a `file://` URL. `content://` and `ph://` do not work.
- `maxWidth` and `maxHeight` can be at most 16384.
- The decoded pixels of an image can be at most 256 MiB.
  Some JPEG files with more than one scan have a lower limit, which can be less than 20 megapixels.
  A larger image rejects with `ImageError.TooLarge`.
- A very large image with transparency can need about 1 GB of memory for a short time.
  Such an image runs alone, but a phone with little memory can stop the app.
- A call that waits for memory keeps its thread.
  So it can delay other work of the module, also work that needs little memory.
- An abort at the last moment can come too late. Then `resizeImageFile` still replaces the output file.

License:

- The project has the MIT license.
- `THIRD_PARTY_NOTICES.md` of `rn-ferrum-image` contains the licenses of the Rust crates in its native libraries.
- A new module from `ferrum create` says `UNLICENSED`. You choose its license.
