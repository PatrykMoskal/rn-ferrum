//! Many images at the same time, in a process of their own.

mod common;

use common::progressive_jpeg;
use ferrum_image::{resize_image, ImageError, OutputFormat, ResizeOptions};
use futures_executor::block_on;
use std::future::Future;
use std::sync::mpsc::channel;
use std::task::{Context, Waker};
use std::thread;
use std::time::Duration;

const TIME_LIMIT: Duration = Duration::from_secs(120);

/// The large images need more memory than the budget has, so jobs must wait
/// for each other. If a job could wait for memory that its own thread holds,
/// this test would never end.
#[test]
fn many_large_and_small_images_all_finish() {
    let (done_tx, done_rx) = channel();
    thread::spawn(move || {
        // About 40 % and 15 % of the budget, and less than 0.1 %.
        let images = [(4800, 4800), (3000, 2600), (200, 100)]
            .map(|(width, height)| progressive_jpeg(width, height, 0x11));
        let mut calls: Vec<_> = (0..48)
            .map(|index| {
                let data = images[[0, 1, 2, 2, 2, 2, 2, 2][index % 8]].clone();
                let options = ResizeOptions {
                    max_width: 100,
                    max_height: 100,
                    format: OutputFormat::Jpeg,
                    quality: 80,
                };
                Some(Box::pin(resize_image(data.into(), options)))
            })
            .collect();

        // The first poll queues the work.
        let mut context = Context::from_waker(Waker::noop());
        for call in calls.iter_mut().flatten() {
            assert!(call.as_mut().poll(&mut context).is_pending());
        }
        // Let some jobs run and others wait for memory, then cancel a third.
        thread::sleep(Duration::from_millis(50));
        for call in calls.iter_mut().step_by(3) {
            *call = None;
        }
        let results: Vec<Result<_, ImageError>> =
            calls.into_iter().flatten().map(block_on).collect();
        done_tx.send(results).unwrap();
    });

    let results = done_rx
        .recv_timeout(TIME_LIMIT)
        .expect("the images did not finish in time");
    assert_eq!(results.len(), 32);
    for result in results {
        assert_eq!(result.unwrap().width, 100);
    }
}
