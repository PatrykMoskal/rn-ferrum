# Write modules

This guide shows how to write the Rust code of a module and how to call it from TypeScript.
Make a module first: see [Your first module](first-module.md).

The Rust examples are parts of files in [`examples/guide/rust/src`](../examples/guide/rust/src).
The text names the file.
To use a complete file, copy it to `rust/src` of your module.
Then add a line for it in `rust/src/lib.rs`, such as `mod search;`.
Put it below the first line, which starts with `//!`. Above that line, it does not compile.

The TypeScript examples are complete files, except where the text says so.
They use a module with the name `my-native`.

`bun run check` compiles this code and calls it from Node.
[Terms](how-it-works.md#terms) explains words such as crate, trait and panic.

- [A complete example](#a-complete-example)
- [Use a crate that exists](#use-a-crate-that-exists)
- [Slow work](#slow-work)
- [Cancellation](#cancellation)
- [Errors](#errors)
- [Records and default values](#records-and-default-values)
- [Enums and options](#enums-and-options)
- [Types](#types)
- [Numbers](#numbers)
- [Bytes or file paths](#bytes-or-file-paths)
- [Objects](#objects)
- [Callbacks](#callbacks)
- [Privacy manifest for iOS](#privacy-manifest-for-ios)
- [Tests](#tests)
- [Rules](#rules)

## A complete example

This file, `search.rs`, searches a text file.
The sections below explain its parts.

```rust
use std::fs::File;
use std::io::{BufRead, BufReader};

#[derive(uniffi::Record)]
pub struct SearchOptions {
    pub text: String,
    #[uniffi(default = false)]
    pub ignore_case: bool,
    #[uniffi(default = None)]
    pub max_results: Option<u32>,
}

#[derive(uniffi::Record)]
pub struct Match {
    pub line_number: u32,
    pub line: String,
}

#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum SearchError {
    #[error("the search text is empty")]
    EmptyText,
    #[error("cannot read {path}: {reason}")]
    Io { path: String, reason: String },
    #[error("cancelled")]
    Cancelled,
}

/// Finds the lines of a text file that contain a text.
#[uniffi::export]
pub async fn search_file(path: String, options: SearchOptions) -> Result<Vec<Match>, SearchError> {
    rn_ferrum::run(move |cancel| search(&path, &options, &|| cancel.is_cancelled())).await
}

/// Without UniFFI and without threads, so a Rust test can call it directly.
fn search(
    path: &str,
    options: &SearchOptions,
    is_cancelled: &dyn Fn() -> bool,
) -> Result<Vec<Match>, SearchError> {
    if options.text.is_empty() {
        return Err(SearchError::EmptyText);
    }
    let io_error = |error: std::io::Error| SearchError::Io {
        path: path.to_owned(),
        reason: error.to_string(),
    };
    let fold = |text: &str| {
        if options.ignore_case {
            text.to_lowercase()
        } else {
            text.to_owned()
        }
    };
    let wanted = fold(&options.text);
    let max_results = options.max_results.unwrap_or(u32::MAX) as usize;

    let mut matches = Vec::new();
    let lines = BufReader::new(File::open(path).map_err(io_error)?).lines();
    for (index, line) in lines.enumerate() {
        if is_cancelled() {
            return Err(SearchError::Cancelled);
        }
        if matches.len() == max_results {
            break;
        }
        let line = line.map_err(io_error)?;
        if fold(&line).contains(&wanted) {
            matches.push(Match {
                line_number: index as u32 + 1,
                line,
            });
        }
    }
    Ok(matches)
}
```

You call it from TypeScript like this:

```ts
import { searchFile, SearchOptions } from "my-native";

export async function findErrors(path: string): Promise<string[]> {
  const options = SearchOptions.create({ text: "error", ignoreCase: true });
  const matches = await searchFile(path, options);
  return matches.map(({ lineNumber, line }) => `${lineNumber}: ${line}`);
}
```

`searchFile` needs a path, and it rejects a `file://` URL, such as the `uri` of a file from Expo, with the error `Io`.
This function makes a path from the URL, so call `findErrors(toPath(file.uri))`:

```ts
export function toPath(pathOrUrl: string): string {
  const scheme = "file://";
  if (!pathOrUrl.startsWith(scheme)) return pathOrUrl;
  // A URL contains a space as %20.
  return decodeURIComponent(pathOrUrl.slice(scheme.length));
}
```

## Use a crate that exists

A crate is a Rust library.
You do not export a crate directly.
You write a function that calls it, and you export that function.

This example uses the crate `toml` to read the names in a TOML text.

1. In the directory `rust`, add the crate:

   ```sh
   cargo add toml@0.9
   ```

   For a crate in your own repository, give its path: `cargo add --path ../../../crates/my-crate`.

2. Create the file `rust/src/toml_keys.rs`:

```rust
#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum TomlError {
    #[error("line {line}: {reason}")]
    Invalid { line: u32, reason: String },
}

/// Returns the names at the top level of a TOML text.
#[uniffi::export]
pub async fn toml_keys(text: String) -> Result<Vec<String>, TomlError> {
    rn_ferrum::run(move |_| keys(&text)).await
}

fn keys(text: &str) -> Result<Vec<String>, TomlError> {
    let table: toml::Table = toml::from_str(text).map_err(|error| {
        let start = error.span().map_or(0, |span| span.start);
        let breaks = text.bytes().take(start).filter(|&b| b == b'\n').count();
        TomlError::Invalid {
            line: breaks as u32 + 1,
            reason: error.message().to_owned(),
        }
    })?;
    Ok(table.keys().cloned().collect())
}
```

3. In `rust/src/lib.rs`, add `mod toml_keys;` below the first line, which starts with `//!`.
   The file then starts like this:

```rust
//! The Rust code of my-native.

mod toml_keys;
```

4. Call the function from TypeScript:

```ts
import { TomlError, tomlKeys } from "my-native";

export async function describeToml(text: string): Promise<string> {
  try {
    const keys = await tomlKeys(text);
    return `Names: ${keys.join(", ")}`;
  } catch (error) {
    if (TomlError.Invalid.instanceOf(error)) {
      return `Line ${error.inner.line}: ${error.inner.reason}`;
    }
    throw error;
  }
}
```

5. In `test/native.test.mts`, add an import and a test, and run `npm run test`:

```ts
import { tomlKeys } from "../.ferrum/node/my_native.ts";
```

```ts
test("reads the names in a TOML text", async () => {
  assert.deepEqual(await tomlKeys("a = 1\n[b]\nc = 2\n"), ["a", "b"]);
});
```

6. Run `npm run build:ios`, and then `npm run build:android`.
7. [Install the new build](use-in-your-repo.md#5-install-a-new-build-of-your-module) in the app.

The types of a crate, such as `toml::Table`, do not go to TypeScript.
Convert them to your own records, enums and errors.
[Types](#types) lists what you can use.

`ferrum check-package` also checks a crate that you use by path.
After a change of that crate, run both builds again.

Before you choose a crate, check these things:

- **Systems.** The crate must support iOS and Android.
  A crate that uses windows, processes or files of a desktop system can compile and then fail.
- **C code.** A crate with C or C++ code needs a C compiler for each target.
  Xcode and the Android NDK have one, but some build scripts do not support phones.
  Look for a build dependency such as `cc` or `cmake`, and run both builds early.
- **Async runtime.** `rn_ferrum::run` is for blocking code.
  rn-ferrum does not start a runtime such as Tokio.
- **License.** The native library contains the crate.
  Put its license text in `THIRD_PARTY_NOTICES.md` if the license asks for that.
- **Size.** Each crate can make the library larger.
  Compare the size of the files in `android/src/main/jniLibs` before and after.
  Use `default-features = false` if you do not need all features of the crate.

## Slow work

JavaScript calls Rust on the JavaScript thread.
While Rust runs there, the app cannot run other JavaScript.
A plain `async fn` also runs there.

Put slow work in `rn_ferrum::run`.
This is a part of `search.rs`:

```rust
/// Finds the lines of a text file that contain a text.
#[uniffi::export]
pub async fn search_file(path: String, options: SearchOptions) -> Result<Vec<Match>, SearchError> {
    rn_ferrum::run(move |cancel| search(&path, &options, &|| cancel.is_cancelled())).await
}
```

`run` puts the work in a queue.
The module has a fixed number of background threads: one less than the number of processor cores, and at least one.
If all threads are busy, new work waits.
Do not wait for another `run` inside the work. All threads can wait for each other.

Put the logic in a function without UniFFI, such as `search`.
Then a Rust test can call it directly.

A panic in the work rejects the promise with an `Error` that contains the text of the panic.
The app does not stop.
Do not set `panic = "abort"` in `Cargo.toml`, because then a panic stops the app.

## Cancellation

A caller can pass an `AbortSignal` to each async function:

```ts
import { type Match, searchFile, SearchOptions } from "my-native";

let running: AbortController | undefined;

/** Stops the search that still runs, and starts a new one. */
export async function searchAgain(path: string, text: string): Promise<Match[] | undefined> {
  running?.abort();
  running = new AbortController();
  const { signal } = running;
  try {
    return await searchFile(path, SearchOptions.create({ text }), { signal });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") return undefined;
    throw error;
  }
}
```

After an abort, the promise rejects with an error whose `name` is `AbortError`.

An abort is best effort:

- Work that did not start never runs.
- Work that runs continues until it checks the token.
- Work that is almost complete can still complete, with its effects, such as a new file.

Rust cannot stop a thread from outside.
So check the token often in long work, and return when it reports `true`.
The loop in `search.rs` starts with this check:

```rust
        if is_cancelled() {
            return Err(SearchError::Cancelled);
        }
```

After an abort, nobody receives the return value.
Any value is correct there.

## Errors

Make an enum with one variant for each error that the caller can handle.
This is a part of `search.rs`:

```rust
#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum SearchError {
    #[error("the search text is empty")]
    EmptyText,
    #[error("cannot read {path}: {reason}")]
    Io { path: String, reason: String },
    #[error("cancelled")]
    Cancelled,
}
```

A function that returns `Err` throws in TypeScript.
An async function rejects.

In TypeScript, use `tag` to find the variant, and `inner` to read its fields:

```ts
import { SearchError, SearchError_Tags } from "my-native";

export function messageFor(error: unknown): string {
  if (error instanceof Error && SearchError.instanceOf(error)) {
    switch (error.tag) {
      case SearchError_Tags.EmptyText:
        return "Type a text to search for.";
      case SearchError_Tags.Io:
        return `Cannot read ${error.inner.path}: ${error.inner.reason}`;
      case SearchError_Tags.Cancelled:
        return "The search stopped.";
    }
  }
  return String(error);
}
```

Do not use `error.message`.
It contains only the name, such as `SearchError.EmptyText`.
The text in `#[error("…")]` does not go to JavaScript.
If the caller needs a text, put it in a field, such as `reason`.

If a Rust enum has the name `Error`, its name in TypeScript is `Exception`.

## Records and default values

A record is a struct that Rust and TypeScript copy.
This is a part of `search.rs`:

```rust
#[derive(uniffi::Record)]
pub struct SearchOptions {
    pub text: String,
    #[uniffi(default = false)]
    pub ignore_case: bool,
    #[uniffi(default = None)]
    pub max_results: Option<u32>,
}
```

In TypeScript, a record is a plain object.
`create` fills in the default values, such as `None` for `maxResults`:

```ts
import { searchFile, SearchOptions } from "my-native";

export async function findErrors(path: string): Promise<string[]> {
  const options = SearchOptions.create({ text: "error", ignoreCase: true });
  const matches = await searchFile(path, options);
  return matches.map(({ lineNumber, line }) => `${lineNumber}: ${line}`);
}
```

Names change from `snake_case` in Rust to `camelCase` in TypeScript.

## Enums and options

The variants of an enum can contain data.
This is a part of `edits.rs`:

```rust
#[derive(uniffi::Enum)]
pub enum Align {
    Left,
    Right,
}

#[derive(uniffi::Enum)]
pub enum Edit {
    Clear,
    Append { text: String },
    Pad { width: u32, align: Align },
}

/// Applies one edit to a text.
#[uniffi::export]
pub fn apply_edit(text: String, edit: Edit) -> String {
    match edit {
        Edit::Clear => String::new(),
        Edit::Append { text: end } => text + &end,
        Edit::Pad { width, align } => {
            // A limit, because JavaScript can send any number.
            let width = width.min(1_000) as usize;
            match align {
                Align::Left => format!("{text:<width$}"),
                Align::Right => format!("{text:>width$}"),
            }
        }
    }
}
```

If no variant has data, use `Align.Right`.
If one variant has data, use `new` for each variant, also for one without data:

```ts
import { Align, applyEdit, Edit } from "my-native";

export function edits(): string[] {
  return [
    applyEdit("one", new Edit.Append({ text: " two" })),
    applyEdit("one", new Edit.Pad({ width: 6, align: Align.Right })),
    applyEdit("one", new Edit.Clear()),
  ];
}
```

`Option` is a value or `undefined`, not `null`.
This is a part of `edits.rs`:

```rust
/// The first word in a text, or `None` if the text has no words.
#[uniffi::export]
pub fn first_word(text: String) -> Option<String> {
    text.split_whitespace().next().map(str::to_owned)
}
```

## Types

| Rust | TypeScript |
| --- | --- |
| `u8`, `i8`, `u16`, `i16`, `u32`, `i32`, `f32`, `f64` | `number` |
| `u64`, `i64` | `bigint` |
| `bool` | `boolean` |
| `String` | `string` |
| `rn_ferrum::Bytes`, `Vec<u8>` | `ArrayBuffer`. Use `Bytes`, see [Bytes or file paths](#bytes-or-file-paths). |
| `Vec<T>` | `Array<T>` |
| `HashMap<K, V>` | `Map<K, V>` |
| `Option<T>` | `T \| undefined` |
| `Result<T, E>` | `T`. An error throws, or rejects in an async function. |
| `SystemTime` | `Date` |
| `Duration` | `number`, in milliseconds |
| `#[derive(uniffi::Record)]` | a plain object |
| `#[derive(uniffi::Enum)]` | an enum, or classes if a variant has data |
| `#[derive(uniffi::Object)]` | a class |
| `Box<dyn Listener>` | an object with the methods of the trait |

You cannot pass a `Promise` as an argument.
Wait for it first, and pass the result.

The [UniFFI manual](https://mozilla.github.io/uniffi-rs/) explains more attributes.
rn-ferrum uses UniFFI 0.31.

## Numbers

The generated code does not check that a number fits its Rust type.
It also removes fractions, so 1.9 becomes 1.

A number that is too large or negative becomes a different number.
Which number depends on the place.

- **In a record, an `Option`, a `Vec` or a field of an enum,** the number wraps.
  257 as a `u8` becomes 1, and -1 as a `u32` becomes 4294967295.
  4294967297 as a `u32` becomes 1, so a range check in Rust accepts it.
- **As a direct argument in Node,** -1 becomes 0, and a large number becomes the largest `u32`.
- **As a direct argument in an app,** the result is not defined, because different code converts it.

Do not depend on any of these results.

- Use `u32` or a wider type for each number from JavaScript, not `u8` or `u16`.
- Check the range in Rust.
- If Rust must find each wrong number, use `f64`. It holds each number of JavaScript.

This is the file `volume.rs`:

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

```ts
import { checkedVolume } from "my-native";

export function volumeOrDefault(input: number): number {
  try {
    return checkedVolume(input);
  } catch {
    return 50;
  }
}
```

## Bytes or file paths

A `Bytes` argument is an `ArrayBuffer` in TypeScript.
In Rust, use `Bytes` as a `&[u8]`. `.into()` changes a `Vec<u8>` to `Bytes` and back, without a copy.
You can also return `Bytes`, and use it in a record.

This is the file `sum_bytes.rs`:

```rust
use rn_ferrum::Bytes;

/// Adds all bytes. The generated code copies `data` before this function starts.
#[uniffi::export]
pub async fn sum_bytes(data: Bytes) -> u64 {
    rn_ferrum::run(move |_| data.iter().map(|&byte| u64::from(byte)).sum()).await
}
```

The generated code copies the bytes on the JavaScript thread, also for an async function.
`rn_ferrum::run` cannot prevent this.
`Vec<u8>` is an `ArrayBuffer` in TypeScript too, but UniFFI copies it one byte at a time.
`Bytes` copies all bytes at once.
This table shows how long the call of `sum_bytes` blocked JavaScript with each type:

| Size | `Bytes` | `Vec<u8>` |
| --- | --- | --- |
| 1 MB | 0.1 ms | 1 ms |
| 5 MB | 0.2 ms | 4 ms |
| 12 MB | 0.5 ms | 10 ms |
| 50 MB | 2 ms | 41 ms |

These are medians of 15 calls in Node 24 on a Mac with an M4 Pro processor.
They are not measurements of a phone, and an app uses different code for the copy.
Bytes that Rust returns need a copy too, which the table does not include.

- For data that is already in a file, pass the path. Then nothing is copied to JavaScript.
- For small data, bytes are simpler.
- Pass encoded data, such as a JPEG, and not decoded pixels.

A path that comes from JavaScript can be a `file://` URL.
The file functions of Rust do not read URLs, so convert it.
`toPath` in [A complete example](#a-complete-example) does this in TypeScript.
`to_path` in [`modules/image`](../modules/image/rust/src/) does it in Rust.

## Objects

Use an object to keep data in Rust between calls.
This is the file `word_list.rs`:

```rust
use std::sync::{Mutex, MutexGuard, PoisonError};

#[derive(uniffi::Object)]
pub struct WordList {
    words: Mutex<Vec<String>>,
}

#[uniffi::export]
impl WordList {
    #[uniffi::constructor]
    pub fn new() -> Self {
        Self {
            words: Mutex::new(Vec::new()),
        }
    }

    pub fn add(&self, word: String) {
        self.lock().push(word);
    }

    pub fn words(&self) -> Vec<String> {
        self.lock().clone()
    }

    /// Calls the listener one time for each word.
    pub async fn visit(&self, listener: Box<dyn WordListener>) {
        // A copy. The lock is free again before the first call into JavaScript.
        let words = self.words();
        rn_ferrum::run(move |cancel| {
            for word in words {
                if cancel.is_cancelled() {
                    return;
                }
                listener.on_word(word);
            }
        })
        .await
    }
}

// Not exported.
impl WordList {
    fn lock(&self) -> MutexGuard<'_, Vec<String>> {
        // A panic in another call does not make the list useless.
        self.words.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

// Clippy wants it for each `new` without arguments. It is not exported.
impl Default for WordList {
    fn default() -> Self {
        Self::new()
    }
}

#[uniffi::export(callback_interface)]
pub trait WordListener: Send + Sync {
    fn on_word(&self, word: String);
}
```

Methods receive `&self`, because more than one thread can use the object.
So data that changes needs a `Mutex` or an atomic type.

This file uses the object, and also the callback of the [next section](#callbacks):

```ts
import { WordList, type WordListener } from "my-native";

export function sortedWords(words: string[]): string[] {
  const list = new WordList();
  try {
    for (const word of words) list.add(word);
    return list.words().sort();
  } finally {
    // Frees the Rust object now, not when the garbage collector finds it.
    list.uniffiDestroy();
  }
}

export async function visitedWords(list: WordList): Promise<string[]> {
  const visited: string[] = [];
  const listener: WordListener = {
    onWord(word) {
      visited.push(word);
    },
  };
  await list.visit(listener);
  return visited;
}
```

The garbage collector of JavaScript also frees the Rust object, but you do not know when.
It does not know how much memory the Rust object uses.
Call `uniffiDestroy` if the object holds much memory or an open file.
Do not use the object after that call.

## Callbacks

A trait lets Rust call JavaScript.
This is a part of `word_list.rs`:

```rust
#[uniffi::export(callback_interface)]
pub trait WordListener: Send + Sync {
    fn on_word(&self, word: String);
}
```

In TypeScript, the listener is an object with the method `onWord`.
`visitedWords` in the file above shows it.

JavaScript always runs on its own thread.
A call from a background thread blocks that thread until JavaScript returns.

**Hold no lock while you call JavaScript.**
The listener can call the same object again.
Then JavaScript waits for the lock, Rust waits for JavaScript, and the app stops.
Copy the data first, as `visit` in `word_list.rs` does:

```rust
    /// Calls the listener one time for each word.
    pub async fn visit(&self, listener: Box<dyn WordListener>) {
        // A copy. The lock is free again before the first call into JavaScript.
        let words = self.words();
        rn_ferrum::run(move |cancel| {
            for word in words {
                if cancel.is_cancelled() {
                    return;
                }
                listener.on_word(word);
            }
        })
        .await
    }
```

Do not call JavaScript for each small step, such as each byte.
Call it for each part of the work that the user can see.

If the listener throws, Rust panics, and the promise of `visit` rejects.

The tests of callbacks and objects run in Node.
We also ran them in apps with and without Expo, on an iOS simulator and an Android emulator, but not on a phone.

## Privacy manifest for iOS

Apple has a list of functions that can identify a device, the [required reason APIs](https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api).
Each framework that uses one must contain a file with the reason, `PrivacyInfo.xcprivacy`.
The file of the app does not count for the framework.

The Rust standard library uses `fstat`, which is on the list, so each module needs the file.
`ferrum create` writes it beside `package.json`, and `npm run build:ios` copies it to the framework.
It contains the reason `C617.1`: the code reads metadata of files in the directories of the app.
That is our reading of the text of Apple. Apple did not confirm it.

Before you publish, check these things:

1. Look for functions of the list in your library. Use the name of your module in the path:

   ```sh
   nm -arch all -u ios/my_native.xcframework/*/my_native.framework/my_native | grep -E 'stat|getattrlist|mach_absolute_time|NSUserDefaults|UITextInputMode'
   ```

2. Compare the result with the list of Apple, and add each category that is missing.

   | Function | Category | Example of a reason |
   | --- | --- | --- |
   | `stat`, `fstat`, `lstat`, `getattrlist` | `NSPrivacyAccessedAPICategoryFileTimestamp` | `C617.1` for files of the app, `3B52.1` for files that the user chose |
   | `mach_absolute_time` | `NSPrivacyAccessedAPICategorySystemBootTime` | `35F9.1` to measure time in the app |
   | `statfs`, `statvfs` | `NSPrivacyAccessedAPICategoryDiskSpace` | `E174.1` to check the free space before a write |

3. Use only a reason that is true for your code. Apple describes [each reason](https://developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacyaccessedapitypes/nsprivacyaccessedapitypereasons).
4. If your code sends data of the user to a server, add the type of the data to `NSPrivacyCollectedDataTypes`.
5. Run `plutil -lint PrivacyInfo.xcprivacy`, and then `npm run build:ios`.

## Tests

Use two types of tests:

- **Rust tests** for the logic. They are the fastest.
- **Node tests** in `test/` for the TypeScript API: names, types, errors and cancellation.

`npm run test` runs both.
The Node tests use the same Rust code, but not the same connection to JavaScript as an app.
So also call each function one time in an app on iOS and on Android.

The Node tests must import `index.ts` from `.ferrum/node`, as the created test does:

```ts
import "../.ferrum/node/index.ts";
```

This file prepares the library for callbacks and compares checksums.
Without it, the first callback stops the test process.

## Rules

1. Use `rn_ferrum::run` for slow work.
   Do not wait for another `run` inside the work. All threads can wait for each other.
2. Check each number from JavaScript in Rust.
3. Pass a path or encoded bytes, not decoded data.
4. Check the token often in long work.
5. Hold no lock while you call JavaScript.
6. Return typed errors with fields. Use a panic only for a defect in your code.
7. Limit the memory that one call can use. An app that uses too much memory stops.
8. Run both builds after each change of the Rust code, also after a change of a comment.
   The documentation comment of an exported function is part of its checksum.
9. For iOS, check that `PrivacyInfo.xcprivacy` is true for your code.
10. Do not use `env!` or a build script to put a path of your computer in the library.
