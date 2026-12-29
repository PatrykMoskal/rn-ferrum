//! Decodes, resizes and encodes one image in memory.

use crate::header::{decode_error, jpeg_decoder, png_error, png_reader, Header};
use crate::{ImageError, OutputFormat, ResizeOptions, ResizedImage};
use fast_image_resize::Resizer;
use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::PngEncoder;
use image::metadata::Orientation;
use image::{
    DynamicImage, GrayAlphaImage, GrayImage, ImageEncoder, ImageFormat, RgbImage, RgbaImage,
};
use std::io::Cursor;
use zune_jpeg::zune_core::bytestream::ZCursor;

const MAX_SIDE: u32 = 16384;

/// Fits a JPEG or PNG image into the box in `options`.
///
/// The result has the EXIF orientation applied and keeps the ICC profile.
/// `header` must be the header of `data`.
pub fn resize(
    data: &[u8],
    header: &Header,
    options: &ResizeOptions,
    is_cancelled: &dyn Fn() -> bool,
) -> Result<ResizedImage, ImageError> {
    let (image, icc_profile) = decode(data, header)?;
    stop_if(is_cancelled())?;

    let (width, height) = fit(image.width(), image.height(), options);
    let mut resized = DynamicImage::new(width, height, image.color());
    Resizer::new()
        .resize(&image, &mut resized, None)
        .map_err(encode_error)?;
    drop(image);
    stop_if(is_cancelled())?;

    Ok(ResizedImage {
        data: encode(resized, icc_profile, options)?.into(),
        width,
        height,
    })
}

pub fn check_options(options: &ResizeOptions) -> Result<(), ImageError> {
    let sides = 1..=MAX_SIDE;
    // The names of the options in JavaScript.
    let reason = if !sides.contains(&options.max_width) || !sides.contains(&options.max_height) {
        "maxWidth and maxHeight must be from 1 to 16384"
    } else if !(1..=100).contains(&options.quality) {
        "quality must be from 1 to 100"
    } else {
        return Ok(());
    };
    Err(ImageError::InvalidOptions {
        reason: reason.to_owned(),
    })
}

pub fn stop_if(cancelled: bool) -> Result<(), ImageError> {
    if cancelled {
        return Err(ImageError::Cancelled);
    }
    Ok(())
}

/// The largest amount of memory in bytes that [`resize`] holds at one time,
/// without its input.
pub fn peak_memory(header: &Header, options: &ResizeOptions) -> u64 {
    let source = header.pixels();
    let has_alpha = header.channels == 4;
    let is_turned = matches!(
        header.orientation,
        Orientation::Rotate90
            | Orientation::Rotate270
            | Orientation::Rotate90FlipH
            | Orientation::Rotate270FlipH
    );
    let (width, height) = if is_turned {
        (header.height, header.width)
    } else {
        (header.width, header.height)
    };
    let (out_width, out_height) = fit(width, height, options);
    let bytes = |width: u32, height: u32| u64::from(width) * u64::from(height) * header.channels;
    let output = bytes(out_width, out_height);

    // A turn copies the image. The other orientations change it in place.
    let turning = if is_turned { 2 * source } else { source };
    // The vertical pass writes to a buffer, and alpha needs a second source.
    let premultiplied = if has_alpha { source } else { 0 };
    // The filter has up to 9 coefficients of 8 bytes for each column and row,
    // and then a copy with 4 bytes for each of them.
    let filter = 128 * (u64::from(width) + u64::from(height));
    let resizing = source + premultiplied + bytes(width, out_height) + output + filter;
    // The pixels, their copy without alpha, and at most the same size encoded.
    let encoding = 3 * output;
    header.metadata + header.decoding.max(turning).max(resizing).max(encoding)
}

/// Returns upright RGB8 or RGBA8 pixels and the ICC profile.
fn decode(data: &[u8], header: &Header) -> Result<(DynamicImage, Option<Vec<u8>>), ImageError> {
    let (mut image, icc_profile) = if header.format == ImageFormat::Jpeg {
        decode_jpeg(data, header)?
    } else {
        decode_png(data, header)?
    };
    image.apply_orientation(header.orientation);
    Ok((image, icc_profile.filter(|profile| describes_rgb(profile))))
}

fn decode_jpeg(
    data: &[u8],
    header: &Header,
) -> Result<(DynamicImage, Option<Vec<u8>>), ImageError> {
    let mut decoder = jpeg_decoder(ZCursor::new(data));
    let pixels = decoder.decode().map_err(decode_error)?;
    let image = RgbImage::from_raw(header.width, header.height, pixels).ok_or_else(wrong_size)?;
    Ok((image.into(), decoder.icc_profile()))
}

