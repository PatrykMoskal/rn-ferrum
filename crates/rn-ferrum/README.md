# rn-ferrum

This crate runs slow Rust work on background threads, for React Native modules written in Rust.
It is a part of [rn-ferrum](https://github.com/PatrykMoskal/rn-ferrum).

- `run` does the work on a background thread and returns a future.
- `CancelToken` tells the work that nobody waits for the result any more.

```rust
/// Adds all bytes. The generated code copies `data` before this function starts.
#[uniffi::export]
pub async fn sum_bytes(data: Vec<u8>) -> u64 {
    rn_ferrum::run(move |_| data.iter().map(|&byte| u64::from(byte)).sum()).await
}
```

A panic in the work continues in the caller.
Do not wait for another `run` inside the work. All threads can wait for each other.

The command line tool `ferrum` creates a module that uses this crate.
The [guides](https://github.com/PatrykMoskal/rn-ferrum/tree/master/guide) explain the tool and the crate.

## License

This crate has the MIT license. See `LICENSE`.
