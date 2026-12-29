mod common;

use common::progressive_jpeg;
use ferrum_image::{
    resize_image, resize_image_file, ImageError, OutputFormat, ResizeOptions, ResizedImage,
};
use futures_executor::block_on;
use image::codecs::jpeg::{JpegDecoder, JpegEncoder};
use image::codecs::png::{PngDecoder, PngEncoder};
use image::{DynamicImage, ImageDecoder, ImageEncoder, ImageFormat, Rgb, RgbImage, RgbaImage};
use std::fs::{File, Permissions};
use std::io::Cursor;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use tempfile::tempdir;

fn options(max_width: u32, max_height: u32, format: OutputFormat) -> ResizeOptions {
    ResizeOptions {
        max_width,
        max_height,
        format,
        quality: 80,
    }
}

fn gradient(width: u32, height: u32) -> DynamicImage {
    RgbImage::from_fn(width, height, |x, y| Rgb([x as u8, y as u8, (x ^ y) as u8])).into()
}

fn encode(image: &DynamicImage, format: ImageFormat) -> Vec<u8> {
    let mut data = Cursor::new(Vec::new());
    image.write_to(&mut data, format).unwrap();
    data.into_inner()
}

fn jpeg(width: u32, height: u32) -> Vec<u8> {
    encode(&gradient(width, height), ImageFormat::Jpeg)
}

fn transparent_png() -> Vec<u8> {
    encode(&RgbaImage::new(64, 64).into(), ImageFormat::Png)
}

fn resize(data: Vec<u8>, options: ResizeOptions) -> Result<ResizedImage, ImageError> {
    block_on(resize_image(data.into(), options))
}

fn resize_file(input: &str, output: &Path) -> Result<ferrum_image::ImageSize, ImageError> {
    block_on(resize_image_file(
        input.to_owned(),
        output.to_str().unwrap().to_owned(),
        options(100, 100, OutputFormat::Jpeg),
    ))
}

/// The size of the result, checked against the encoded bytes.
fn fitted(width: u32, height: u32, max_width: u32, max_height: u32) -> (u32, u32) {
    let result = resize(
        jpeg(width, height),
        options(max_width, max_height, OutputFormat::Jpeg),
    )
    .unwrap();
    let decoded = image::load_from_memory(&result.data).unwrap();
    assert_eq!(
        (decoded.width(), decoded.height()),
        (result.width, result.height)
    );
    (result.width, result.height)
}

#[test]
fn fits_in_box_and_keeps_ratio() {
    assert_eq!(fitted(4000, 3000, 800, 800), (800, 600));
}

#[test]
fn does_not_enlarge() {
    assert_eq!(fitted(100, 50, 800, 800), (100, 50));
}

#[test]
fn thin_image_keeps_one_pixel() {
    assert_eq!(fitted(4000, 1, 100, 100), (100, 1));
}

fn assert_invalid(options: ResizeOptions) {
    // The data is not an image, so this also proves that options are checked first.
    let result = resize(Vec::new(), options);
    assert!(matches!(result, Err(ImageError::InvalidOptions { .. })));
}

#[test]
fn rejects_zero_width() {
    assert_invalid(options(0, 10, OutputFormat::Jpeg));
}

#[test]
fn rejects_zero_height() {
    assert_invalid(options(10, 0, OutputFormat::Jpeg));
}

#[test]
fn rejects_size_over_16384() {
    assert_invalid(options(16385, 10, OutputFormat::Jpeg));
    assert_invalid(options(10, 16385, OutputFormat::Jpeg));
}

#[test]
fn rejects_quality_outside_1_to_100() {
    for quality in [0, 101, 257] {
        assert_invalid(ResizeOptions {
            quality,
            ..options(10, 10, OutputFormat::Jpeg)
        });
    }
}

