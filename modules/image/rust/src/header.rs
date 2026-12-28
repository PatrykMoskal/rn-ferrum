//! Reads what an image file declares, before its pixels are decoded.

use crate::ImageError;
use image::metadata::Orientation;
use image::{ImageFormat, ImageReader};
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

/// The largest side of a source image. A JPEG cannot declare more. The resize
/// needs memory for each column and row, so a PNG with a side of millions of
/// pixels would need gigabytes, although it has few pixels.
const MAX_SOURCE_SIDE: u32 = 65_535;

/// The most memory for the metadata of one image. Metadata is read before the
/// job reserves its memory, and the profile in a PNG is compressed: a small
/// file could need any amount. The limit is the one of the JPEG library, which
/// has room for the largest profile that a JPEG can hold.
const MAX_METADATA: usize = 16 * 1024 * 1024;

/// The decoder and the encoder hold the profile, and the encoder writes it.
const PROFILE_COPIES: u64 = 3;

#[derive(PartialEq)]
pub struct Header {
    pub format: ImageFormat,
    pub width: u32,
    pub height: u32,
    /// The channels of the decoded pixels: 3 for RGB8, 4 for RGBA8.
    pub channels: u64,
    /// The memory in bytes that the decoder needs, with the decoded pixels.
    pub decoding: u64,
    /// The memory in bytes for the metadata, during the whole job.
    pub metadata: u64,
    pub orientation: Orientation,
    /// `false` if a PNG must be decoded without its ICC profile.
    pub with_profile: bool,
}

impl Header {
    /// Rejects an image that is not a JPEG or PNG, or that is too large.
    pub fn read(mut input: impl BufRead + Seek) -> Result<Self, ImageError> {
        let format = ImageReader::new(&mut input).with_guessed_format()?.format();
        match format {
            Some(ImageFormat::Jpeg) => read_jpeg(input),
            Some(ImageFormat::Png) => read_png(input),
            _ => Err(ImageError::UnsupportedFormat),
        }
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
        .jpeg_set_max_metadata_size(MAX_METADATA)
        .jpeg_set_out_colorspace(ColorSpace::RGB);
    JpegDecoder::new_with_options(input, options)
}

/// Opens a PNG and reads everything before the pixels. Text is skipped, because
/// it could use a lot of memory for nothing.
pub fn png_reader<R: BufRead + Seek>(
    input: R,
    with_profile: bool,
) -> Result<png::Reader<R>, ImageError> {
    let mut decoder = png::Decoder::new_with_limits(
        input,
        png::Limits {
            bytes: MAX_METADATA,
        },
    );
    decoder.set_ignore_text_chunk(true);
    decoder.set_ignore_iccp_chunk(!with_profile);
    // Palettes and less than 8 bits become channels with 8 bits.
    decoder.set_transformations(png::Transformations::EXPAND);
    let (width, height) = decoder.read_header_info().map_err(png_error)?.size();
    if width.max(height) > MAX_SOURCE_SIDE {
        return Err(ImageError::TooLarge);
    }
    decoder.read_info().map_err(png_error)
}

pub fn decode_error(error: impl Display) -> ImageError {
    ImageError::Decode {
        reason: error.to_string(),
    }
}

pub fn png_error(error: png::DecodingError) -> ImageError {
    match error {
        png::DecodingError::LimitsExceeded => ImageError::TooLarge,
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
    let decoding = pixels + jpeg_coefficients(&mut decoder)?;
    if decoding > MAX_ALLOC {
        return Err(ImageError::TooLarge);
    }
    Ok(Header {
        format: ImageFormat::Jpeg,
        width,
        height,
        channels: 3,
        decoding,
        // The other metadata is not compressed. The decoder keeps the segments
        // of extended XMP and joins them.
        metadata: PROFILE_COPIES * profile_length(decoder.icc_profile().as_deref())
            + 2 * info.extended_xmp.map_or(0, |xmp| xmp.len() as u64),
        orientation: orientation(info.exif_data.as_deref()),
        with_profile: true,
    })
}

/// The memory for the coefficients of the whole image. Most JPEG files need
/// none: the decoder holds one row of blocks. A file with more than one scan
/// needs the coefficients until the last scan.
fn jpeg_coefficients<T: ZByteReaderTrait>(decoder: &mut JpegDecoder<T>) -> Result<u64, ImageError> {
    if decoder.buffers_all_coefficients() == Some(false) {
        return Ok(0);
    }
    let (Some(info), Some(planes)) = (decoder.info(), decoder.raw_output().layout()) else {
        return Err(decode_error("the image has an unknown layout"));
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
    Ok(blocks * block_size)
}

/// A profile that does not fit in `MAX_METADATA` is left out, not an error: the
/// pixels are valid without it. The limit also covers one row of pixels, up to
/// 512 KiB. So if the profile leaves too little for the row, try without it.
fn read_png(mut input: impl BufRead + Seek) -> Result<Header, ImageError> {
    match read_png_header(&mut input, true) {
        Err(ImageError::TooLarge) => {
            input.rewind()?;
            read_png_header(input, false)
        }
        result => result,
    }
}

fn read_png_header(input: impl BufRead + Seek, with_profile: bool) -> Result<Header, ImageError> {
    let reader = png_reader(input, with_profile)?;
    let info = reader.info();
    let (width, height) = info.size();
    let (color, depth) = reader.output_color_type();
    let has_alpha = matches!(color, png::ColorType::Rgba | png::ColorType::GrayscaleAlpha);
    let channels = if has_alpha { 4 } else { 3 };
    let pixels = checked_pixels(width, height, channels)?;
    let decoded = reader
        .output_buffer_size()
        .map_or(u64::MAX, |bytes| bytes as u64);
    if decoded > MAX_ALLOC {
        return Err(ImageError::TooLarge);
    }
    // Gray and 16-bit pixels are converted to a second buffer.
    let is_converted = depth != png::BitDepth::Eight
        || matches!(
            color,
            png::ColorType::Grayscale | png::ColorType::GrayscaleAlpha
        );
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
        // The decoder holds the EXIF data and the chunk that it came from.
        metadata: PROFILE_COPIES * profile_length(info.icc_profile.as_deref())
            + 2 * info
                .exif_metadata
                .as_ref()
                .map_or(0, |exif| exif.len() as u64),
        orientation: orientation(info.exif_metadata.as_deref()),
        with_profile,
    })
}

fn orientation(exif: Option<&[u8]>) -> Orientation {
    exif.and_then(Orientation::from_exif_chunk)
        .unwrap_or(Orientation::NoTransforms)
}

fn profile_length(profile: Option<&[u8]>) -> u64 {
    profile.map_or(0, |profile| profile.len() as u64)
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn png_with_exif(exif: Vec<u8>) -> Vec<u8> {
        let mut info = png::Info::with_size(1, 1);
        info.exif_metadata = Some(exif.into());
        let mut data = Vec::new();
        let encoder = png::Encoder::with_info(&mut data, info).unwrap();
        let mut writer = encoder.write_header().unwrap();
        writer.write_image_data(&[0]).unwrap();
        writer.finish().unwrap();
        data
    }

    #[test]
    fn png_exif_counts_as_metadata() {
        let metadata = |length| {
            let data = png_with_exif(vec![0; length]);
            Header::read(Cursor::new(data)).unwrap().metadata
        };
        assert_eq!(metadata(1_000_000) - metadata(0), 2_000_000);
    }
}
