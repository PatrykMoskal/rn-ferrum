//! Bytes that cross between JavaScript and Rust in blocks, not one at a time.

use std::ops::Deref;
use uniffi_core::deps::anyhow::{ensure, Result};
use uniffi_core::{FfiConverter, MetadataBuffer, RustBuffer, TypeId};

/// Bytes for an argument, a result or a field of a record. TypeScript gets an
/// `ArrayBuffer`, as for `Vec<u8>`.
///
/// Use this for large data. UniFFI reads and writes a `Vec<u8>` one byte at a
/// time, on the JavaScript thread. This type copies all bytes at once.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Bytes(pub Vec<u8>);

impl Deref for Bytes {
    type Target = [u8];

    fn deref(&self) -> &[u8] {
        &self.0
    }
}

impl From<Vec<u8>> for Bytes {
    fn from(bytes: Vec<u8>) -> Self {
        Self(bytes)
    }
}

impl From<Bytes> for Vec<u8> {
    fn from(bytes: Bytes) -> Self {
        bytes.0
    }
}

/// The length that UniFFI writes before the bytes: an `i32`, big-endian.
const PREFIX: usize = 4;

/// Memory for the values after the bytes in a record. Without it, the next
/// value makes the buffer two times as large and copies the bytes again.
const SPARE: usize = 64;

/// Reads the length and checks that `data` has as many bytes after it.
fn read_length(data: &[u8]) -> Result<usize> {
    ensure!(data.len() >= PREFIX, "the length of the bytes is missing");
    let (prefix, bytes) = data.split_at(PREFIX);
    let length = usize::try_from(i32::from_be_bytes(prefix.try_into()?))?;
    ensure!(bytes.len() >= length, "bytes are missing");
    Ok(length)
}

// SAFETY: the type and the format are those of UniFFI for `Vec<u8>`.
unsafe impl<UT> FfiConverter<UT> for Bytes {
    type FfiType = RustBuffer;

    const TYPE_ID_META: MetadataBuffer = <Vec<u8> as TypeId<UT>>::TYPE_ID_META;

    fn lower(bytes: Self) -> RustBuffer {
        let mut buffer = Vec::new();
        <Self as FfiConverter<UT>>::write(bytes, &mut buffer);
        RustBuffer::from_vec(buffer)
    }

    fn try_lift(buffer: RustBuffer) -> Result<Self> {
        let mut data = buffer.destroy_into_vec();
        let length = read_length(&data)?;
        ensure!(data.len() == PREFIX + length, "data after the bytes");
        // Moves the bytes in the memory that JavaScript filled, so large data
        // is not in memory two times.
        data.drain(..PREFIX);
        Ok(Self(data))
    }

    fn write(bytes: Self, buffer: &mut Vec<u8>) {
        let length = i32::try_from(bytes.len()).expect("more than 2 GB of bytes");
        buffer.reserve(PREFIX + bytes.len() + SPARE);
        buffer.extend_from_slice(&length.to_be_bytes());
        buffer.extend_from_slice(&bytes);
    }

    fn try_read(buffer: &mut &[u8]) -> Result<Self> {
        let end = PREFIX + read_length(buffer)?;
        let (data, rest) = buffer.split_at(end);
        *buffer = rest;
        Ok(Self(data[PREFIX..].to_vec()))
    }
}

uniffi_core::derive_ffi_traits!(blanket Bytes);

#[cfg(test)]
mod tests {
    use super::*;
    use uniffi_core::{Lift, Lower};

    struct Tag;

    fn samples() -> [Vec<u8>; 3] {
        [vec![], vec![7], (0..=255).cycle().take(100_000).collect()]
    }

    /// The generated TypeScript code sees no difference to `Vec<u8>`.
    #[test]
    fn has_the_type_and_the_format_of_a_vec() {
        let (bytes, vec) = (
            <Bytes as TypeId<Tag>>::TYPE_ID_META,
            <Vec<u8> as TypeId<Tag>>::TYPE_ID_META,
        );
        assert_eq!(bytes.as_ref(), vec.as_ref());
        for sample in samples() {
            assert_eq!(
                <Bytes as Lower<Tag>>::lower(sample.clone().into()).destroy_into_vec(),
                <Vec<u8> as Lower<Tag>>::lower(sample).destroy_into_vec(),
            );
        }
    }

    #[test]
    fn reads_what_a_vec_writes() {
        for sample in samples() {
            let buffer = <Vec<u8> as Lower<Tag>>::lower(sample.clone());
            let bytes = <Bytes as Lift<Tag>>::try_lift(buffer).unwrap();
            assert_eq!(bytes.0, sample);
        }
    }

    /// A field of a record: other values come before and after the bytes.
    #[test]
    fn reads_and_writes_only_its_own_part() {
        for sample in samples() {
            let mut buffer = vec![1];
            <Bytes as Lower<Tag>>::write(sample.clone().into(), &mut buffer);
            buffer.push(2);

            let mut rest = &buffer[1..];
            let bytes = <Bytes as Lift<Tag>>::try_read(&mut rest).unwrap();
            assert_eq!(bytes.0, sample);
            assert_eq!((buffer[0], rest), (1, &[2][..]));
        }
    }

    /// Large data must not be in memory two times.
    #[test]
    fn values_after_the_bytes_do_not_copy_them_again() {
        let mut buffer = Vec::new();
        <Bytes as Lower<Tag>>::write(vec![7; 100_000].into(), &mut buffer);
        let start = buffer.as_ptr();
        <f64 as Lower<Tag>>::write(1.0, &mut buffer);
        assert_eq!(buffer.as_ptr(), start);
        assert!(buffer.capacity() < 101_000, "{}", buffer.capacity());
    }

    #[test]
    fn a_wrong_length_is_an_error() {
        let too_short_for_a_length = vec![0, 0, 0];
        let negative = vec![255, 255, 255, 255, 1];
        let too_long = vec![0, 0, 0, 2, 1];
        for data in [too_short_for_a_length, negative, too_long] {
            assert!(<Bytes as Lift<Tag>>::try_read(&mut &data[..]).is_err());
            assert!(<Bytes as Lift<Tag>>::try_lift(RustBuffer::from_vec(data)).is_err());
        }
        // Bytes after the end are an error only if the buffer has one value.
        let rest = vec![0, 0, 0, 1, 1, 1];
        assert!(<Bytes as Lift<Tag>>::try_lift(RustBuffer::from_vec(rest)).is_err());
    }
}
