# {{name}}

A React Native module written in Rust.
The Rust code is in `rust/src/lib.rs`.
The TypeScript API comes from the Rust code.

## What you need

| Tool | Version |
| --- | --- |
| Node | 22.13 or later |
| Rust | Rust 1.88 or later, installed with rustup 1.28 or later |
| Rust targets for Android | `aarch64-linux-android` and `x86_64-linux-android` |
| Rust targets for iOS | `aarch64-apple-ios`, `aarch64-apple-ios-sim` and `x86_64-apple-ios` |
| cargo-ndk | for Android |
| Android SDK | for Android, with `ANDROID_HOME` set to its directory |
| Android NDK | 28 or later |
| Xcode and CocoaPods | for iOS, only on a Mac |

You can build on macOS. The tools are also written for Linux, but nobody has tried a build there.
The command `ferrum doctor` checks these tools and tells you how to install what is missing.

An app that uses the module needs these versions or later.
Older versions are not tested.

| Package or system | Version |
| --- | --- |
| `react-native` | 0.88.2 |
| `react` | 19.3.0 |
| `expo`, if the app uses it | SDK 58 |
| `@ubjs/react-native` | 0.31.0-8, and no other version |
| iOS | 15.1 |
| Android | 7 (API 24) |

The module contains native code, so it does not work in Expo Go.
Use a development build.

## Before you publish

1. In `package.json`, change `OWNER` to your GitHub account, in `repository`, `homepage` and `author`.
2. In `package.json`, set `description` and `license`.
3. Build the module for iOS and for Android.
4. Run `npm pack`.

`npm pack` and `npm publish` run `ferrum check-package` first.
It stops them when a build is missing, when a file changed after the last build, or when the native code contains a path of your computer.
These changes count:

- Rust code in `rust/`, and in crates that `rust/Cargo.toml` uses by `path` or `[patch]`.
- `Cargo.toml`, `Cargo.lock` and `ubrn.config.yaml`.
- Cargo config files and Rust toolchain files, from `rust/` up to the root of the Git repository.
  Without Git, up to the directory of the module, or up to the Cargo workspace of `rust/` if that is higher.
- The name and the version in `package.json`.
- The files that a build writes to `src/generated`, and the native code.
- `PrivacyInfo.xcprivacy`, for iOS only.

The check does not see these changes.
Run both builds again after one of them:

- A new version of Rust, Xcode or the Android NDK.
- A new version of the code generator, `uniffi-bindgen-react-native`.
- An environment variable, such as `RUSTFLAGS`.
- A Cargo config file or a toolchain setting above that directory, such as `~/.cargo/config.toml`.
- A file that a Cargo config file includes.
- If `rust/` is a symbolic link: Cargo config files, toolchain files and the `Cargo.toml` of a workspace above its real directory.
- A file outside the crates that a build script or `include_bytes!` reads.
- A crate that you edited in a `cargo vendor` directory outside `rust/`.

Each file in a crate counts, also its `README.md`, because Rust code can include any file.
The files that `npm pack` and the build write do not count.

The build scripts run `ferrum record-build`, which records what the build used.
It does not accept the options `--no-cargo`, `--no-jniLibs` and `--no-xcodebuild`, because they skip a part of the build.
Without a network, a build can succeed and still not be recorded.
Then `ferrum record-build` prints a warning, and you must build again before you publish.

### Paths of your computer

The Rust compiler writes the paths of source files into the native code.
These paths can contain your user name.
`ferrum record-build` replaces your home directory with `~` and the root of the project with `.`.
It also replaces the target directory of Cargo, and the directories of crates that you use by `path`.
It keeps your `rustflags` and a compiler wrapper from the environment variable `RUSTC_WRAPPER`.
It does not use a `rustc-wrapper` from a Cargo config file.
A build without `ferrum record-build` keeps the paths, and Cargo uses its results again.
At the end, `ferrum record-build` looks for such paths in the native code, prints the first one, and records the file.
`ferrum check-package` then stops `npm pack`, also on another computer.
Run `cargo clean` in `rust/` and build again.

### Your own compiler flags

Put flags for Android in `target.<target>.rustflags` in a Cargo config file, such as `rust/.cargo/config.toml`.
Do not use the environment variable `RUSTFLAGS`, because Cargo then ignores the flags that an Android build needs.
For the same reason, `build.rustflags` has no effect on Android.