#[test]
fn applies_exif_rotation() {
    // An APP1 segment with one TIFF entry: orientation (0x0112) = 6.
    let exif = [
        0xFF, 0xE1, 0x00, 0x22, b'E', b'x', b'i', b'f', 0, 0, b'I', b'I', 42, 0, 8, 0, 0, 0, 1, 0,
        0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0,
    ];
    let red_top_left = RgbImage::from_fn(80, 40, |x, y| {
        Rgb(if x < 40 && y < 20 {
            [255, 0, 0]
        } else {
            [0, 0, 255]
        })
    });
    let mut data = encode(&red_top_left.into(), ImageFormat::Jpeg);
    data.splice(2..2, exif);
    let result = resize(data, options(100, 100, OutputFormat::Png)).unwrap();
    assert_eq!((result.width, result.height), (40, 80));

    // Orientation 6: a turn to the right, so top left becomes top right.
    let upright = image::load_from_memory(&result.data).unwrap().into_rgb8();
    let is_red = |x, y| upright.get_pixel(x, y)[0] > 200 && upright.get_pixel(x, y)[2] < 50;
    let corners = [(2, 2), (37, 2), (2, 77), (37, 77)].map(|(x, y)| is_red(x, y));
    assert_eq!(corners, [false, true, false, false]);
}

#[test]
fn transparent_png_to_jpeg_is_white() {
    let result = resize(transparent_png(), options(32, 32, OutputFormat::Jpeg)).unwrap();
    let decoded = image::load_from_memory(&result.data).unwrap().into_rgb8();
    assert!(decoded.pixels().all(|p| p.0.iter().all(|&c| c >= 250)));
}

#[test]
fn png_output_keeps_alpha() {
    let result = resize(transparent_png(), options(32, 32, OutputFormat::Png)).unwrap();
    let decoded = image::load_from_memory(&result.data).unwrap().into_rgba8();
    assert_eq!(decoded.get_pixel(0, 0)[3], 0);
}

fn with_icc(mut encoder: impl ImageEncoder, profile: &[u8]) {
    encoder.set_icc_profile(profile.to_vec()).unwrap();
    let image = gradient(40, 20);
    encoder
        .write_image(image.as_bytes(), 40, 20, image.color().into())
        .unwrap();
}

fn icc_of(data: &[u8]) -> Option<Vec<u8>> {
    let data = Cursor::new(data);
    if data.get_ref().starts_with(&[0xFF, 0xD8]) {
        JpegDecoder::new(data).unwrap().icc_profile().unwrap()
    } else {
        PngDecoder::new(data).unwrap().icc_profile().unwrap()
    }
}

#[test]
fn keeps_icc_profile() {
    let profile: Vec<u8> = (0..=255).collect();
    let (mut from_jpeg, mut from_png) = (Vec::new(), Vec::new());
    with_icc(JpegEncoder::new(&mut from_jpeg), &profile);
    with_icc(PngEncoder::new(&mut from_png), &profile);
    for input in [from_jpeg, from_png] {
        for format in [OutputFormat::Jpeg, OutputFormat::Png] {
            let result = resize(input.clone(), options(20, 20, format)).unwrap();
            assert_eq!(icc_of(&result.data).as_ref(), Some(&profile));
        }
    }
}

/// A gray profile does not describe the RGB pixels of the output.
#[test]
fn drops_gray_icc_profile() {
    let mut profile = vec![0; 128];
    profile[16..20].copy_from_slice(b"GRAY");
    let mut input = Vec::new();
    let mut encoder = JpegEncoder::new(&mut input);
    encoder.set_icc_profile(profile).unwrap();
    encoder
        .write_image(&[128; 64], 8, 8, image::ExtendedColorType::L8)
        .unwrap();
    let result = resize(input, options(8, 8, OutputFormat::Jpeg)).unwrap();
    assert_eq!(icc_of(&result.data), None);
}

fn assert_too_large(data: Vec<u8>) {
    let result = resize(data, options(10, 10, OutputFormat::Jpeg));
    assert!(matches!(result, Err(ImageError::TooLarge)));
}

#[test]
fn heic_is_unsupported() {
    let mut data = b"\x00\x00\x00\x18ftypheic".to_vec();
    data.resize(64, 0);
    let result = resize(data, options(10, 10, OutputFormat::Jpeg));
    assert!(matches!(result, Err(ImageError::UnsupportedFormat)));
}