fn decode_png(data: &[u8], header: &Header) -> Result<(DynamicImage, Option<Vec<u8>>), ImageError> {
    let mut reader = png_reader(Cursor::new(data), header.with_profile)?;
    let (color, depth) = reader.output_color_type();
    let mut pixels = vec![0; reader.output_buffer_size().ok_or(ImageError::TooLarge)?];
    reader.next_frame(&mut pixels).map_err(png_error)?;
    let icc_profile = reader.info().icc_profile.as_deref().map(<[u8]>::to_vec);
    drop(reader);

    if depth == png::BitDepth::Sixteen {
        pixels = to_8_bits(&pixels);
    }
    let (width, height) = (header.width, header.height);
    let image: Option<DynamicImage> = match color {
        png::ColorType::Grayscale => GrayImage::from_raw(width, height, pixels).map(Into::into),
        png::ColorType::GrayscaleAlpha => {
            GrayAlphaImage::from_raw(width, height, pixels).map(Into::into)
        }
        png::ColorType::Rgba => RgbaImage::from_raw(width, height, pixels).map(Into::into),
        // The reader expands a palette to RGB or RGBA.
        png::ColorType::Rgb | png::ColorType::Indexed => {
            RgbImage::from_raw(width, height, pixels).map(Into::into)
        }
    };
    let image = image.ok_or_else(wrong_size)?;
    let image = if header.channels == 4 {
        image.into_rgba8().into()
    } else {
        image.into_rgb8().into()
    };
    Ok((image, icc_profile))
}

/// Rounds samples with 16 bits, which have the high byte first in a PNG.
fn to_8_bits(samples: &[u8]) -> Vec<u8> {
    samples
        .as_chunks::<2>()
        .0
        .iter()
        .map(|&sample| {
            let value = u32::from(u16::from_be_bytes(sample));
            ((value + 128) / 257) as u8
        })
        .collect()
}

fn wrong_size() -> ImageError {
    decode_error("the pixel buffer has the wrong size")
}

/// The output pixels are RGB, so a gray or CMYK profile would be wrong for them.
fn describes_rgb(profile: &[u8]) -> bool {
    // Bytes 16 to 20 of an ICC header name the color space of the data.
    !matches!(profile.get(16..20), Some(b"GRAY" | b"CMYK"))
}

/// The largest size with the same ratio that fits the box and the source.
fn fit(width: u32, height: u32, options: &ResizeOptions) -> (u32, u32) {
    let scale = (f64::from(options.max_width) / f64::from(width))
        .min(f64::from(options.max_height) / f64::from(height))
        .min(1.0);
    let scaled = |side: u32| ((f64::from(side) * scale).round() as u32).max(1);
    (scaled(width), scaled(height))
}

fn encode(
    image: DynamicImage,
    icc_profile: Option<Vec<u8>>,
    options: &ResizeOptions,
) -> Result<Vec<u8>, ImageError> {
    let mut data = Vec::new();
    match options.format {
        OutputFormat::Jpeg => {
            // `check_options` limited the quality to 100, so it fits.
            let encoder = JpegEncoder::new_with_quality(&mut data, options.quality as u8);
            write(on_white(image), encoder, icc_profile)?;
        }
        OutputFormat::Png => write(image, PngEncoder::new(&mut data), icc_profile)?,
    }
    Ok(data)
}

fn write(
    image: DynamicImage,
    mut encoder: impl ImageEncoder,
    icc_profile: Option<Vec<u8>>,
) -> Result<(), ImageError> {
    if let Some(profile) = icc_profile {
        encoder.set_icc_profile(profile).map_err(encode_error)?;
    }
    image.write_with_encoder(encoder).map_err(encode_error)
}

/// JPEG has no alpha, so put transparent pixels on a white background.
fn on_white(image: DynamicImage) -> DynamicImage {
    let DynamicImage::ImageRgba8(rgba) = image else {
        return image;
    };
    let mut rgb = RgbImage::new(rgba.width(), rgba.height());
    for (target, source) in rgb.pixels_mut().zip(rgba.pixels()) {
        let alpha = u32::from(source[3]);
        for (out, &channel) in target.0.iter_mut().zip(&source.0) {
            let blended = u32::from(channel) * alpha + 255 * (255 - alpha);
            *out = ((blended + 127) / 255) as u8;
        }
    }
    rgb.into()
}

fn encode_error(error: impl std::fmt::Display) -> ImageError {
    ImageError::Encode {
        reason: error.to_string(),
    }
}