For C code, `ferrum record-build` adds its flags to `CFLAGS` and `CXXFLAGS`, after the flags in your environment.
It adds nothing if a Cargo config file contains the word `CFLAGS`, `CXXFLAGS` or `include`, also in a comment, or an escape such as `\u0043`. So your flags stay.
It also leaves out a path with a space, a quote, a backslash or an equals sign.
Then it prints a warning, and paths of your computer can stay in the C code.
To replace them, add `-ffile-prefix-map=<directory of the module>=.` to your own flags.

### Privacy manifest for iOS

Apple asks for a reason when code uses some functions of the system, for example a function that reads the size or the date of a file.
The Rust standard library uses `fstat`, so each module needs the file `PrivacyInfo.xcprivacy` in its iOS framework.
`ferrum record-build` copies the file beside `package.json` to the framework.
`ferrum check-package` stops `npm pack` if a framework does not have it.

The file says that the module reads metadata of files of the app (reason `C617.1`), tracks nobody and collects no data.
Before you publish, check that this is true for your code and for your crates.
[Write modules](https://github.com/PatrykMoskal/rn-ferrum/tree/master/guide/writing-modules.md#privacy-manifest-for-ios) explains how.

### Licenses of other projects

The native code contains the crates that you use, and most licenses ask you to include their text.
Put these texts in a file `THIRD_PARTY_NOTICES.md` beside `package.json`.
`npm pack` includes that file.

## Test the module

The tests call the Rust code from Node.
You do not need a phone or a simulator.

1. Install the dependencies with `npm install`.
2. Check your machine with `npx ferrum doctor`.
   Add `--ios` or `--android` to check for one platform only.
3. Run the tests with `npm run test`.

The first run takes longer, because it builds the code generator.

## Build the module

1. For iOS, run `npm run build:ios`.
2. For Android, set `ANDROID_HOME` to your Android SDK directory.
3. Run `npm run build:android`.

A build writes the TypeScript API to `src` and the native code to `ios` and `android`.
Run one build after the other, not both at the same time.
After a build, `npm run typecheck` checks the TypeScript code.

**Run both builds after each change of the Rust code, also after a change of a comment.**
The documentation comment of an exported function is part of its checksum.
If the TypeScript API and the native code are not from the same Rust code, the app stops with `ApiChecksumMismatch`.

Commit the files that a build writes to `src` and `android`, and the `.podspec` file.
The native code stays out of Git.

## Use the module in an app

1. Build the module for each platform that the app needs.
2. Make a package file with `npm pack`.
   This needs both builds.
   To pack only one platform for a test, use `npm pack --ignore-scripts`.
3. In the app, install the package file with `npm install <path to the .tgz file>`.
4. In the app, add `@ubjs/react-native` as a direct dependency with `npm install --save-exact @ubjs/react-native@0.31.0-8`.
5. Build the native app again.
   With Expo, run `npx expo run:ios` or `npx expo run:android`.
   Without Expo, run `pod install` in the `ios` directory of the app, then build the app.

The app must list `@ubjs/react-native` itself.
If it does not, React Native does not link that package.

```ts
import { countPrimes } from "{{name}}";

export async function primesBelowOneMillion(): Promise<number> {
  return countPrimes(1_000_000);
}
```

## Rules for your Rust code

### Run slow work on a background thread

Put slow work in `rn_ferrum::run`.
A plain `async fn` is not enough: it runs on the JavaScript thread and blocks it.

### Stop when the caller aborts

A caller can pass an `AbortSignal` to each async function.

```ts
/** `signal` comes from an `AbortController`. */
export async function manyPrimes(signal: AbortSignal): Promise<number> {
  return countPrimes(50_000_000, { signal });
}
```

Rust cannot stop a thread from outside.
In long work, call `is_cancelled` on the token often.
Return when it gives `true`.

### Check numbers from JavaScript

The generated code does not check that a number fits its Rust type.
A number that does not fit becomes a different number.
For example, 257 in a `u8` field of a record becomes 1.
In a record, 4294967297 arrives as 1 in a `u32` field.
A range check in Rust then accepts it.
The code also removes fractions.

1. Use `u32` or a wider type for numbers from JavaScript.
2. Check ranges in Rust.
3. If Rust must find each wrong number, use `f64`, and check the value before you convert it:

```rust
#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum VolumeError {
    #[error("the volume must be a whole number from 0 to 100")]
    OutOfRange,
}

/// `f64` holds each number of JavaScript, so Rust sees what the caller sent.
#[uniffi::export]
pub fn checked_volume(volume: f64) -> Result<u32, VolumeError> {
    if !(0.0..=100.0).contains(&volume) || volume.fract() != 0.0 {
        return Err(VolumeError::OutOfRange);
    }
    Ok(volume as u32)
}
```
