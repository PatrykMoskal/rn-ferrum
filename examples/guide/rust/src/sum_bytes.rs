use rn_ferrum::Bytes;

/// Adds all bytes. The generated code copies `data` before this function starts.
#[uniffi::export]
pub async fn sum_bytes(data: Bytes) -> u64 {
    rn_ferrum::run(move |_| data.iter().map(|&byte| u64::from(byte)).sum()).await
}
