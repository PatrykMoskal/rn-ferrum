//! Alone in its file, because it changes the directory of the whole process.

use ferrum_image::{resize_image_file, OutputFormat, ResizeOptions};
use futures_executor::block_on;

/// `file:/a.png` looks like a URL, but a directory can have the name `file:`.
#[test]
fn a_directory_can_have_the_name_of_a_scheme() {
    let dir = tempfile::tempdir().unwrap();
    std::env::set_current_dir(dir.path()).unwrap();
    std::fs::create_dir("file:").unwrap();
    image::RgbImage::new(4, 2).save("file:/a.png").unwrap();
    let options = ResizeOptions {
        max_width: 2,
        max_height: 2,
        format: OutputFormat::Png,
        quality: 80,
    };
    block_on(resize_image_file(
        "file:/a.png".into(),
        "file:/b.png".into(),
        options,
    ))
    .unwrap();
    assert!(dir.path().join("file:/b.png").exists());
}
