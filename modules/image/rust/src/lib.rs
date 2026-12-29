//! Resizes JPEG and PNG images off the JavaScript thread.

mod header;
mod memory;
mod resize;
mod source;

use header::{check_input_length, Header};
use memory::MEMORY;
use resize::{check_options, peak_memory, resize, stop_if};
use rn_ferrum::Bytes;
use source::{open_regular_file, to_path, write_atomic};
use std::io::{BufReader, Cursor, Read, Seek};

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
    pub data: Bytes,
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
///
/// All calls share a memory budget. A call that waits for memory delays the
/// calls after it. The budget does not include `data` of calls that wait, or
/// finished results. So do not start many calls with large `data` at one time.
#[uniffi::export]
pub async fn resize_image(data: Bytes, options: ResizeOptions) -> Result<ResizedImage, ImageError> {
    rn_ferrum::run(move |cancel| resize_data(&data, &options, &|| cancel.is_cancelled())).await
}

/// Like [`resize_image`], for files. `input` and `output` are paths or
/// `file://` URLs, and can name the same file.
///
/// An abort is best effort: a call that is aborted at the last moment can still
/// replace the output.
///
/// `input` must be a regular file. If `output` is a symbolic link, a regular
/// file replaces the link, and the file it points to does not change.
#[uniffi::export]
pub async fn resize_image_file(
    input: String,
    output: String,
    options: ResizeOptions,
) -> Result<ImageSize, ImageError> {
    rn_ferrum::run(move |cancel| resize_file(&input, &output, &options, &|| cancel.is_cancelled()))
        .await
}

fn resize_data(
    data: &[u8],
    options: &ResizeOptions,
    is_cancelled: &dyn Fn() -> bool,
) -> Result<ResizedImage, ImageError> {
    check_options(options)?;
    let length = data.len() as u64;
    check_input_length(length)?;
    let header = Header::read(Cursor::new(data))?;
    let _memory = MEMORY.reserve(length + peak_memory(&header, options), is_cancelled)?;
    resize(data, &header, options, is_cancelled)
}

fn resize_file(
    input: &str,
    output: &str,
    options: &ResizeOptions,
    is_cancelled: &dyn Fn() -> bool,
) -> Result<ImageSize, ImageError> {
    check_options(options)?;
    let output = to_path(output)?;
    let file = open_regular_file(&to_path(input)?)?;
    let length = file.metadata()?.len();
    check_input_length(length)?;

    // Only the header is read before the job has its memory, so waiting jobs
    // do not hold their files in memory.
    let header = Header::read(BufReader::new(&file))?;
    let _memory = MEMORY.reserve(length + peak_memory(&header, options), is_cancelled)?;
    let mut data = Vec::with_capacity(length as usize);
    (&file).rewind()?;
    (&file).take(length).read_to_end(&mut data)?;
    // The size check and the reservation are valid only for this header.
    if Header::read(Cursor::new(&data))? != header {
        return Err(ImageError::Io {
            reason: "the input file changed during the call".to_owned(),
        });
    }

    let image = resize(&data, &header, options, is_cancelled)?;
    // A caller that gave up must not find its output replaced.
    stop_if(is_cancelled())?;
    write_atomic(&output, &image.data)?;
    Ok(ImageSize {
        width: image.width,
        height: image.height,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;
    use std::time::{Duration, Instant};

    const OPTIONS: ResizeOptions = ResizeOptions {
        max_width: 10,
        max_height: 10,
        format: OutputFormat::Png,
        quality: 80,
    };

    fn png(side: u32) -> Vec<u8> {
        let mut data = Cursor::new(Vec::new());
        image::RgbImage::new(side, side)
            .write_to(&mut data, image::ImageFormat::Png)
            .unwrap();
        data.into_inner()
    }

    /// Cancels `job` at its first check, then at its second one, and so on.
    /// Returns the number of checks in a job that is not cancelled.
    fn cancel_at_each_check<T>(
        job: impl Fn(&dyn Fn() -> bool) -> Result<T, ImageError>,
        after_cancel: impl Fn(),
    ) -> u32 {
        for allowed in 0.. {
            let checks = Cell::new(0);
            let result = job(&|| {
                checks.set(checks.get() + 1);
                checks.get() > allowed
            });
            match result {
                Ok(_) => return checks.get(),
                Err(error) => assert!(matches!(error, ImageError::Cancelled), "{error}"),
            }
            after_cancel();
        }
        unreachable!()
    }

    #[test]
    fn memory_is_returned_after_a_decode_error() {
        let mut data = png(20);
        // The header is good and the pixels are damaged.
        let pixels = data.windows(4).position(|w| w == b"IDAT").unwrap();
        data.truncate(pixels + 8);
        let result = resize_data(&data, &OPTIONS, &|| false);
        assert!(matches!(result, Err(ImageError::Decode { .. })));

        // Other tests can use the budget at this moment. Only look at it: a
        // reservation here would make them wait, and they count their checks.
        let start = Instant::now();
        while MEMORY.reserved() != 0 {
            assert!(start.elapsed() < Duration::from_secs(10));
            std::thread::yield_now();
        }
    }

    #[test]
    fn cancel_between_stages_returns_cancelled() {
        let data = png(20);
        let job = |is_cancelled: &dyn Fn() -> bool| resize_data(&data, &OPTIONS, is_cancelled);
        // Before the decode, before the resize and before the encode.
        assert_eq!(cancel_at_each_check(job, || ()), 3);
    }

    #[test]
    fn cancelled_file_call_keeps_the_output() {
        let dir = tempfile::tempdir().unwrap();
        let (input, output) = (dir.path().join("in.png"), dir.path().join("out.png"));
        std::fs::write(&input, png(20)).unwrap();
        std::fs::write(&output, b"old").unwrap();
        let job = |is_cancelled: &dyn Fn() -> bool| {
            let (input, output) = (input.to_str().unwrap(), output.to_str().unwrap());
            resize_file(input, output, &OPTIONS, is_cancelled)
        };
        let check_files = || {
            assert_eq!(std::fs::read(&output).unwrap(), b"old");
            // No temporary file is left.
            assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 2);
        };
        // The same checks, and one before the write.
        assert_eq!(cancel_at_each_check(job, check_files), 4);
        assert_ne!(std::fs::read(&output).unwrap(), b"old");
    }

    /// Otherwise a small header could reserve memory for a huge image.
    #[test]
    fn file_that_changes_after_the_header_was_read_is_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let (input, output) = (dir.path().join("in.png"), dir.path().join("out.png"));
        std::fs::write(&input, png(20)).unwrap();
        // The first check for a cancel is between the header and the pixels.
        let change_file = || {
            std::fs::write(&input, png(30)).unwrap();
            false
        };
        let (input, output) = (input.to_str().unwrap(), output.to_str().unwrap());
        let result = resize_file(input, output, &OPTIONS, &change_file);
        assert!(matches!(result, Err(ImageError::Io { .. })));
    }
}
