//! Reads what an image file declares, before its pixels are decoded.

use crate::ImageError;
use image::codecs::png::PngDecoder;
use image::metadata::Orientation;
use image::{ColorType, ImageDecoder, ImageFormat, ImageReader, Limits};
use std::fmt::Display;
use std::io::{BufRead, Seek};
use zune_jpeg::zune_core::bytestream::ZByteReaderTrait;
use zune_jpeg::zune_core::{colorspace::ColorSpace, options::DecoderOptions};
use zune_jpeg::JpegDecoder;

/// The largest buffer for the pixels of one image.
const MAX_ALLOC: u64 = 256 * 1024 * 1024;

/// The largest input file.
///
/// Compression makes pixels smaller, and even a PNG without compression adds
/// less than 1%. So an image within `MAX_ALLOC` can only pass this limit with
/// more than 60 MiB of other data, such as a video after the end of a photo.
const MAX_INPUT: u64 = MAX_ALLOC + 64 * 1024 * 1024;

#[derive(PartialEq)]
pub struct Header {
    pub format: ImageFormat,
    pub width: u32,
    pub height: u32,
    /// The channels of the decoded pixels: 3 for RGB8, 4 for RGBA8.
    pub channels: u64,
    /// The memory in bytes that the decoder needs, with the decoded pixels.
    pub decoding: u64,
    pub orientation: Orientation,
    /// A profile that describes RGB pixels.
    pub icc_profile: Option<Vec<u8>>,
}

impl Header {
    /// Rejects an image that is not a JPEG or PNG, or that is too large.
    pub fn read(mut input: impl BufRead + Seek) -> Result<Self, ImageError> {
        let format = ImageReader::new(&mut input).with_guessed_format()?.format();
        let mut header = match format {
            Some(ImageFormat::Jpeg) => read_jpeg(input),
            Some(ImageFormat::Png) => read_png(input),
            _ => Err(ImageError::UnsupportedFormat),
        }?;
        header.icc_profile = header.icc_profile.filter(|profile| describes_rgb(profile));
        Ok(header)
    }

    /// The size of the decoded pixels in bytes.
    pub fn pixels(&self) -> u64 {
        u64::from(self.width) * u64::from(self.height) * self.channels
    }
}

/// Rejects an input that is too large, before it is read into memory.
pub fn check_input_length(bytes: u64) -> Result<(), ImageError> {
    if bytes > MAX_INPUT {
        return Err(ImageError::TooLarge);
    }
    Ok(())
}

/// The `image` decoder returns a truncated JPEG without an error, and it cannot
/// be made strict. So use its JPEG library directly, in strict mode.
/// Check the header before you decode the pixels: this decoder has no limit.
pub fn jpeg_decoder<T: ZByteReaderTrait>(input: T) -> JpegDecoder<T> {
    let options = DecoderOptions::default()
        .set_strict_mode(true)
        .set_max_width(usize::MAX)
        .set_max_height(usize::MAX)
        .jpeg_set_out_colorspace(ColorSpace::RGB);
    JpegDecoder::new_with_options(input, options)
}

pub fn png_decoder<R: BufRead + Seek>(input: R) -> Result<PngDecoder<R>, ImageError> {
    let mut limits = Limits::default();
    limits.max_alloc = Some(MAX_ALLOC);
    PngDecoder::with_limits(input, limits).map_err(png_error)
}

pub fn decode_error(error: impl Display) -> ImageError {
    ImageError::Decode {
        reason: error.to_string(),
    }
}

pub fn png_error(error: image::ImageError) -> ImageError {
    match error {
        image::ImageError::Limits(_) => ImageError::TooLarge,
        other => decode_error(other),
    }
}

