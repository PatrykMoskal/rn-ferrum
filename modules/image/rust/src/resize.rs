//! Decodes, resizes and encodes one image in memory.

use crate::{ImageError, OutputFormat, ResizeOptions, ResizedImage};
use fast_image_resize::Resizer;
use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::PngEncoder;
use image::{DynamicImage, ImageDecoder, ImageEncoder, ImageFormat, ImageReader, Limits, RgbImage};
use rn_ferrum::CancelToken;
use std::io::Cursor;
use zune_jpeg::zune_core::{bytestream::ZCursor, colorspace::ColorSpace, options::DecoderOptions};

const MAX_SIDE: u32 = 16384;
/// The largest buffer for the pixels of one image.
const MAX_ALLOC: u64 = 256 * 1024 * 1024;

/// Fits a JPEG or PNG image into the box in `options`.
///
/// The result has the EXIF orientation applied and keeps the ICC profile.
pub fn resize(
    data: &[u8],
    options: &ResizeOptions,
    cancel: &CancelToken,
) -> Result<ResizedImage, ImageError> {
    check(options)?;
    let (image, icc_profile) = decode(data)?;
    stop_if_cancelled(cancel)?;

    let (width, height) = fit(image.width(), image.height(), options);
    let mut resized = DynamicImage::new(width, height, image.color());
    Resizer::new()
        .resize(&image, &mut resized, None)
        .map_err(encode_error)?;
    drop(image);
    stop_if_cancelled(cancel)?;

    Ok(ResizedImage {
        data: encode(resized, icc_profile, options)?,
        width,
        height,
    })
}

fn check(options: &ResizeOptions) -> Result<(), ImageError> {
    let sides = 1..=MAX_SIDE;
    let reason = if !sides.contains(&options.max_width) || !sides.contains(&options.max_height) {
        "max_width and max_height must be from 1 to 16384"
    } else if !(1..=100).contains(&options.quality) {
        "quality must be from 1 to 100"
    } else {
        return Ok(());
    };
    Err(ImageError::InvalidOptions {
        reason: reason.to_owned(),
    })
}

fn stop_if_cancelled(cancel: &CancelToken) -> Result<(), ImageError> {
    if cancel.is_cancelled() {
        return Err(ImageError::Cancelled);
    }
    Ok(())
}

/// Returns upright RGB8 or RGBA8 pixels and the ICC profile.
fn decode(data: &[u8]) -> Result<(DynamicImage, Option<Vec<u8>>), ImageError> {
    let mut reader = ImageReader::new(Cursor::new(data)).with_guessed_format()?;
    if !matches!(reader.format(), Some(ImageFormat::Jpeg | ImageFormat::Png)) {
        return Err(ImageError::UnsupportedFormat);
    }
    let mut limits = Limits::default();
    limits.max_alloc = Some(MAX_ALLOC);
    reader.limits(limits);
    let is_jpeg = reader.format() == Some(ImageFormat::Jpeg);

    let mut decoder = reader.into_decoder().map_err(decode_error)?;
    check_size(&decoder)?;
    let orientation = decoder.orientation().map_err(decode_error)?;
    let icc_profile = decoder
        .icc_profile()
        .map_err(decode_error)?
        .filter(|profile| describes_rgb(profile));

    let mut image = if is_jpeg {
        drop(decoder);
        decode_jpeg(data)?
    } else {
        let image = DynamicImage::from_decoder(decoder).map_err(decode_error)?;
        if image.color().has_alpha() {
            image.into_rgba8().into()
        } else {
            image.into_rgb8().into()
        }
    };
    image.apply_orientation(orientation);
    Ok((image, icc_profile))
}

/// The `image` decoder returns a truncated JPEG without an error, and it cannot
/// be made strict. So decode the pixels with its JPEG library in strict mode.
/// The caller must check the declared size first.
fn decode_jpeg(data: &[u8]) -> Result<DynamicImage, ImageError> {
    let options = DecoderOptions::default()
        .set_strict_mode(true)
        .set_max_width(usize::MAX)
        .set_max_height(usize::MAX)
        .jpeg_set_out_colorspace(ColorSpace::RGB);
    let mut decoder = zune_jpeg::JpegDecoder::new_with_options(ZCursor::new(data), options);
    let pixels = decoder.decode().map_err(jpeg_error)?;
    decoder
        .dimensions()
        .and_then(|(width, height)| RgbImage::from_raw(width as u32, height as u32, pixels))
        .map(DynamicImage::from)
        .ok_or_else(|| jpeg_error("the pixel buffer has the wrong size"))
}

fn jpeg_error(error: impl std::fmt::Display) -> ImageError {
    ImageError::Decode {
        reason: error.to_string(),
    }
}

/// The decoders do not all enforce `max_alloc`, so check the declared size
/// before the pixels are allocated. The conversion to RGB or RGBA can make
/// the image larger than the decoded one.
fn check_size(decoder: &impl ImageDecoder) -> Result<(), ImageError> {
    let (width, height) = decoder.dimensions();
    let channels = if decoder.color_type().has_alpha() {
        4
    } else {
        3
    };
    let converted = u64::from(width) * u64::from(height) * channels;
    if decoder.total_bytes().max(converted) > MAX_ALLOC {
        return Err(ImageError::TooLarge);
    }
    Ok(())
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
            // `check` limited the quality to 100, so it fits.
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

fn decode_error(error: image::ImageError) -> ImageError {
    match error {
        image::ImageError::Limits(_) => ImageError::TooLarge,
        other => ImageError::Decode {
            reason: other.to_string(),
        },
    }
}

fn encode_error(error: impl std::fmt::Display) -> ImageError {
    ImageError::Encode {
        reason: error.to_string(),
    }
}
