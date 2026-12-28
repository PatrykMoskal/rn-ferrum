//! Only for the tests of the guides.

/// Shows what arrives in Rust.
#[uniffi::export]
pub fn received(number: u32) -> u32 {
    number
}

#[derive(uniffi::Record)]
pub struct Received {
    pub small: u8,
    pub number: u32,
}

/// Shows what arrives in Rust in a record.
#[uniffi::export]
pub fn received_in_record(value: Received) -> Received {
    value
}

#[uniffi::export]
pub fn received_in_option(number: Option<u32>) -> Option<u32> {
    number
}

#[uniffi::export]
pub fn received_in_list(numbers: Vec<u32>) -> Vec<u32> {
    numbers
}
