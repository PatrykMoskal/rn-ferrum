//! Resizes JPEG and PNG images off the JavaScript thread.

mod resize;
mod source;

use resize::resize;
use source::{to_path, write_atomic};

uniffi::setup_scaffolding!();

#[derive(uniffi::Enum)]
pub enum OutputFormat {
    Jpeg,
    Png,
}

#[derive(uniffi::Record)]
pub struct ResizeOptions {
    pub max_width: u32,
    pub max_height: u32,
    pub format: OutputFormat,
    /// JPEG quality, 1 to 100. PNG output ignores it.
    // Wider than needed: the generated converter wraps a number that does not
    // fit, so `u8` would turn 257 into 1 before the range check.
    pub quality: u32,
}

#[derive(uniffi::Record)]
pub struct ResizedImage {
    pub data: Vec<u8>,
    pub width: u32,
    pub height: u32,
}

#[derive(uniffi::Record)]
pub struct ImageSize {
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum ImageError {
    #[error("invalid options: {reason}")]
    InvalidOptions { reason: String },
    #[error("unsupported image format")]
    UnsupportedFormat,
    #[error("image is too large")]
    TooLarge,
    #[error("failed to decode the image: {reason}")]
    Decode { reason: String },
    #[error("failed to encode the image: {reason}")]
    Encode { reason: String },
    #[error("file access failed: {reason}")]
    Io { reason: String },
    #[error("cancelled")]
    Cancelled,
}

/// Fits an image into the box in `options`. It never enlarges the image.
#[uniffi::export]
pub async fn resize_image(
    data: Vec<u8>,
    options: ResizeOptions,
) -> Result<ResizedImage, ImageError> {
    rn_ferrum::run(move |cancel| resize(&data, &options, &cancel)).await
}

/// Like [`resize_image`], for files. `input` and `output` are paths or
/// `file://` URLs, and can name the same file.
#[uniffi::export]
pub async fn resize_image_file(
    input: String,
    output: String,
    options: ResizeOptions,
) -> Result<ImageSize, ImageError> {
    rn_ferrum::run(move |cancel| {
        let output = to_path(&output)?;
        let data = std::fs::read(to_path(&input)?)?;
        let image = resize(&data, &options, &cancel)?;
        // A caller that gave up must not find its output replaced.
        if cancel.is_cancelled() {
            return Err(ImageError::Cancelled);
        }
        write_atomic(&output, &image.data)?;
        Ok(ImageSize {
            width: image.width,
            height: image.height,
        })
    })
    .await
}