#[test]
fn empty_is_unsupported() {
    let result = resize(Vec::new(), options(10, 10, OutputFormat::Jpeg));
    assert!(matches!(result, Err(ImageError::UnsupportedFormat)));
}

#[test]
fn truncated_jpeg_is_decode_error() {
    let mut data = jpeg(200, 200);
    data.truncate(data.len() / 2);
    let result = resize(data, options(10, 10, OutputFormat::Jpeg));
    assert!(matches!(result, Err(ImageError::Decode { .. })));
}

/// Phones append data such as a video after the end of the image.
#[test]
fn accepts_jpeg_with_trailing_data() {
    let mut data = jpeg(40, 20);
    data.extend([0x12; 1000]);
    assert!(resize(data, options(20, 20, OutputFormat::Jpeg)).is_ok());
}

#[test]
fn accepts_gray_jpeg() {
    let gray = DynamicImage::from(image::GrayImage::new(40, 20));
    let data = encode(&gray, ImageFormat::Jpeg);
    let result = resize(data, options(20, 20, OutputFormat::Jpeg)).unwrap();
    assert_eq!((result.width, result.height), (20, 10));
}

fn crc32(data: &[u8]) -> u32 {
    !data.iter().fold(!0, |crc, &byte| {
        (0..8).fold(crc ^ u32::from(byte), |c, _| {
            (c >> 1) ^ (0xEDB8_8320 & (c & 1).wrapping_neg())
        })
    })
}

fn png_chunk(kind: &[u8; 4], content: &[u8]) -> Vec<u8> {
    let mut chunk = (content.len() as u32).to_be_bytes().to_vec();
    chunk.extend(kind);
    chunk.extend(content);
    chunk.extend(crc32(&chunk[4..]).to_be_bytes());
    chunk
}

/// A PNG that declares a size but holds no pixels.
fn png_header(width: u32, height: u32, color_type: u8) -> Vec<u8> {
    let mut size = [width.to_be_bytes(), height.to_be_bytes()].concat();
    size.extend([8, color_type, 0, 0, 0]);
    let mut data = b"\x89PNG\r\n\x1a\n".to_vec();
    data.extend(png_chunk(b"IHDR", &size));
    data.extend(png_chunk(b"IDAT", &[]));
    data
}

#[test]
fn huge_image_is_too_large() {
    assert_too_large(png_header(60000, 60000, 2));
}

/// 100 MiB as gray, but 300 MiB after the conversion to RGB.
#[test]
fn image_that_grows_past_the_limit_is_too_large() {
    assert_too_large(png_header(10240, 10240, 0));
}

/// Replaces the size that a JPEG declares.
fn declare_size(data: &mut [u8], width: u16, height: u16) {
    let frame = data
        .windows(2)
        .position(|w| matches!(w, [0xFF, 0xC0 | 0xC2]))
        .unwrap();
    // Marker, length, precision, then height and width.
    data[frame + 5..frame + 7].copy_from_slice(&height.to_be_bytes());
    data[frame + 7..frame + 9].copy_from_slice(&width.to_be_bytes());
}

#[test]
fn huge_jpeg_is_too_large() {
    let mut data = jpeg(16, 16);
    declare_size(&mut data, 60000, 60000);
    assert_too_large(data);
}

/// Its pixels fit in the limit. With the coefficients, it needs 830 MB.
#[test]
fn progressive_jpeg_counts_the_coefficients() {
    let mut data = progressive_jpeg(16, 16, 0x11);
    declare_size(&mut data, 9400, 9400);
    assert_too_large(data);
}

/// The size check passes, so the error is about the missing pixels.
#[test]
fn baseline_jpeg_of_the_same_size_is_accepted() {
    let mut data = jpeg(16, 16);
    declare_size(&mut data, 9400, 9400);
    let result = resize(data, options(10, 10, OutputFormat::Jpeg));
    assert!(matches!(result, Err(ImageError::Decode { .. })));
}

#[test]
fn accepts_progressive_photo_of_12_megapixels() {
    for sampling in [0x11, 0x22] {
        let data = progressive_jpeg(4000, 3000, sampling);
        let result = resize(data, options(800, 800, OutputFormat::Jpeg)).unwrap();
        assert_eq!((result.width, result.height), (800, 600));
    }
}

