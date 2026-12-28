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
