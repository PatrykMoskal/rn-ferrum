//! Reads the file names that JavaScript gives and writes output files.

use crate::ImageError;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use tempfile::NamedTempFile;
use url::Url;

impl From<io::Error> for ImageError {
    fn from(error: io::Error) -> Self {
        ImageError::Io {
            reason: error.to_string(),
        }
    }
}

/// Converts a path or a `file://` URL to a path.
pub fn to_path(input: &str) -> Result<PathBuf, ImageError> {
    if !input.starts_with("file://") {
        return Ok(PathBuf::from(input));
    }
    Url::parse(input)
        .ok()
        .and_then(|url| url.to_file_path().ok())
        .ok_or_else(|| ImageError::Io {
            reason: format!("not a local file URL: {input}"),
        })
}

/// Writes the whole file or nothing. An existing file is replaced.
pub fn write_atomic(path: &Path, data: &[u8]) -> Result<(), ImageError> {
    // The temporary file must be on the same file system as the target.
    let directory = match path.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent,
        _ => Path::new("."),
    };
    let mut file = NamedTempFile::new_in(directory)?;
    file.write_all(data)?;
    file.persist(path).map_err(|failure| failure.error)?;
    Ok(())
}
