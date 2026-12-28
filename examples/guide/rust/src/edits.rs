#[derive(uniffi::Enum)]
pub enum Align {
    Left,
    Right,
}

#[derive(uniffi::Enum)]
pub enum Edit {
    Clear,
    Append { text: String },
    Pad { width: u32, align: Align },
}

/// Applies one edit to a text.
#[uniffi::export]
pub fn apply_edit(text: String, edit: Edit) -> String {
    match edit {
        Edit::Clear => String::new(),
        Edit::Append { text: end } => text + &end,
        Edit::Pad { width, align } => {
            // A limit, because JavaScript can send any number.
            let width = width.min(1_000) as usize;
            match align {
                Align::Left => format!("{text:<width$}"),
                Align::Right => format!("{text:>width$}"),
            }
        }
    }
}

/// The first word in a text, or `None` if the text has no words.
#[uniffi::export]
pub fn first_word(text: String) -> Option<String> {
    text.split_whitespace().next().map(str::to_owned)
}
