//! JPEG files that the `image` encoder cannot make.

/// A gray progressive JPEG with three components, and one bit for each block.
/// `sampling` is the byte that holds both factors of the first component.
pub fn progressive_jpeg(width: u16, height: u16, sampling: u8) -> Vec<u8> {
    let (columns, rows) = (usize::from(sampling >> 4), usize::from(sampling & 15));
    let mcus = usize::from(width).div_ceil(8 * columns) * usize::from(height).div_ceil(8 * rows);
    let blocks = mcus * (columns * rows + 2);

    let mut data = vec![0xFF, 0xD8]; // start of image
    data.extend([0xFF, 0xDB, 0, 67, 0]); // quantization table 0
    data.extend([1; 64]);
    data.extend([0xFF, 0xC2, 0, 17, 8]); // progressive frame, 8 bits
    data.extend(height.to_be_bytes());
    data.extend(width.to_be_bytes());
    data.extend([3, 1, sampling, 0, 2, 0x11, 0, 3, 0x11, 0]);
    data.extend([0xFF, 0xC4, 0, 20, 0]); // Huffman table: the code `0` is "no change"
    data.extend([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    data.extend([0xFF, 0xDA, 0, 12, 3, 1, 0, 2, 0, 3, 0, 0, 0, 0]); // the DC scan
    data.resize(data.len() + blocks / 8, 0);
    if blocks % 8 != 0 {
        data.push(0xFF >> (blocks % 8)); // the unused bits are 1
    }
    data.extend([0xFF, 0xD9]); // end of image
    data
}
