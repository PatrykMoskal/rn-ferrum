# {{name}}

A React Native module written in Rust.
The Rust code is in `rust/src/lib.rs`.
The TypeScript API comes from the Rust code.

## Before you publish

1. In `package.json`, change `OWNER` to your GitHub account, in `repository`, `homepage` and `author`.
2. In `package.json`, set `description` and `license`.

## Test the module

The tests call the Rust code from Node.
You do not need a phone or a simulator.

1. Install the dependencies with `bun install`.
2. Check your machine with `bunx ferrum doctor`.
3. Run the tests with `bun run test`.

The first run takes longer, because it builds the code generator.

## Build the module

1. For iOS, run `bun run build:ios`.
2. For Android, set `ANDROID_HOME` to your Android SDK directory.
3. Run `bun run build:android`.

A build writes the TypeScript API to `src` and the native code to `ios` and `android`.

## Use the module in an app

1. Build the module for each platform that the app needs.
2. Make a package file with `npm pack`.
3. In the app, install the package file.
4. In the app, add `@ubjs/react-native` as a direct dependency with `npm install --save-exact @ubjs/react-native@0.31.0-8`.
5. Build the native app again.

The app must list `@ubjs/react-native` itself.
If it does not, React Native does not link that package.

```ts
import { countPrimes } from "{{name}}";

const count = await countPrimes(1_000_000);
```

## Rules for your Rust code

### Run slow work on a background thread

Put slow work in `rn_ferrum::run`.
A plain `async fn` is not enough: it runs on the JavaScript thread and blocks it.

### Stop when the caller aborts

A caller can pass an `AbortSignal` to each async function.

```ts
const count = await countPrimes(1_000_000, { signal: controller.signal });
```

Rust cannot stop a thread from outside.
In long work, call `is_cancelled` on the token often.
Return when it gives `true`.

### Check numbers from JavaScript

The generated code does not check that a number fits its Rust type.
For example, 257 as a `u8` becomes 1.
A `u32` wraps numbers of 2 to the power of 32 and more.
The code also removes fractions.

1. Use `u32` or a wider type for numbers from JavaScript.
2. Check ranges in Rust.
