uniffi::setup_scaffolding!();

#[uniffi::export]
pub fn add(a: u32, b: u32) -> u32 {
    a + b
}

/// Panics on a background thread for `0`, and on the calling thread for `1`.
#[uniffi::export]
pub async fn panic_below_two(number: u32) -> u32 {
    let number = rn_ferrum::run(move |_| {
        assert!(number != 0, "panic on the pool");
        number
    })
    .await;
    assert!(number != 1, "panic in the future");
    number
}
