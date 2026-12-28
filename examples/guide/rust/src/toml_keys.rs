#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum TomlError {
    #[error("line {line}: {reason}")]
    Invalid { line: u32, reason: String },
}

/// Returns the names at the top level of a TOML text.
#[uniffi::export]
pub async fn toml_keys(text: String) -> Result<Vec<String>, TomlError> {
    rn_ferrum::run(move |_| keys(&text)).await
}

fn keys(text: &str) -> Result<Vec<String>, TomlError> {
    let table: toml::Table = toml::from_str(text).map_err(|error| {
        let start = error.span().map_or(0, |span| span.start);
        let breaks = text.bytes().take(start).filter(|&b| b == b'\n').count();
        TomlError::Invalid {
            line: breaks as u32 + 1,
            reason: error.message().to_owned(),
        }
    })?;
    Ok(table.keys().cloned().collect())
}
