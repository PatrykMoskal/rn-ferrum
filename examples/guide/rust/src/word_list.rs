use std::sync::{Mutex, MutexGuard, PoisonError};

#[derive(uniffi::Object)]
pub struct WordList {
    words: Mutex<Vec<String>>,
}

#[uniffi::export]
impl WordList {
    #[uniffi::constructor]
    pub fn new() -> Self {
        Self {
            words: Mutex::new(Vec::new()),
        }
    }

    pub fn add(&self, word: String) {
        self.lock().push(word);
    }

    pub fn words(&self) -> Vec<String> {
        self.lock().clone()
    }

    /// Calls the listener one time for each word.
    pub async fn visit(&self, listener: Box<dyn WordListener>) {
        // A copy. The lock is free again before the first call into JavaScript.
        let words = self.words();
        rn_ferrum::run(move |cancel| {
            for word in words {
                if cancel.is_cancelled() {
                    return;
                }
                listener.on_word(word);
            }
        })
        .await
    }
}

// Not exported.
impl WordList {
    fn lock(&self) -> MutexGuard<'_, Vec<String>> {
        // A panic in another call does not make the list useless.
        self.words.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

// Clippy wants it for each `new` without arguments. It is not exported.
impl Default for WordList {
    fn default() -> Self {
        Self::new()
    }
}

#[uniffi::export(callback_interface)]
pub trait WordListener: Send + Sync {
    fn on_word(&self, word: String);
}
