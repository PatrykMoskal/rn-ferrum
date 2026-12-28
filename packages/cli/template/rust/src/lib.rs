//! The Rust code of {{name}}.

uniffi::setup_scaffolding!();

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