#[test]
fn rejects_declared_side_of_zero() {
    for (width, height) in [(0, 16), (16, 0)] {
        let mut jpeg = jpeg(16, 16);
        declare_size(&mut jpeg, width, height);
        let png = png_header(width.into(), height.into(), 2);
        for data in [jpeg, png] {
            let result = resize(data, options(10, 10, OutputFormat::Jpeg));
            assert!(matches!(result, Err(ImageError::Decode { .. })));
        }
    }
}

/// The decoder accepts this header: the real height can follow the pixels. So
/// the size check must reject it.
#[test]
fn jpeg_without_a_height_is_rejected_by_the_size_check() {
    let mut data = jpeg(16, 16);
    declare_size(&mut data, 16, 0);
    match resize(data, options(10, 10, OutputFormat::Jpeg)) {
        Err(ImageError::Decode { reason }) => {
            assert_eq!(reason, "the image has a width or height of zero");
        }
        other => panic!("{:?}", other.map(|image| image.width)),
    }
}

/// More than the largest image within the pixel limit needs.
const TOO_MANY_BYTES: usize = 320 * 1024 * 1024 + 1;

/// The resize needs about 50 bytes for each column and row of the source. A few
/// hundred kilobytes of PNG data could use gigabytes.
#[test]
fn png_side_above_65535_is_too_large() {
    for (width, height) in [(80_000_000, 1), (1, 40_000_000), (65_536, 1), (1, 65_536)] {
        assert_too_large(png_header(width, height, 2));
    }
}

const MIB: usize = 1024 * 1024;

fn png_with_icc(image: &DynamicImage, profile: Vec<u8>) -> Vec<u8> {
    let mut data = Vec::new();
    let mut encoder = PngEncoder::new(&mut data);
    encoder.set_icc_profile(profile).unwrap();
    image.write_with_encoder(encoder).unwrap();
    data
}

/// The profile of a PNG is compressed, so a small file can hold a huge one.
#[test]
fn huge_png_icc_profile_is_left_out() {
    let input = png_with_icc(&gradient(20, 20), vec![0; 17 * MIB]);
    assert!(input.len() < 100_000);
    let result = resize(input, options(10, 10, OutputFormat::Png)).unwrap();
    assert_eq!((result.width, result.height), (10, 10));
    assert!(icc_of(&result.data).is_none());
}

/// The limit for metadata also covers one row of pixels. This profile leaves
/// too little for the widest row.
#[test]
fn widest_png_works_with_any_icc_profile() {
    let row = DynamicImage::from(image::ImageBuffer::from_pixel(
        65_535,
        1,
        image::Rgba([u16::MAX; 4]),
    ));
    for length in [128, 16 * MIB - 100_000, 17 * MIB] {
        let input = png_with_icc(&row, vec![0; length]);
        let result = resize(input, options(100, 100, OutputFormat::Png)).unwrap();
        assert_eq!((result.width, result.height), (100, 1));
        assert_eq!(icc_of(&result.data).is_some(), length == 128);
    }
}

#[test]
fn png_text_does_not_matter() {
    let mut data = encode(&gradient(20, 20), ImageFormat::Png);
    let mut text = b"Comment\0".to_vec();
    text.resize(20 * MIB, b'a');
    data.splice(33..33, png_chunk(b"tEXt", &text)); // after the IHDR chunk
    assert!(resize(data, options(10, 10, OutputFormat::Png)).is_ok());
}

#[test]
fn huge_png_exif_is_too_large() {
    let mut data = encode(&gradient(20, 20), ImageFormat::Png);
    data.splice(33..33, png_chunk(b"eXIf", &vec![0; 17 * MIB]));
    assert_too_large(data);
}

