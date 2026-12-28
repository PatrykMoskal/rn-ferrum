//! The Rust code of my-native.

mod toml_keys;

// The Rust code of the guides. `bun run check` compiles and tests it, and
// checks that each Rust example in the guides is in one of these files.
mod edits;
mod received;
mod search;
mod sum_bytes;
mod volume;
mod word_list;

uniffi::setup_scaffolding!();

// The code that `ferrum create` writes.

/// The largest `limit` that [`count_primes`] accepts.
const MAX_LIMIT: u32 = 50_000_000;

#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum PrimeError {
    #[error("the limit is larger than {max}")]
    LimitTooLarge { max: u32 },
}

/// Counts the prime numbers from 2 to `limit`.
// Check ranges here, in Rust. The generated code changes a number that does not
// fit its type, and does not report it.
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

// The function that guide/first-module.md adds.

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
