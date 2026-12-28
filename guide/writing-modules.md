# Write modules

This guide shows how to write the Rust code of a module and how to call it from TypeScript.
Make a module first: see [Your first module](first-module.md).

The complete code is in [`examples/guide`](../examples/guide/rust/src/lib.rs).
`bun run check` tests it in Node.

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
- [Tests](#tests)
- [Rules](#rules)

## Slow work

JavaScript calls Rust on the JavaScript thread.
While Rust runs there, the app cannot run other JavaScript.
A plain `async fn` also runs there.

Put slow work in `rn_ferrum::run`:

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

Put the logic in a function without UniFFI, such as `search`.
Then a Rust test can call it directly.

A panic in the work rejects the promise with an `Error` that contains the text of the panic.
The app does not stop.
Do not set `panic = "abort"` in `Cargo.toml`, because then a panic stops the app.

## Cancellation

A caller can pass an `AbortSignal` to each async function:

```ts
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
So check the token often in long work, and return when it reports `true`:

```rust
    for (index, line) in lines.enumerate() {
        if is_cancelled() {
            return Err(SearchError::Cancelled);
        }
```

After an abort, nobody receives the return value.
Any value is correct there.

## Errors

Make an enum with one variant for each error that the caller can handle:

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

A record is a struct that Rust and TypeScript copy:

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
`create` fills in the default values:

```ts
export async function findErrors(path: string): Promise<string[]> {
  const options = SearchOptions.create({ text: "error", ignoreCase: true });
  const matches = await searchFile(path, options);
  return matches.map(({ lineNumber, line }) => `${lineNumber}: ${line}`);
}
```

Names change from `snake_case` in Rust to `camelCase` in TypeScript.

## Enums and options

The variants of an enum can contain data:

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
```

If no variant has data, use `Align.Right`.
If one variant has data, use `new` for each variant, also for one without data:

```ts
export function edits(): string[] {
  return [
    applyEdit("one", new Edit.Append({ text: " two" })),
    applyEdit("one", new Edit.Pad({ width: 6, align: Align.Right })),
    applyEdit("one", new Edit.Clear()),
  ];
}
```

`Option` is a value or `undefined`, not `null`:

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
| `Vec<u8>` | `ArrayBuffer` |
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
In a record, it wraps: 257 as a `u8` becomes 1, and -1 as a `u32` becomes 4294967295.
As a direct argument in Node, -1 becomes 0, and a large number becomes the largest `u32`.
In an app, different code converts direct arguments, and its result is not defined.
Do not depend on any of these results.

- Use `u32` or a wider type for each number from JavaScript, not `u8` or `u16`.
- Check the range in Rust.
- If Rust must find each wrong number, use `f64`. It holds each number of JavaScript:

```rust
/// `f64` holds each number of JavaScript, so Rust sees what the caller sent.
#[uniffi::export]
pub fn checked_volume(volume: f64) -> Result<u32, VolumeError> {
    if !(0.0..=100.0).contains(&volume) || volume.fract() != 0.0 {
        return Err(VolumeError::OutOfRange);
    }
    Ok(volume as u32)
}
```

## Bytes or file paths

A `Vec<u8>` argument is an `ArrayBuffer` in TypeScript:

```rust
/// Adds all bytes. The generated code copies `data` before this function starts.
#[uniffi::export]
pub async fn sum_bytes(data: Vec<u8>) -> u64 {
    rn_ferrum::run(move |_| data.iter().map(|&byte| u64::from(byte)).sum()).await
}
```

The generated code copies the bytes on the JavaScript thread, also for an async function.
`rn_ferrum::run` cannot prevent this.
This table shows how long the call of `sum_bytes` blocked JavaScript:

| Size | Time |
| --- | --- |
| 1 MB | 1 ms |
| 5 MB | 4 ms |
| 12 MB | 10 ms |
| 50 MB | 41 ms |

These are medians of 15 calls in Node 24 on a Mac with an M4 Pro processor.
They are not measurements of a phone, and an app uses different code for the copy.
Bytes that Rust returns need a copy too, which the table does not include.

- For data that is already in a file, pass the path. Then nothing is copied to JavaScript.
- For small data, bytes are simpler.
- Pass encoded data, such as a JPEG, and not decoded pixels.

A path that comes from JavaScript can be a `file://` URL.
Rust does not read URLs, so convert it.
`to_path` in [`modules/image`](../modules/image/rust/src/) is an example.

## Objects

Use an object to keep data in Rust between calls:

```rust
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
```

Methods receive `&self`, because more than one thread can use the object.
So data that changes needs a `Mutex` or an atomic type.

```ts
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
```

The garbage collector of JavaScript also frees the Rust object, but you do not know when.
It does not know how much memory the Rust object uses.
Call `uniffiDestroy` if the object holds much memory or an open file.
Do not use the object after that call.

## Callbacks

A trait lets Rust call JavaScript:

```rust
#[uniffi::export(callback_interface)]
pub trait WordListener: Send + Sync {
    fn on_word(&self, word: String);
}
```

```ts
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

JavaScript always runs on its own thread.
A call from a background thread blocks that thread until JavaScript returns.

**Hold no lock while you call JavaScript.**
The listener can call the same object again.
Then JavaScript waits for the lock, Rust waits for JavaScript, and the app stops.
Copy the data first:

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

The tests of callbacks and objects ran in Node.
Nobody has tested them in an app yet.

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
2. Check each number from JavaScript in Rust.
3. Pass a path or encoded bytes, not decoded data.
4. Check the token often in long work.
5. Hold no lock while you call JavaScript.
6. Return typed errors with fields. Use a panic only for a defect in your code.
7. Limit the memory that one call can use. An app that uses too much memory stops.
8. Run both builds after each change of the Rust code, also after a change of a comment.
   The documentation comment of an exported function is part of its checksum.
9. Do not use `env!` or a build script to put a path of your computer in the library.
