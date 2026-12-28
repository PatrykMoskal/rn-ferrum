//! Reads the file names that JavaScript gives and writes output files.

use crate::ImageError;
use std::ffi::OsString;
use std::fs::{File, OpenOptions, Permissions};
use std::io::{self, Write};
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};
use tempfile::{Builder, NamedTempFile};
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
    match url_scheme(input) {
        None => Ok(PathBuf::from(input)),
        Some(scheme) if scheme.eq_ignore_ascii_case("file") => Url::parse(input)
            .ok()
            .and_then(|url| url.to_file_path().ok())
            .ok_or_else(|| ImageError::Io {
                reason: format!("not a local file URL: {input}"),
            }),
        Some(scheme) => Err(ImageError::Io {
            reason: format!("{scheme}:// is not supported, only paths and file:// URLs work"),
        }),
    }
}

/// The part before `://`. A path can contain a colon, and even `://` after a
/// directory, so the part must have the form of a scheme.
fn url_scheme(input: &str) -> Option<&str> {
    let (scheme, _) = input.split_once("://")?;
    let is_scheme = scheme.starts_with(|c: char| c.is_ascii_alphabetic())
        && scheme
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'));
    is_scheme.then_some(scheme)
}

/// Opens an input file. The open of a FIFO would wait for a writer, and block a
/// thread of the pool for ever.
pub fn open_regular_file(path: &Path) -> Result<File, ImageError> {
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NONBLOCK) // no effect on a regular file
        .open(path)?;
    let kind = file.metadata()?.file_type();
    if kind.is_file() {
        return Ok(file);
    }
    let reason = if kind.is_dir() {
        "the input is a directory"
    } else {
        "the input is not a regular file"
    };
    Err(ImageError::Io {
        reason: reason.to_owned(),
    })
}

/// Writes the whole file or nothing. An existing file is replaced and keeps its
/// permissions. A symbolic link is replaced too, not the file it points to.
pub fn write_atomic(path: &Path, data: &[u8]) -> Result<(), ImageError> {
    let mut file = temporary_file(path)?;
    match std::fs::metadata(path) {
        Ok(replaced) => file.as_file().set_permissions(replaced.permissions())?,
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.into()),
    }
    file.write_all(data)?;
    // The old file can be the only copy of the input. Without this, a power
    // loss after the rename could leave an empty file in its place.
    file.as_file().sync_all()?;
    file.persist(path).map_err(|failure| failure.error)?;
    Ok(())
}

/// Creates a file that can replace `path`.
fn temporary_file(path: &Path) -> io::Result<NamedTempFile> {
    // It must be on the same file system as the target.
    let directory = match path.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent,
        _ => Path::new("."),
    };
    let mut suffix = OsString::new();
    // A longer one is not of an image, and could make the name too long.
    if let Some(extension) = path.extension().filter(|extension| extension.len() <= 16) {
        suffix.push(".");
        suffix.push(extension);
    }
    Builder::new()
        // Android allows only files with the extension of an image in Pictures.
        .suffix(&suffix)
        // The mode of a new file, before the umask of the process.
        .permissions(Permissions::from_mode(0o644))
        .tempfile_in(directory)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn temporary_file_has_the_extension_of_the_target() {
        let directory = tempfile::tempdir().unwrap();
        for name in ["photo.jpg", "photo.small.PNG", "photo"] {
            let target = directory.path().join(name);
            let file = temporary_file(&target).unwrap();
            assert_eq!(file.path().extension(), target.extension(), "{name}");
        }
    }

    /// The name of the temporary file must not be longer than a name can be.
    #[test]
    fn writes_a_file_with_the_longest_extension() {
        let directory = tempfile::tempdir().unwrap();
        let target = directory.path().join(format!("a.{}", "x".repeat(253)));
        write_atomic(&target, b"data").unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), b"data");
    }
}
