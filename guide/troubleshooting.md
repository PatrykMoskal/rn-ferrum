# Troubleshooting

Search this page for a part of your message.
`…` replaces a name, a path or a version.

- [Tools](#tools)
- [Create a module](#create-a-module)
- [Build](#build)
- [Pack](#pack)
- [Node tests](#node-tests)
- [App](#app)
- [Images](#images)

## Tools

Run `npx ferrum doctor` in the module first, after `npm install`.
Without the local tool, npx asks for the npm package `ferrum`. That is a package of somebody else, so do not install it.
It checks the tools and prints a fix for each problem.

| Message | Cause | Fix |
| --- | --- | --- |
| ``error: no such command: `ndk` `` | cargo-ndk is not in `PATH`. | Run `cargo install cargo-ndk --version 4.1.2 --locked`. Check that `~/.cargo/bin` is in `PATH`. |
| `Set ANDROID_HOME to your Android SDK directory. It is …, which does not exist.` | The variable has a wrong path. | Correct it in the settings of your shell. On a Mac, Android Studio usually uses `~/Library/Android/sdk`. |
| `ANDROID_HOME is …, but ANDROID_SDK_ROOT is ….` | The two variables have different paths, and Gradle accepts only one. | Unset `ANDROID_SDK_ROOT`. |
| `… is not from rustup, so it cannot build for phones.` | A different Rust, such as the one of Homebrew, comes first in `PATH`. | Uninstall it, or put `~/.cargo/bin` before it in `PATH`. |
| `rustup names no active toolchain.` | rustup is older than 1.28, or the toolchain of the directory is not installed. | Run `rustup self update`, and then `rustup toolchain install`. |

## Create a module

| Message | Cause | Fix |
| --- | --- | --- |
| `The name "…" does not work.` | The name has a wrong form, or a tool or system uses it already. The next sentence gives the reason. | Use a different name, such as `my-…`. |
| `… already exists.` | `ferrum create` does not change a directory that exists. | Use a different name or directory. |
| `… is not an rn-ferrum repository with a built CLI, or a directory that its scripts/pack.sh wrote for version ….` | The path after `--local` is wrong, or the files there have a different version from the tool. | Give the directory that `pack.sh` wrote, and use the tool from the same directory. |

`pack.sh` prints these messages:

| Message | Fix |
| --- | --- |
| `… exists. Give a new directory.` | Give a path that does not exist. The script creates it. |
| `… is not a directory. Create it first.` | Create the parent directory. |

## Build

| Message | Cause | Fix |
| --- | --- | --- |
| `… has no cdylib. Add crate-type = ["lib", "cdylib"] under [lib].` | The `Cargo.toml` file does not ask for a native library. | Add the line. |
| `… changed during the build. Run the build again.` | You saved a file, or the other build ran at the same time. | Run one build after the other. Do not edit the module during a build. |
| `The build command did not write …. ferrum did not record the build.` | A file is missing or old after the build. | Read the end of the message. It says what to change. |
| `The library for the simulator must be for both processors.` | `ubrn.config.yaml` has no `ios.targets`, or not all three. | Add the lines that the message shows. |
| `PrivacyInfo.xcprivacy is missing.` | An older version of `ferrum create` made the module. | Run the `cp` command in the message, check the reasons in the file, and build for iOS again. See [Privacy manifest for iOS](writing-modules.md#privacy-manifest-for-ios). |
| `--no-cargo skips a part of the build, so ferrum cannot record the build.` | The build script has an option of ubrn that skips a part. | Remove the option. |
| `The build is ready, but ferrum did not record the build, because cargo could not list the dependencies:` | Usually, the computer has no network. The library works, but `npm pack` does not accept it. | Before you publish, build again with a network. |
| `… can set flags for the C compiler, so ferrum does not add its own.` | A Cargo config file contains `CFLAGS`, `CXXFLAGS` or `include`. This is only a warning. | If the module has no C code, do nothing. If it has, add `-ffile-prefix-map=<directory of the module>=.` to your flags. |
| `ferrum cannot replace these paths in C code, because of a space, a quote, a backslash or an equals sign: …` | The path of a directory has such a character. This is only a warning. | If the module has C code, move the repository to a path without the character. |
| `… contains the path …, which names a directory of this computer.` | Cargo used a result of a build without `ferrum record-build`, or your code puts a path in the library. | Run `cargo clean` in `rust/` and build again. |

`No prettier found` during a build is harmless.

The first build of a module takes longer, because it also compiles the code generator.

## Pack

`npm pack` runs `ferrum check-package`. It prints these messages:

| Message | Cause | Fix |
| --- | --- | --- |
| `… is missing. Run the script build:ios.` | There is no build for iOS. | Run `npm run build:ios`. |
| `ferrum has no record of the last iOS build.` | The build did not use `ferrum record-build`, or it printed a warning. | Run `npm run build:ios`. |
| `Changed since the last iOS build: ….` | A file changed after the build. Comments and `README.md` files in the crate count too. | Run `npm run build:ios`. |
| `… contains a path of the computer that built it.` | The library contains a path that can name you. | Run `cargo clean` in `rust/` and build again. |

For Android, the messages say `Android` and `build:android`.

## Node tests

**`Foreign pointer not set. This is likely a uniffi bug.`**, and the test process stops.
The test uses a callback, but it did not import `index.ts`.
A module from an older version of `ferrum create` does not have this line, so add it to the test file.
The line also makes the test compare the checksums of the bindings and the library:

```ts
import "../.ferrum/node/index.ts";
```

**A test uses old Rust code.**
You ran only the test file.
Run `npm run test`, because it also builds the Rust code.

## App

**`TurboModuleRegistry.getEnforcing(...): 'UniffiPlayer' could not be found. Verify that a module by this name is registered in the native binary.`**

The app does not contain the native code of `@ubjs/react-native`.

1. Check that `dependencies` in the `package.json` of the app contains `"@ubjs/react-native": "0.31.0-8"`.
2. On iOS, run `pod install` in the directory `ios`.
3. Build the native app again. A restart of Metro is not enough.
4. Do not use Expo Go.

**`@ubjs/react-native must be a direct dependency of the app; add it and re-run pod install`**

The cause and the fix are the same.

**`FFI function … has a checksum mismatch; this may signify previously undetected incompatible Uniffi versions`**

This is an `ApiChecksumMismatch` error.
The TypeScript API and the native library are not from the same Rust code.

1. Run both builds of the module.
2. Run `npm pack`, and install the new file in the app.
3. Build the native app again.

**The app still uses the old Rust code.**
The app keeps the old package if you run only `npm install`.
[Install the new file by its path](use-in-your-repo.md#5-install-a-new-build-of-your-module), and build the native app again.

**App Store Connect writes `ITMS-91053: Missing API declaration`, or names `NSPrivacyAccessedAPICategoryFileTimestamp`.**

A framework in the app has no privacy manifest, or a reason is missing in it.
The message names the framework.

- **A module of your own:** correct its `PrivacyInfo.xcprivacy`, and build it again. See [Privacy manifest for iOS](writing-modules.md#privacy-manifest-for-ios).
- **`ferrum_image`:** it has a manifest. Check that the app has the newest version, and report the message to us.
- **`UniffiRuntimeJsi`:** this framework is in `@ubjs/react-native` 0.31.0-8. It uses `fstat` and has no manifest. We cannot change that package. Report it to [its project](https://github.com/jhugman/uniffi-bindgen-react-native).

**The app does not react while Rust works.**
The work runs on the JavaScript thread.
Put it in [`rn_ferrum::run`](writing-modules.md#slow-work).

**The app stops completely after a callback.**
Rust holds a lock while it calls JavaScript. See [Callbacks](writing-modules.md#callbacks).

**A number has a wrong value in Rust.**
It does not fit its Rust type. See [Numbers](writing-modules.md#numbers).

**`error.message` contains only a name, such as `SearchError.EmptyText`.**
Use `error.tag` and `error.inner`. See [Errors](writing-modules.md#errors).

## Images

`error.inner.reason` contains these texts:

| Text | Cause | Fix |
| --- | --- | --- |
| `maxWidth and maxHeight must be from 1 to 16384` | An option is 0 or too large. | Correct the option. |
| `quality must be from 1 to 100` | An option is out of its range. PNG needs a correct value too. | Correct the option. |
| `ph:// is not supported, only paths and file:// URLs work` | The input is a URL of the photo library. The text can also name `content://`. | Copy the image to a file first. |
| `in a file:// URL, write ? as %3F and # as %23, or pass a plain path: …` | The URL is not encoded. Without this error, the name would end at `?` or `#`. | Pass the path without `file://`, or encode the URL. |
| `a file URL starts with file:///, or pass a plain path: …` | The URL has only one slash, such as `file:/photo.jpg`. | Correct the URL, or pass the path. |
| `not a local file URL: …` | The URL names a computer, or has only two slashes. | Use `file:///` and an absolute path. |
| `the input is a directory` | The path does not name a file. | Correct the path. |
| `the input is not a regular file` | The path names a device or a pipe. | Copy the data to a file. |
| `the input file changed during the call` | Other code wrote the file at the same time. | Wait until the file is complete. |

**The tag is `UnsupportedFormat` for a photo of an iPhone.**
The photo is probably HEIC. Convert it to JPEG first.

**The tag is `TooLarge`.**
See [Limits](image.md#limits).

**A small image waits for a long time.**
A large image uses the memory budget. See [Memory](image.md#memory).
