# rn-ferrum or Nitro Modules

[Nitro Modules](https://nitro.margelo.com) and rn-ferrum both connect TypeScript with native code, and both generate typed code.
They have different purposes.
This page tells you what each one does well, what it costs, and when to use it.

- **Nitro** gives JavaScript very fast access to C++, Swift and Kotlin. It is the better general tool for native modules.
- **rn-ferrum** lets you write the native part in Rust. It is an alternative for work that takes long in one call.

If you have no reason to use Rust, use Nitro.
You can use both in one app. The app of the benchmark on this page does that.

This page compares rn-ferrum 1.0.0-rc.1 with Nitro 0.37.2. A later version can be different.

- [Which one to use](#which-one-to-use)
- [Differences](#differences)
- [What the choice means for you](#what-the-choice-means-for-you)
- [Benchmark](#benchmark)
- [Not tied to a module framework](#not-tied-to-a-module-framework)

## Which one to use

| Your task | Use | Reason |
| --- | --- | --- |
| Resize images, parse files, compress, encrypt, search | rn-ferrum or Nitro | The work takes much longer than the call, so the speed of the call matters little. Choose the language. |
| Use a Rust library, or Rust code that you have already | rn-ferrum | You write no C++ between Rust and JavaScript. |
| Process files or messages that you do not trust | rn-ferrum | Safe Rust prevents most memory errors, which can be security problems. |
| Thousands of calls in one second, such as a key-value store | Nitro | A small call is about 14 to 17 times faster. |
| Camera frames, audio and other large raw data | Nitro | A sync call reads the memory of JavaScript without a copy. |
| Many objects in one call | Nitro | It is about 9 to 11 times faster with 100 objects. |
| APIs of iOS or Android | Nitro | It supports Swift and Kotlin. rn-ferrum does not. |
| A user interface component | Nitro | rn-ferrum has no components. |
| An app that needs a tool with much use in production | Nitro | rn-ferrum is a release candidate, and nobody has tested it on a real phone. |

## Differences

| Subject | rn-ferrum | Nitro |
| --- | --- | --- |
| Language of the native code | Rust | C++, Swift, Kotlin |
| Source of the types | Rust code. The tools make the TypeScript API. | TypeScript code. The tools make the native interfaces. |
| Memory errors | Safe Rust does not compile with most of them. `unsafe` code and C libraries can still have them. | Swift and Kotlin manage memory for you. In C++, you must prevent the errors. |
| `ArrayBuffer` in a sync call | always a copy | no copy |
| `ArrayBuffer` in async work | always a copy. The tools make it. | You must copy a buffer that JavaScript made. A buffer that native code made needs no copy. |
| Errors | types with fields, such as `ImageError.InvalidOptions` | an error with a message |
| Cancellation | An `AbortSignal` sets a token in Rust. Your code must read the token. | The documents of Nitro describe nothing for this. You add your own method. |
| Background threads | one less than the number of processor cores, and at least one | in C++, 3 threads that can grow to 10 |
| Defect in async native code | A Rust panic rejects the promise. | A C++ exception rejects the promise. A wrong memory access in C++ can stop the app. |
| Build of an app | The package contains the compiled Rust library. The app developer does not need Rust. | The app build compiles the native code of the module. |
| Build of a module | You need Rust, and you must build for each platform before you publish. | You publish the source code. |
| Tests without a phone | `ferrum node-bindings` runs the complete module in Node. | The documents of Nitro describe no tool for this. You can test your native code alone. |
| User interface components | no | yes |

## What the choice means for you

If you choose rn-ferrum:

- Each call has a fixed cost of about 1 to 2 µs, and more for text, objects and bytes. Make few calls that do much work.
- JavaScript waits while data is copied, also for an async function. For large data, use [`Bytes`](writing-modules.md#bytes-or-file-paths) and not `Vec<u8>`, or pass a file path.
- Lists of objects or numbers are copied one value at a time.
- Your team must know Rust, or learn it.
- You depend on a pre-release code generator with [fixed versions](how-it-works.md#versions).

If you choose Nitro with C++:

- You are responsible for memory and threads. For example, a buffer from JavaScript is safe only until the function returns. Async work must copy it first.
- You add C++ libraries to the builds for iOS and for Android.
- To use Rust, you write and maintain C functions between C++ and Rust.

If you choose Nitro with Swift and Kotlin, you write the code two times, one time for each platform.

## Benchmark

Both modules have the same functions with the same algorithms, and they ran in the same release app.
The app compared the results of both modules before it measured.
The Nitro module uses C++, and not Swift or Kotlin.
A smaller figure is better.

| Test | iOS: rn-ferrum | iOS: Nitro | Android: rn-ferrum | Android: Nitro |
| --- | --- | --- | --- | --- |
| Add two numbers | 1.17 µs | 0.08 µs | 1.15 µs | 0.07 µs |
| Text of 26 characters, there and back | 1.95 µs | 0.14 µs | 2.20 µs | 0.12 µs |
| Text of 10,000 characters, there and back | 50 µs | 41 µs | 32 µs | 26 µs |
| 100 objects, there and back | 382 µs | 40 µs | 379 µs | 34 µs |
| Async call without work | 62 µs | 21 µs | 192 µs | 111 µs |
| Pass 1 KB | 2.23 µs | 0.17 µs | 2.35 µs | 0.19 µs |
| Pass 1 MB | 132 µs | 0.17 µs | 56 µs | 0.18 µs |
| Pass 48 MB | 5.4 ms | 0.17 µs | 9.5 ms | 0.22 µs |
| Return 1 MB | 255 µs | 58 µs | 109 µs | 16 µs |
| Pass 48 MB, async | 6.4 ms | 4.2 ms | 11.8 ms | 8.2 ms |
| Pass 48 MB, async: JavaScript waits at the start | 5.8 ms | 4.2 ms | 9.8 ms | 8.0 ms |
| Shrink a raw image of 4000 × 3000 pixels | 12.0 ms | 9.4 ms | 17.7 ms | 14.0 ms |
| Shrink the raw image: JavaScript waits at the start | 4.5 ms | 3.4 ms | 9.7 ms | 8.0 ms |
| Count the primes to 5 million | 167 ms | 171 ms | 174 ms | 175 ms |
| Count the primes to 2 million, 8 tasks at one time | 53.4 ms | 54.9 ms | 156 ms | 114 ms |

Read these notes before you use the figures:

- The app ran on a simulator and an emulator, which use the processor of a Mac with an M4 Pro. These are not figures of a phone.
- Each figure is the median of three runs. In a run, the two modules took turns, and the result was the median of 7 to 21 samples.
- "Pass" reads only the first and the last byte. So it shows the cost of the call, and not of work with the data.
- "JavaScript waits at the start" is the time until the function returns its promise. It does not include the time to convert the result on the JavaScript thread. For the raw image, rn-ferrum copies the returned bytes there.
- We compiled the C++ code with `-O3`, the same level as Rust. The Android template of Nitro uses `-O2`.
- With 8 tasks at one time on Android, rn-ferrum used 3 threads, because the emulator has 4 cores. One core stays free for the app. Nitro can use more threads than there are cores.
- We did not measure memory, app size, start time, Swift or Kotlin.
- The author of rn-ferrum published this benchmark. [`examples/benchmark`](../examples/benchmark/README.md) has the code, so you can check it and run it.

## Not tied to a module framework

React Native has more than one framework for native modules.
With each one, you write the module for that framework:

| Framework | Language of the module | Your module uses |
| --- | --- | --- |
| Turbo Modules | Objective-C, Java, Kotlin, C++ | the interfaces that React Native generates |
| Expo Modules | Swift, Kotlin | the module API of the package `expo` |
| Nitro Modules | C++, Swift, Kotlin | the interfaces that Nitro generates |
| rn-ferrum | Rust | normal Rust functions with `#[uniffi::export]` |

A module of rn-ferrum uses none of the other three.
So you can use it in an app with Expo or without Expo, and beside modules of each framework.
The Rust code does not know React Native. You can also call it from other Rust programs.

There are two limits:

- The package `@ubjs/react-native` contains one small Turbo Module. It connects all rn-ferrum modules with JavaScript.
  You do not write code for it, but rn-ferrum needs an app with the new architecture of React Native.
- Your module depends on UniFFI and on its code generator. See [Versions](how-it-works.md#versions).

We measured only Nitro Modules, and not Turbo Modules or Expo Modules.