fn read_jpeg(input: impl BufRead + Seek) -> Result<Header, ImageError> {
    let mut decoder = jpeg_decoder(input);
    decoder.decode_headers().map_err(decode_error)?;
    let info = decoder
        .info()
        .ok_or_else(|| decode_error("the image has no header"))?;
    let (width, height) = (info.width.into(), info.height.into());
    let pixels = checked_pixels(width, height, 3)?;
    let decoding = pixels + jpeg_coefficients(&mut decoder);
    if info.sof.is_progressive() && decoding > MAX_ALLOC {
        return Err(ImageError::TooLarge);
    }
    Ok(Header {
        format: ImageFormat::Jpeg,
        width,
        height,
        channels: 3,
        decoding,
        orientation: decoder
            .exif()
            .and_then(|exif| Orientation::from_exif_chunk(exif))
            .unwrap_or(Orientation::NoTransforms),
        icc_profile: decoder.icc_profile(),
    })
}

/// The memory for the coefficients of the whole image. Most JPEG files need
/// none: the decoder holds one row of blocks. A file with more than one scan
/// needs the coefficients until the last scan.
fn jpeg_coefficients<T: ZByteReaderTrait>(decoder: &mut JpegDecoder<T>) -> u64 {
    if decoder.buffers_all_coefficients() != Some(true) {
        return 0;
    }
    let (Some(info), Some(planes)) = (decoder.info(), decoder.raw_output().layout()) else {
        return 0;
    };
    let factors = planes.map(|plane| {
        (
            plane.horizontal_sampling_factor as u64,
            plane.vertical_sampling_factor as u64,
        )
    });
    let largest = |factors: [u64; 4]| factors.into_iter().max().unwrap_or(1).max(1);
    let columns = u64::from(info.width).div_ceil(8 * largest(factors.map(|f| f.0)));
    let rows = u64::from(info.height).div_ceil(8 * largest(factors.map(|f| f.1)));
    let blocks = columns * rows * factors.iter().map(|f| f.0 * f.1).sum::<u64>();
    // The types in zune-jpeg 0.5: 64 `i16` and one `u64` mask in a progressive
    // image, 64 `i32` in a sequential one.
    let block_size = if info.sof.is_progressive() {
        64 * 2 + 8
    } else {
        64 * 4
    };
    blocks * block_size
}

fn read_png(input: impl BufRead + Seek) -> Result<Header, ImageError> {
    let mut decoder = png_decoder(input)?;
    let (width, height) = decoder.dimensions();
    let color = decoder.color_type();
    let channels = if color.has_alpha() { 4 } else { 3 };
    let pixels = checked_pixels(width, height, channels)?;
    let decoded = decoder.total_bytes();
    if decoded > MAX_ALLOC {
        return Err(ImageError::TooLarge);
    }
    // Gray and 16-bit pixels are converted to a second buffer.
    let is_converted = !matches!(color, ColorType::Rgb8 | ColorType::Rgba8);
    Ok(Header {
        format: ImageFormat::Png,
        width,
        height,
        channels,
        decoding: if is_converted {
            decoded + pixels
        } else {
            decoded
        },
        orientation: decoder.orientation().map_err(png_error)?,
        icc_profile: decoder.icc_profile().map_err(png_error)?,
    })
}

/// The size of the decoded pixels in bytes. The decoders do not enforce a limit
/// before they allocate, so check the declared size here.
fn checked_pixels(width: u32, height: u32, channels: u64) -> Result<u64, ImageError> {
    // A JPEG can declare a height of zero and give the real one after the
    // pixels. The size check would accept it.
    if width == 0 || height == 0 {
        return Err(decode_error("the image has a width or height of zero"));
    }
    let bytes = (u64::from(width) * u64::from(height)).saturating_mul(channels);
    if bytes > MAX_ALLOC {
        return Err(ImageError::TooLarge);
    }
    Ok(bytes)
}

/// The output pixels are RGB, so a gray or CMYK profile would be wrong for them.
fn describes_rgb(profile: &[u8]) -> bool {
    // Bytes 16 to 20 of an ICC header name the color space of the data.
    !matches!(profile.get(16..20), Some(b"GRAY" | b"CMYK"))
}
