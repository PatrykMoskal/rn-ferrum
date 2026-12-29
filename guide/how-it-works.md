# How it works

rn-ferrum connects tools that exist already, and adds the parts that are missing.

| Part | Origin | Task |
| --- | --- | --- |
| [UniFFI](https://mozilla.github.io/uniffi-rs/) | Mozilla | makes functions that other languages can call from your Rust code |
| [uniffi-bindgen-react-native](https://github.com/jhugman/uniffi-bindgen-react-native) | separate project | makes the TypeScript API and starts the builds for phones |
| `@ubjs/core`, `@ubjs/node`, `@ubjs/react-native` | same project | connect JavaScript with the native library |
| the crate `rn-ferrum` | this repository | runs work on background threads and cancels it |
| the tool `ferrum` | this repository | creates modules, checks tools, runs builds and checks packages |

## Terms

| Term | Meaning |
| --- | --- |
| crate | a Rust library or program. A module has one crate, in `rust/`. |
| trait | a list of methods that a type must have, like an interface in TypeScript |
| future | the value of an async Rust function, like a promise |
| panic | a Rust error for a defect in the code. It stops the current work. |
| `Mutex` | a lock. Only one thread at a time can use the data in it. |
| UniFFI | the tool that makes Rust functions available in other languages |
| bindings | the generated TypeScript code that calls the Rust functions |
| JSI | the C++ interface of React Native for calls between JavaScript and native code |
| podspec | the file that tells CocoaPods, and so Xcode, how to add a package to an app |
| Metro | the server that gives the JavaScript code to an app during development |

## Compared with a manual setup

Without these tools, a React Native module in Rust needs code in more languages:

| Part | Manual setup | rn-ferrum |
| --- | --- | --- |
| Function that other languages can call | you write C functions in Rust | `#[uniffi::export]` |
| iOS | you write Swift or Objective-C++ | generated podspec, no code |
| Android | you write Kotlin and JNI functions | generated Gradle file and an empty package class |
| TypeScript types | you write them, and keep them correct | generated from the Rust code |
| Threads and promises | you write them for each platform | `rn_ferrum::run` |
| Different versions of API and library | a wrong result or a crash | an error when the app starts |

The disadvantage is that you depend on more tools, and that their versions are fixed.

## A call

```mermaid
sequenceDiagram
  participant JS as JavaScript thread
  participant Pool as Background thread
  JS->>JS: copies the arguments to Rust memory
  JS->>JS: starts the Rust future
  JS->>Pool: rn_ferrum::run puts the work in the queue
  Note over JS: is free for other work
  Pool->>Pool: does the work
  Pool-->>JS: wakes the future
  JS->>JS: copies the result and resolves the promise
```

| Code | Thread |
| --- | --- |
| A normal exported function | JavaScript thread |
| An `async fn`, outside `rn_ferrum::run` | JavaScript thread |
| The work in `rn_ferrum::run` | background thread |
| The copy of arguments and results | JavaScript thread |
| A callback into JavaScript | JavaScript thread. The Rust thread waits. |

Each module has its own background threads.
The number is one less than the number of processor cores, and at least one.

## Why the app needs @ubjs/react-native

This package is the only one with C++ code for JavaScript.
It contains one native module with the name `UniffiPlayer`.
The module opens the native library of each rn-ferrum module and calls its functions through JSI.
So your module contains only the Rust library and small generated files.

React Native finds native packages in the `package.json` of the app.
It does not look at the dependencies of dependencies.
So the app must list `@ubjs/react-native` itself.

## Build records

The TypeScript API and the native libraries must come from the same Rust code.
Each function has a checksum in both parts.
When the app starts, it compares them.
If they are different, it stops with an `ApiChecksumMismatch` error.

This error is late, because the package is already in the app.
So the tool `ferrum` checks earlier:

1. The build scripts run `ferrum record-build`.
   It runs the build and then writes hashes of the sources, the TypeScript API and the libraries to `.ferrum/builds`.
2. `npm pack` runs `ferrum check-package`. It compares the files with the records of both platforms.

Each change counts, also in a comment, and in each file of the crate directory.
So an edit of a `README.md` in `rust/` asks for a new build too.
The records are not in Git.
A new clone must build the module before `npm pack`.

`ferrum record-build` also keeps the paths of your computer out of the libraries.
The `README.md` of a created module lists what the check can and cannot see.

## Versions

These versions work together, and the packages fix them:

| Package | Version |
| --- | --- |
| `uniffi-bindgen-react-native` | exactly 0.31.0-8, a pre-release |
| `@ubjs/core`, `@ubjs/node`, `@ubjs/react-native` | exactly 0.31.0-8 |
| `uniffi`, `uniffi_core` | 0.31 |

The tests used React Native 0.88.2, React 19.3.0 and Expo SDK 58.
The minimum systems are iOS 15.1 and Android 7 (API 24).

### Version numbers

The crate and the two npm packages have one version number, and it follows [Semantic Versioning](https://semver.org).
From 1.0.0 on, a change that breaks the public parts needs a new major version.
A pre-release, such as 1.0.0-rc.1, does not promise this.

These parts are public:

- the commands of `ferrum`
- `run`, `CancelToken` and `Bytes` of the crate `rn-ferrum`
- the documented functions, types and errors of `rn-ferrum-image`.

These parts are not public, and each version can change them:

- the files in `dist/` of the tool
- the paths in `src/generated`
- the default export of `rn-ferrum-image`, and its names that start with `uniffi`.

The reason in an error, such as `error.inner.reason`, is a text for people.
Do not compare it in code, because each version can change it.

A new variant of an error can come in a minor version.
So a `switch` over `error.tag` needs a default case.

### Change the versions

A different version of one package can break the module, also a small difference.

1. Change `uniffi-bindgen-react-native`, the three `@ubjs` packages and `uniffi` together.
   Use a version of `uniffi` that the generator supports.
   The crate `rn-ferrum` uses `uniffi_core`, which must have the same version as `uniffi` in your module.
2. Run the Node tests.
3. Build the module for iOS and for Android.
4. Change `@ubjs/react-native` in each app to the same version, and install the new module.
5. Test the app on iOS and on Android, in a release build too.
