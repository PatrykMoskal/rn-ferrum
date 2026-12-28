use std::fs::File;
use std::io::{BufRead, BufReader};

#[derive(uniffi::Record)]
pub struct SearchOptions {
    pub text: String,
    #[uniffi(default = false)]
    pub ignore_case: bool,
    #[uniffi(default = None)]
    pub max_results: Option<u32>,
}

#[derive(uniffi::Record)]
pub struct Match {
    pub line_number: u32,
    pub line: String,
}

#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum SearchError {
    #[error("the search text is empty")]
    EmptyText,
    #[error("cannot read {path}: {reason}")]
    Io { path: String, reason: String },
    #[error("cancelled")]
    Cancelled,
}

/// Finds the lines of a text file that contain a text.
#[uniffi::export]
pub async fn search_file(path: String, options: SearchOptions) -> Result<Vec<Match>, SearchError> {
    rn_ferrum::run(move |cancel| search(&path, &options, &|| cancel.is_cancelled())).await
}

/// Without UniFFI and without threads, so a Rust test can call it directly.
fn search(
    path: &str,
    options: &SearchOptions,
    is_cancelled: &dyn Fn() -> bool,
) -> Result<Vec<Match>, SearchError> {
    if options.text.is_empty() {
        return Err(SearchError::EmptyText);
    }
    let io_error = |error: std::io::Error| SearchError::Io {
        path: path.to_owned(),
        reason: error.to_string(),
    };
    let fold = |text: &str| {
        if options.ignore_case {
            text.to_lowercase()
        } else {
            text.to_owned()
        }
    };
    let wanted = fold(&options.text);
    let max_results = options.max_results.unwrap_or(u32::MAX) as usize;

    let mut matches = Vec::new();
    let lines = BufReader::new(File::open(path).map_err(io_error)?).lines();
    for (index, line) in lines.enumerate() {
        if is_cancelled() {
            return Err(SearchError::Cancelled);
        }
        if matches.len() == max_results {
            break;
        }
        let line = line.map_err(io_error)?;
        if fold(&line).contains(&wanted) {
            matches.push(Match {
                line_number: index as u32 + 1,
                line,
            });
        }
    }
    Ok(matches)
}