/// Like a progressive JPEG, it needs the coefficients of the whole image.
#[test]
fn jpeg_with_a_scan_for_each_component_counts_the_coefficients() {
    let mut data = jpeg(16, 16);
    let scan = data.windows(2).position(|w| w == [0xFF, 0xDA]).unwrap();
    // The first scan now holds one component.
    data.splice(scan..scan + 14, [0xFF, 0xDA, 0, 8, 1, 1, 0, 0, 63, 0]);
    declare_size(&mut data, 9400, 9400);
    assert_too_large(data);
}

#[test]
fn oversized_data_is_too_large() {
    assert_too_large(vec![0; TOO_MANY_BYTES]);
}

#[test]
fn oversized_file_is_too_large() {
    let dir = tempdir().unwrap();
    let input = dir.path().join("in.jpg");
    // A sparse file: it uses no space on the disk.
    let file = File::create(&input).unwrap();
    file.set_len(TOO_MANY_BYTES as u64).unwrap();
    let result = resize_file(input.to_str().unwrap(), &dir.path().join("out.jpg"));
    assert!(matches!(result, Err(ImageError::TooLarge)));
}

fn assert_resized(path: &Path) {
    let decoded = image::open(path).unwrap();
    assert_eq!((decoded.width(), decoded.height()), (100, 50));
}

#[test]
fn reads_percent_encoded_file_url() {
    let dir = tempdir().unwrap();
    std::fs::write(dir.path().join("My Photo.jpg"), jpeg(200, 100)).unwrap();
    let url = format!("file://{}/My%20Photo.jpg", dir.path().to_str().unwrap());
    let output = dir.path().join("out.jpg");
    let size = resize_file(&url, &output).unwrap();
    assert_eq!((size.width, size.height), (100, 50));
    assert_resized(&output);
}

/// A URL that is cut at `#` would read and replace `photo`.
#[test]
fn a_file_url_never_names_another_file() {
    let dir = tempdir().unwrap();
    let root = dir.path().to_str().unwrap();
    std::fs::write(dir.path().join("photo"), jpeg(200, 100)).unwrap();
    std::fs::write(dir.path().join("photo#1.jpg"), jpeg(200, 100)).unwrap();
    let before = std::fs::read(dir.path().join("photo")).unwrap();
    let encoded = format!("file://{root}/photo%231.jpg");
    for mark in ["#", "?"] {
        let raw = format!("file://{root}/photo{mark}1.jpg");
        for (input, output) in [(&raw, &encoded), (&encoded, &raw)] {
            let result = resize_file(input, Path::new(output));
            assert!(matches!(result, Err(ImageError::Io { .. })), "{input}");
        }
    }
    assert_eq!(std::fs::read(dir.path().join("photo")).unwrap(), before);

    let output = format!("file://{root}/small%3F%23.jpg");
    resize_file(&encoded, Path::new(&output)).unwrap();
    assert_resized(&dir.path().join("small?#.jpg"));
}

#[test]
fn reads_plain_path() {
    let dir = tempdir().unwrap();
    let input = dir.path().join("My Photo.jpg");
    std::fs::write(&input, jpeg(200, 100)).unwrap();
    let output = dir.path().join("out.jpg");
    resize_file(input.to_str().unwrap(), &output).unwrap();
    assert_resized(&output);
}

#[test]
fn missing_file_is_io_error() {
    let dir = tempdir().unwrap();
    let input = dir.path().join("missing.jpg");
    let result = resize_file(input.to_str().unwrap(), &dir.path().join("out.jpg"));
    assert!(matches!(result, Err(ImageError::Io { .. })));
}

#[test]
fn failed_resize_keeps_old_output() {
    let dir = tempdir().unwrap();
    let input = dir.path().join("in.jpg");
    let mut damaged = jpeg(200, 200);
    damaged.truncate(damaged.len() / 2);
    std::fs::write(&input, damaged).unwrap();
    let output = dir.path().join("out.jpg");
    std::fs::write(&output, b"old").unwrap();
    assert!(resize_file(input.to_str().unwrap(), &output).is_err());
    assert_eq!(std::fs::read(&output).unwrap(), b"old");
}

#[test]
fn input_can_equal_output() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("photo.jpg");
    std::fs::write(&path, jpeg(200, 100)).unwrap();
    resize_file(path.to_str().unwrap(), &path).unwrap();
    assert_resized(&path);
}

