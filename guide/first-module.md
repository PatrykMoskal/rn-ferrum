# Your first module

[Terms](how-it-works.md#terms) explains words such as crate and Metro.

In this guide you make a module, add a Rust function, test it in Node, and call it from an app.
The [first step of the other guide](use-in-your-repo.md#1-make-the-package-files) must be complete: your repository has a directory `vendor`.

## 1. Check your computer

Do this in the root of your repository:

```sh
npx --package ./vendor/rn-ferrum-1.0.0-rc.1.tgz ferrum doctor
```

npx can ask if it may install the tool. Answer `y`.

The command prints `ok` or `fail` for each tool.
Below each `fail` it prints a fix.
Add `--ios` or `--android` to check for one platform only.

You need:

- Node 22.13 or later, and Bun
- Rust 1.88 or later, from rustup
- on a Mac, five Rust targets: `aarch64-apple-ios`, `aarch64-apple-ios-sim`, `x86_64-apple-ios`, `aarch64-linux-android` and `x86_64-linux-android`
- for Android: cargo-ndk in `PATH`, NDK 28 or later, and `ANDROID_HOME` set to the directory of the Android SDK
- for iOS: Xcode and CocoaPods
- several GB of free disk space for the builds.

The Node tests in step 3 need only Node, Bun and Rust.

## 2. Create the module

If you created `my-native` with the other guide, go to `modules/my-native`, run `npm install`, and continue with step 3.

```sh
mkdir -p modules
cd modules
npx --package ../vendor/rn-ferrum-1.0.0-rc.1.tgz ferrum create my-native --local ../vendor
cd my-native
npm install
```

The name becomes the name of the npm package, the Rust crate and the native library.
So `ferrum create` rejects some names, such as names of system libraries, and prints the reason.

npm can print a warning about install scripts of `esbuild` and `rn-ferrum`.
The module works without these scripts.

These files are important:

| File | Content |
| --- | --- |
| `rust/src/lib.rs` | your Rust code, with the example function `count_primes` |
| `test/native.test.mts` | the tests that call the Rust code from Node |
| `src/generated/` | the TypeScript API. The first build writes it. |
| `ubrn.config.yaml` | the settings of the code generator |
| `README.md` | the rules for the module, and how to publish it |

## 3. Test it in Node

```sh
npm run test
```

This runs the Rust tests, makes the TypeScript API for Node, and runs the Node tests.
You need no phone and no simulator.
The first run takes longer, because it also compiles the code generator.
On a Mac with an M4 Pro, the first run took 30 seconds and the next run 3 seconds, without the time for downloads.

## 4. Add a function

Add this code at the end of `rust/src/lib.rs`:

```rust
/// Counts the words in `text`.
#[uniffi::export]
pub fn count_words(text: String) -> u32 {
    text.split_whitespace().count() as u32
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_words() {
        assert_eq!(count_words("one two  three".to_owned()), 3);
    }
}
```

`#[uniffi::export]` makes the function available in TypeScript, with the name `countWords`.

In `test/native.test.mts`, add `countWords` to the import:

```ts
import { countPrimes, countWords, PrimeError } from "../.ferrum/node/my_native.ts";
```

Then add a test at the end of the file:

```ts
test("counts words", () => {
  assert.equal(countWords("one two  three"), 3);
});
```

Run `npm run test` again.

`count_words` is fast, so it can run on the JavaScript thread.
Slow work must not. See [Slow work](writing-modules.md#slow-work).

## 5. Build for both platforms

```sh
npm run build:ios
npm run build:android
npm run typecheck
```

Run the two builds one after the other, not at the same time.
Each build writes the TypeScript API to `src` and the native library to `ios` or `android`.

## 6. Make a package file

```sh
npm pack --pack-destination ../../vendor
```

This writes `vendor/my-native-0.1.0.tgz`.
Before that, `ferrum check-package` compares the files with both builds.
It stops `npm pack` if a build is missing or old.

If you built only one platform for a test, add `--ignore-scripts`.
Then npm does not run the check.

## 7. Call it from an app

If you have no app, create one in the root of your repository:

```sh
npx create-expo-app@latest app --template blank-typescript@sdk-58
```

Install the module in the directory `app`:

```sh
npm install --save-exact ../vendor/my-native-0.1.0.tgz @ubjs/react-native@0.31.0-8
```

Replace `App.tsx` with this code:

```tsx
import { useState } from "react";
import { Button, StyleSheet, Text, TextInput, View } from "react-native";
import { countPrimes, countWords } from "my-native";

export default function App() {
  const [text, setText] = useState("Hello from Rust");
  const [primes, setPrimes] = useState<number>();

  return (
    <View style={styles.screen}>
      <TextInput accessibilityLabel="Text" value={text} onChangeText={setText} style={styles.input} />
      <Text>{`Words: ${countWords(text)}`}</Text>
      <Button title="Count primes" onPress={async () => setPrimes(await countPrimes(1_000_000))} />
      <Text>{`Primes: ${primes ?? "not counted"}`}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, justifyContent: "center", gap: 16, padding: 24, backgroundColor: "white" },
  input: { borderWidth: 1, borderColor: "gray", padding: 12 },
});
```

Build and start the app on iOS:

```sh
npx expo run:ios
```

Expo can ask for a bundle identifier (iOS) or a package name (Android).
Type a name of your own, such as `com.example.myapp`.

The command does not end, because it also starts Metro.
To try the other platform, press Ctrl+C first, and then run:

```sh
npx expo run:android
```

For an app without Expo, see [Install the image module in an app](use-in-your-repo.md#2-install-the-image-module-in-an-app).
The steps are the same for your module.

The app shows `Words: 3`.
After you press the button, it shows `Primes: 78498`.

## Next steps

- [Write modules](writing-modules.md) explains errors, cancellation, types and callbacks.
- [Install a new build of your module](use-in-your-repo.md#5-install-a-new-build-of-your-module) lists the steps after each change.
- [Troubleshooting](troubleshooting.md) lists messages and fixes.
