//! The same functions as `nitro/HybridBench.cpp`, with the same algorithms.

use rn_ferrum::Bytes;

uniffi::setup_scaffolding!();

#[derive(uniffi::Record)]
pub struct Item {
    pub id: f64,
    pub name: String,
    pub x: f64,
    pub y: f64,
    pub active: bool,
}

#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum BenchError {
    #[error("bad size")]
    BadSize,
}

fn touch(data: &[u8]) -> f64 {
    match (data.first(), data.last()) {
        (Some(first), Some(last)) => data.len() as f64 + f64::from(*first) + f64::from(*last),
        _ => 0.0,
    }
}

fn is_prime(number: u32) -> bool {
    if number % 2 == 0 {
        return number == 2;
    }
    let root = f64::from(number).sqrt() as u32;
    let mut divisor = 3;
    while divisor <= root {
        if number % divisor == 0 {
            return false;
        }
        divisor += 2;
    }
    true
}

#[uniffi::export]
pub fn add(a: f64, b: f64) -> f64 {
    a + b
}

#[uniffi::export]
pub async fn add_async(a: f64, b: f64) -> f64 {
    rn_ferrum::run(move |_| a + b).await
}

#[uniffi::export]
pub fn echo_string(value: String) -> String {
    value
}

#[uniffi::export]
pub fn echo_items(items: Vec<Item>) -> Vec<Item> {
    items
}

#[uniffi::export]
pub fn touch_bytes(data: Bytes) -> f64 {
    touch(&data)
}

#[uniffi::export]
pub async fn touch_bytes_async(data: Bytes) -> f64 {
    rn_ferrum::run(move |_| touch(&data)).await
}

#[uniffi::export]
pub fn make_bytes(size: u32) -> Bytes {
    vec![7; size as usize].into()
}

#[uniffi::export]
pub async fn count_primes(limit: u32) -> u32 {
    rn_ferrum::run(move |_| (2..=limit).map(|number| u32::from(is_prime(number))).sum()).await
}

#[uniffi::export]
pub async fn downscale(
    data: Bytes,
    width: u32,
    height: u32,
    factor: u32,
) -> Result<Bytes, BenchError> {
    let (w, h, f) = (width as usize, height as usize, factor as usize);
    if f == 0 || data.len() != w * h * 4 {
        return Err(BenchError::BadSize);
    }
    Ok(rn_ferrum::run(move |_| {
        let (out_w, out_h) = (w / f, h / f);
        let mut out = vec![0u8; out_w * out_h * 4];
        for oy in 0..out_h {
            for ox in 0..out_w {
                let mut sum = [0u64; 4];
                for y in oy * f..(oy + 1) * f {
                    let start = (y * w + ox * f) * 4;
                    for pixel in data[start..start + f * 4].chunks_exact(4) {
                        for c in 0..4 {
                            sum[c] += u64::from(pixel[c]);
                        }
                    }
                }
                let at = (oy * out_w + ox) * 4;
                for (byte, sum) in out[at..at + 4].iter_mut().zip(sum) {
                    *byte = (sum / (f * f) as u64) as u8;
                }
            }
        }
        out.into()
    })
    .await)
}
