//! Reads the file names that JavaScript gives and writes output files.

use crate::ImageError;
use percent_encoding::percent_decode_str;
use std::ffi::{OsStr, OsString};
use std::fs::{File, OpenOptions, Permissions};
use std::io::{self, Write};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};
use tempfile::{Builder, NamedTempFile};

impl From<io::Error> for ImageError {
    fn from(error: io::Error) -> Self {
        ImageError::Io {
            reason: error.to_string(),
        }
    }
}

/// Converts a path or a `file://` URL to a path.
pub fn to_path(input: &str) -> Result<PathBuf, ImageError> {
    let error = |reason| Err(ImageError::Io { reason });
    match url_scheme(input) {
        None if has_one_slash(input) => error(format!(
            "a file URL starts with file:///, or pass a plain path: {input}"
        )),
        None => Ok(PathBuf::from(input)),
        Some(scheme) if scheme.eq_ignore_ascii_case("file") => {
            decode_file_url(&input[scheme.len() + 3..])
        }
        Some(scheme) => error(format!(
            "{scheme}:// is not supported, only paths and file:// URLs work"
        )),
    }
}

/// Decodes the part after `file://`. It does not use the rules for web URLs.
/// These cut the name at `?` and `#`, remove a space at the end and replace `\`,
/// so the result could be the name of a different file.
fn decode_file_url(rest: &str) -> Result<PathBuf, ImageError> {
    let error = |reason: String| Err(ImageError::Io { reason });
    let Some(start) = rest.find('/') else {
        return error(format!("not a local file URL: file://{rest}"));
    };
    let (host, path) = rest.split_at(start);
    if !host.is_empty() && !host.eq_ignore_ascii_case("localhost") {
        return error(format!("not a local file URL: file://{rest}"));
    }
    if path.contains(['?', '#']) {
        return error(format!(
            "in a file:// URL, write ? as %3F and # as %23, or pass a plain path: file://{rest}"
        ));
    }
    let bytes: Vec<u8> = percent_decode_str(path).collect();
    Ok(PathBuf::from(OsStr::from_bytes(&bytes)))
}

/// `file:/path` is also a URL, but not one of the usual form. As a path, it
/// needs a directory with the name `file:`.
fn has_one_slash(input: &str) -> bool {
    let is_file = |scheme: &str| scheme.eq_ignore_ascii_case("file:");
    input.get(..5).is_some_and(is_file)
        && input[5..].starts_with('/')
        && !Path::new(&input[..5]).is_dir()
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

    fn reason(input: &str) -> String {
        match to_path(input) {
            Err(ImageError::Io { reason }) => reason,
            other => panic!("{input}: {other:?}"),
        }
    }

    #[test]
    fn decodes_a_file_url() {
        for (url, path) in [
            ("file:///dir/a%23b%3Fc%20d.jpg", "/dir/a#b?c d.jpg"),
            ("FILE://localhost/dir/a.jpg", "/dir/a.jpg"),
            ("file:///dir/größer%C3%9F.jpg", "/dir/größerß.jpg"),
            // The rules for web URLs would make a different name from these.
            ("file:///dir/a\\b.jpg", "/dir/a\\b.jpg"),
            ("file:///dir/a.jpg ", "/dir/a.jpg "),
        ] {
            assert_eq!(to_path(url).unwrap(), Path::new(path), "{url}");
        }
    }

    /// Without its end, the URL names a different file.
    #[test]
    fn rejects_a_file_url_with_a_query_or_a_fragment() {
        for url in [
            "file:///dir/photo#1.jpg",
            "file:///dir/photo?1.jpg",
            "file:///dir/photo.jpg#",
        ] {
            let reason = reason(url);
            assert!(reason.contains("%23") && reason.contains("%3F"), "{reason}");
            assert!(reason.contains("plain path"), "{reason}");
        }
        assert_eq!(to_path("/dir/a#b?c").unwrap(), Path::new("/dir/a#b?c"));
    }

    #[test]
    fn rejects_a_file_url_of_another_computer_or_with_one_slash() {
        assert!(reason("file://server/a.jpg").contains("not a local file URL"));
        assert!(reason("file:/dir/a.jpg").contains("file:///"));
        // A name that only starts in the same way.
        for path in ["file:a.jpg", "file/a.jpg", "file"] {
            assert_eq!(to_path(path).unwrap(), Path::new(path));
        }
    }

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
