# rn-ferrum

With rn-ferrum you write a React Native module in Rust and call it from TypeScript.
You write no Swift, no Kotlin and no C++.
The tools make the TypeScript API from the Rust code.

Your module is not a Turbo Module, an Expo Module or a Nitro Module.
It works in an app with Expo or without Expo, and beside modules of each kind.
See [Not tied to a module framework](guide/rn-ferrum-or-nitro.md#not-tied-to-a-module-framework).

rn-ferrum does not have a fixed purpose.
You decide what the Rust code does: search, parsing, compression, cryptography, or something else.
The image module in this repository is one worked example.

This is a release candidate, 1.0.0-rc.1.
The packages are not on npm or crates.io yet.
[Use rn-ferrum in your repository](guide/use-in-your-repo.md) tells you how to install them from files.
[Terms](guide/how-it-works.md#terms) explains the words of Rust and React Native that the documents use.

## Example

This is a part of [`search.rs`](examples/guide/rust/src/search.rs).
The types and the function `search` are in the same file.

```rust
/// Finds the lines of a text file that contain a text.
#[uniffi::export]
pub async fn search_file(path: String, options: SearchOptions) -> Result<Vec<Match>, SearchError> {
    rn_ferrum::run(move |cancel| search(&path, &options, &|| cancel.is_cancelled())).await
}
```

You call it from TypeScript. In this example, your module has the name `my-native`:

```ts
import { searchFile, SearchOptions } from "my-native";

export async function findErrors(path: string): Promise<string[]> {
  const options = SearchOptions.create({ text: "error", ignoreCase: true });
  const matches = await searchFile(path, options);
  return matches.map(({ lineNumber, line }) => `${lineNumber}: ${line}`);
}
```

`rn_ferrum::run` does the search on a background thread, so the JavaScript thread stays free.
A Rust error rejects the promise with a typed error.
[Write modules](guide/writing-modules.md) explains the full example.

## When to use it

Use rn-ferrum when:

- you have slow work, and JavaScript blocks the app while it does that work
- you want to use a Rust library (a crate) in an app. See [Use a crate that exists](guide/writing-modules.md#use-a-crate-that-exists).
- you want the same code on iOS and on Android, with tests that need no phone.

Do not use rn-ferrum when:

- you need a user interface component. rn-ferrum has only functions, objects and callbacks.
- you mainly need APIs of iOS or Android, such as the camera. Swift and Kotlin are better for that.
- a maintained native module already does the work.
- your app must run in Expo Go, on the web, on 32-bit Android or on the old architecture of React Native.
- you cannot accept a pre-release. The code generator below rn-ferrum is one too.

[rn-ferrum or Nitro Modules](guide/rn-ferrum-or-nitro.md) compares the two, with a benchmark, and tells you when Nitro is the better choice.

## Benchmark

The task: make a JPEG of 800 × 600 from a test image, a color gradient of 4000 × 3000 pixels in a JPEG of 341 KB.
The longest stall is the longest time, in all runs, in which no JavaScript timer ran.

| Method | iOS: time | iOS: longest stall | Android: time | Android: longest stall |
| --- | --- | --- | --- | --- |
| Rust (`rn-ferrum-image`), median of 10 runs | 44 ms | 18 ms | 38 ms | 17 ms |
| No work, only a wait, median of 10 runs | 50 ms | 18 ms | 49 ms | 19 ms |
| JavaScript (jpeg-js), 1 run | 5774 ms | 5774 ms | 4008 ms | 4008 ms |

Read these notes before you use the figures:

- The app was a release build. It ran on a simulator and an emulator, which use the processor of the Mac, an M4 Pro. These are not figures of a phone.
- We measured three times on each platform. The table shows the first measurement. The medians of Rust were 43.6, 30.3 and 43.6 ms on iOS, and 38.0, 40.0 and 39.5 ms on Android. JavaScript took 5738 to 5935 ms on iOS, and 3959 to 4008 ms on Android.
- A real photo has more detail and can take longer. On the same Mac, in Rust and not in an app, the gradient took 25 ms, and the same gradient with noise (2.6 MB) took 44 ms. These are medians of 10 runs.
- Timers run at most one time per frame, about every 17 ms at 60 Hz. So compare the longest stall with the row that only waits.
- The JavaScript library is jpeg-js, in Hermes, the JavaScript engine of React Native. It ran one time, without a warm-up.
- The two methods use different filters, so the images are not equal.
- Native modules for images exist too, and this table does not compare them.
- For the cost of calls and data, see the [benchmark with Nitro Modules](guide/rn-ferrum-or-nitro.md#benchmark).

To measure on your own computer, use the app in `examples/expo`.
The builds need the tools that `bunx ferrum doctor` checks in `modules/image`.

1. Run `bun install` in the root of the repository.
2. In `modules/image`, run `bun run build:ios` for iOS, `bun run build:android` for Android, or first one and then the other.
3. In `examples/expo`, run `bun run ios` or `bun run android`. This builds the app, starts it, and starts Metro.
4. Press **Run benchmark** in the app.

These steps make a debug build. The table shows a release build, so do not compare the figures.

## Architecture

```mermaid
flowchart TB
  subgraph build["On your computer"]
    rust["Rust code of your module"] --> generator["uniffi-bindgen-react-native"]
    generator --> api["TypeScript API"]
    generator --> library["Native libraries for iOS and Android"]
  end
  subgraph app["In the app"]
    js["Your TypeScript code"] --> api2["TypeScript API"]
    api2 --> player["@ubjs/react-native (JSI)"]
    player --> module["Native library of your module"]
    module --> pool["Background threads of rn_ferrum::run"]
  end
  api -.-> api2
  library -.-> module
```

[How it works](guide/how-it-works.md) explains the parts.

| Directory | Content |
| --- | --- |
| `crates/rn-ferrum` | the Rust crate: `run`, `CancelToken` and `Bytes` |
| `packages/cli` | the command line tool `ferrum` |
| `modules/image` | `rn-ferrum-image`, which resizes JPEG and PNG images |
| `examples/expo` | an app that uses the image module |
| `examples/guide` | the code of the guides, with tests in Node |
| `examples/benchmark` | the code of the benchmark with Nitro Modules |

## Quick start

These steps test this repository on your computer.
They need Node 22.13 or later, Bun, and Rust 1.88 or later from rustup.
`bun run check` also needs about 4 GB of free disk space.
Builds for phones need several GB more.

1. Run `bun install` in the root of the repository. This also builds the tool `ferrum`.
2. Run `bun run check`. The first run also builds the code generator.
3. Run `bunx ferrum doctor` in `modules/image`. It checks the tools that a build for phones needs.

Then continue with a guide:

| Guide | Use it to |
| --- | --- |
| [Use rn-ferrum in your repository](guide/use-in-your-repo.md) | install the packages from files, in an Expo app or an app without Expo |
| [Your first module](guide/first-module.md) | make a module and call it from an app |
| [Write modules](guide/writing-modules.md) | learn async work, errors, types, callbacks and the rules |
| [Resize images](guide/image.md) | use `rn-ferrum-image` |
| [How it works](guide/how-it-works.md) | learn the parts, the threads and the versions |
| [rn-ferrum or Nitro Modules](guide/rn-ferrum-or-nitro.md) | choose between the two |
| [Troubleshooting](guide/troubleshooting.md) | find the cause of a message |

## Status and limits

- The tests ran on one iOS simulator and one Android emulator, both arm64, in debug and release builds.
- Nobody has tested a real phone, a Mac with an Intel processor, or a build on Linux.
- The versions are fixed. See [Versions](guide/how-it-works.md#versions).
- The generated code does not check numbers from JavaScript. See [Numbers](guide/writing-modules.md#numbers).
- An abort is best effort. See [Cancellation](guide/writing-modules.md#cancellation).

[CHANGELOG.md](CHANGELOG.md) has the full list of known limits.
[CONTRIBUTING.md](CONTRIBUTING.md) explains the work in this repository, and [SECURITY.md](SECURITY.md) how to report a security problem.

## License

rn-ferrum has the [MIT license](LICENSE).
The Expo example has files of the Expo template, with [its own license file](examples/expo/LICENSE).
The image module also contains code of other projects.
[THIRD_PARTY_NOTICES.md](modules/image/THIRD_PARTY_NOTICES.md) contains the licenses of the Rust crates in its native libraries.
