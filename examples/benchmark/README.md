# Benchmark: rn-ferrum and Nitro Modules

This is the code of the benchmark in [rn-ferrum or Nitro Modules](../../guide/rn-ferrum-or-nitro.md).
It is not a complete app. These steps make one from the templates of both projects.
CI does not build it.

| File | Content |
| --- | --- |
| `rust/lib.rs` | the functions in Rust |
| `nitro/` | the same functions in C++, and their TypeScript interface |
| `App.tsx` | the measurements |

The measurements used React Native 0.88.2, Nitro 0.37.2 and Rust 1.100.0, on a simulator with iOS 27.0 and an Android emulator with 4 cores.

## Rust module

1. Make the packages, as [Use rn-ferrum in your repository](../../guide/use-in-your-repo.md) describes.
2. Run `ferrum create bench-rust --local <directory of the packages>`.
3. Replace `rust/src/lib.rs` with `rust/lib.rs`.
4. Run `npm install`, `npm run build:ios` and `npm run build:android`.

## Nitro module

1. Copy `packages/template` from the tag `v0.37.2` of [the Nitro repository](https://github.com/margelo/nitro).
   We did not use `nitrogen init`: it made a module from newer code of Nitro, which did not match 0.37.2.
2. Replace the names between `$$`, also in the names of files and directories.
   The package is `bench-nitro`, both namespaces are `benchnitro`, and the iOS module and the Android library are `BenchNitro`.
3. Copy `nitro/nitro.json` to the root, `nitro/Bench.nitro.ts` to `src/specs`, `nitro/index.ts` to `src`, and the two C++ files to `cpp`.
4. In `android/CMakeLists.txt`, add `../cpp/HybridBench.cpp` to `add_library`.
   At the end of the file, add `target_compile_options(${PACKAGE_NAME} PRIVATE -O3)`.
5. In the podspec, set `GCC_OPTIMIZATION_LEVEL` to `3` in `pod_target_xcconfig`.
6. Install `nitrogen` and `react-native-nitro-modules` 0.37.2, and run `npx nitrogen`.

## App

1. Make an app without Expo, with React Native 0.88.2.
2. Install both modules, `react-native-nitro-modules` 0.37.2, and `@ubjs/core` and `@ubjs/react-native` 0.31.0-8.
3. Replace `App.tsx`.
4. Build a release app, and start it while the computer does no other work.
5. Read the log. Each result starts with `BENCH`, and `BENCH_DONE` is the last line.

Run it three times on each platform, and compare the medians.
