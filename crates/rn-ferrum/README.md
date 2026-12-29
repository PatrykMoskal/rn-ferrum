# rn-ferrum

This crate runs slow Rust work on background threads, for React Native modules written in Rust.
It also passes large data between JavaScript and Rust.
It is a part of [rn-ferrum](https://github.com/PatrykMoskal/rn-ferrum).

- `run` does the work on a background thread and returns a future.
- `CancelToken` tells the work that nobody waits for the result any more.
- `Bytes` is an `ArrayBuffer` in TypeScript. It is much faster than `Vec<u8>` for large data.

```rust
use rn_ferrum::Bytes;

/// Adds all bytes. The generated code copies `data` before this function starts.
#[uniffi::export]
pub async fn sum_bytes(data: Bytes) -> u64 {
    rn_ferrum::run(move |_| data.iter().map(|&byte| u64::from(byte)).sum()).await
}
```

A panic in the work continues in the caller.
Do not wait for another `run` inside the work. All threads can wait for each other.

The command line tool `ferrum` creates a module that uses this crate.
The [guides](https://github.com/PatrykMoskal/rn-ferrum/tree/master/guide) explain the tool and the crate.

## License

This crate has the MIT license. See `LICENSE`.