fn mode(path: &Path) -> u32 {
    std::fs::metadata(path).unwrap().permissions().mode() & 0o777
}

#[test]
fn replaced_file_keeps_its_permissions() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("photo.jpg");
    std::fs::write(&path, jpeg(200, 100)).unwrap();
    for expected in [0o640, 0o604] {
        std::fs::set_permissions(&path, Permissions::from_mode(expected)).unwrap();
        resize_file(path.to_str().unwrap(), &path).unwrap();
        assert_eq!(mode(&path), expected);
    }
}

#[test]
fn new_file_gets_the_default_permissions() {
    let dir = tempdir().unwrap();
    let input = dir.path().join("in.jpg");
    // The standard library applies the umask of this process.
    std::fs::write(&input, jpeg(200, 100)).unwrap();
    let output = dir.path().join("out.jpg");
    resize_file(input.to_str().unwrap(), &output).unwrap();
    assert_eq!(mode(&output), mode(&input) & 0o644);
}

#[test]
fn other_url_schemes_are_io_errors() {
    let dir = tempdir().unwrap();
    let file = dir.path().join("photo.jpg");
    std::fs::write(&file, jpeg(200, 100)).unwrap();
    let file = file.to_str().unwrap();
    for (url, scheme) in [
        ("content://media/external/images/1", "content"),
        ("ph://9F983DBA-EC35-42B8-8773-B597CF782EDD/L0/001", "ph"),
        ("http://example.com/photo.jpg", "http"),
        ("assets-library://asset/asset.JPG", "assets-library"),
    ] {
        for (input, output) in [(url, file), (file, url)] {
            match resize_file(input, Path::new(output)) {
                Err(ImageError::Io { reason }) => assert_eq!(
                    reason,
                    format!("{scheme}:// is not supported, only paths and file:// URLs work")
                ),
                other => panic!("{input} -> {output}: {:?}", other.map(|size| size.width)),
            }
        }
    }
}

#[test]
fn path_can_contain_a_colon() {
    let dir = tempdir().unwrap();
    std::fs::create_dir(dir.path().join("a:")).unwrap();
    for name in ["10:30.jpg", "content:1.jpg", "a://photo.jpg"] {
        let input = dir.path().join(name);
        std::fs::write(&input, jpeg(200, 100)).unwrap();
        let output = dir.path().join("out:1.jpg");
        resize_file(input.to_str().unwrap(), &output).unwrap();
        assert_resized(&output);
    }
}

/// The call runs on another thread, because a FIFO could block it for ever.
fn io_reason(input: &Path) -> String {
    let (sender, receiver) = std::sync::mpsc::channel();
    let input = input.to_str().unwrap().to_owned();
    std::thread::spawn(move || sender.send(resize_file(&input, Path::new("unused.jpg"))));
    match receiver.recv_timeout(std::time::Duration::from_secs(10)) {
        Ok(Err(ImageError::Io { reason })) => reason,
        Ok(other) => panic!("{:?}", other.map(|size| size.width)),
        Err(_) => panic!("the call did not return"),
    }
}

#[test]
fn input_that_is_not_a_regular_file_is_an_io_error() {
    let dir = tempdir().unwrap();
    let fifo = dir.path().join("fifo");
    let made = std::process::Command::new("mkfifo").arg(&fifo).status();
    assert!(made.unwrap().success());
    assert_eq!(io_reason(&fifo), "the input is not a regular file");
    assert_eq!(io_reason(dir.path()), "the input is a directory");
}

/// See src/memory.rs: with rayon in the resize step, the module can deadlock.
/// tests/parallel.rs finds that only sometimes. The lock file lists a
/// dependency only if its feature is on.
#[test]
fn image_libraries_do_not_use_rayon() {
    let lock = include_str!("../Cargo.lock").replace("\r\n", "\n");
    for library in ["fast_image_resize", "image"] {
        let package = lock
            .split("[[package]]")
            .find(|package| package.contains(&format!("\nname = \"{library}\"\n")))
            .unwrap();
        assert!(!package.contains("\"rayon"), "{library} uses rayon");
    }
}
