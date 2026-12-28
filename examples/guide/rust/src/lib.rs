//! The Rust code of the guides. `bun run check` compiles and tests it, and
//! checks that each Rust example in the guides is in this file.

use std::fs::File;
use std::io::{BufRead, BufReader};
use std::sync::{Mutex, MutexGuard, PoisonError};

uniffi::setup_scaffolding!();

// --- The code that `ferrum create` writes ---

/// The largest `limit` that [`count_primes`] accepts.
const MAX_LIMIT: u32 = 50_000_000;

#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum PrimeError {
    #[error("the limit is larger than {max}")]
    LimitTooLarge { max: u32 },
}

/// Counts the prime numbers from 2 to `limit`.
// `limit` is wider than a small range needs: the generated converter wraps a
// number that does not fit its type. Check ranges here, in Rust.
#[uniffi::export]
pub async fn count_primes(limit: u32) -> Result<u32, PrimeError> {
    if limit > MAX_LIMIT {
        return Err(PrimeError::LimitTooLarge { max: MAX_LIMIT });
    }
    // Slow work runs on a background thread, not on the JavaScript thread.
    let count = rn_ferrum::run(move |cancel| {
        let mut count = 0;
        for number in 2..=limit {
            // The caller aborted. Nobody reads the result, so stop.
            if number.is_multiple_of(4096) && cancel.is_cancelled() {
                break;
            }
            count += u32::from(is_prime(number));
        }
        count
    })
    .await;
    Ok(count)
}

/// Trial division. `number` must be 2 or more.
fn is_prime(number: u32) -> bool {
    if number.is_multiple_of(2) {
        return number == 2;
    }
    (3..=number.isqrt())
        .step_by(2)
        .all(|divisor| !number.is_multiple_of(divisor))
}

// --- guide/first-module.md ---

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

// --- guide/writing-modules.md: slow work, records, errors ---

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

// --- guide/writing-modules.md: enums and options ---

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

/// The first word in a text, or `None` if the text has no words.
#[uniffi::export]
pub fn first_word(text: String) -> Option<String> {
    text.split_whitespace().next().map(str::to_owned)
}

// --- guide/writing-modules.md: numbers ---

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

/// Shows what arrives in Rust. Only for the tests of the guides.
#[uniffi::export]
pub fn received(number: u32) -> u32 {
    number
}

/// Only for the tests of the guides.
#[derive(uniffi::Record)]
pub struct Received {
    pub small: u8,
    pub number: u32,
}

/// Shows what arrives in Rust in a record. Only for the tests of the guides.
#[uniffi::export]
pub fn received_in_record(value: Received) -> Received {
    value
}

// --- guide/writing-modules.md: bytes ---

/// Adds all bytes. The generated code copies `data` before this function starts.
#[uniffi::export]
pub async fn sum_bytes(data: Vec<u8>) -> u64 {
    rn_ferrum::run(move |_| data.iter().map(|&byte| u64::from(byte)).sum()).await
}

// --- guide/writing-modules.md: objects ---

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

// --- guide/writing-modules.md: callbacks ---

#[uniffi::export(callback_interface)]
pub trait WordListener: Send + Sync {
    fn on_word(&self, word: String);
}
