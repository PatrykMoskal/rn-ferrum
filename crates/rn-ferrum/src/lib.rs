//! Runs blocking Rust work on a background thread pool, for async exports.

use futures_channel::oneshot;
use rayon::{ThreadPool, ThreadPoolBuilder};
use std::num::NonZeroUsize;
use std::panic::{catch_unwind, resume_unwind, AssertUnwindSafe};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock};
use std::thread::available_parallelism;

/// Tells running work that its caller no longer waits for the result.
///
/// Long work must call [`CancelToken::is_cancelled`] and return early.
#[derive(Clone)]
pub struct CancelToken(Arc<AtomicBool>);

impl CancelToken {
    /// Returns `true` after the future from [`run`] was dropped.
    pub fn is_cancelled(&self) -> bool {
        self.0.load(Ordering::Relaxed)
    }
}

/// Cancels the token when the future from [`run`] is dropped.
struct CancelOnDrop(CancelToken);

impl Drop for CancelOnDrop {
    fn drop(&mut self) {
        (self.0).0.store(true, Ordering::Relaxed);
    }
}

/// One core stays free for the UI and JavaScript threads.
fn pool() -> &'static ThreadPool {
    static POOL: LazyLock<ThreadPool> = LazyLock::new(|| {
        let cores = available_parallelism().map_or(1, NonZeroUsize::get);
        ThreadPoolBuilder::new()
            .num_threads(cores.saturating_sub(1).max(1))
            .build()
            .expect("failed to start the rn-ferrum thread pool")
    });
    &POOL
}

/// Runs `work` on the background pool and returns its result.
///
/// The work is queued at the first poll. If the future is dropped before the
/// work starts, the work never runs. If it is dropped later, the token reports
/// the cancellation.
///
/// # Panics
///
/// A panic in `work` continues in the caller.
pub async fn run<T, F>(work: F) -> T
where
    F: FnOnce(CancelToken) -> T + Send + 'static,
    T: Send + 'static,
{
    let token = CancelToken(Arc::new(AtomicBool::new(false)));
    let _guard = CancelOnDrop(token.clone());
    let (sender, receiver) = oneshot::channel();

    pool().spawn_fifo(move || {
        if token.is_cancelled() {
            return;
        }
        // A panic that reaches rayon aborts the process, so catch it here.
        let result = catch_unwind(AssertUnwindSafe(|| work(token)));
        // The send fails only if the caller dropped the future.
        let _ = sender.send(result);
    });

    match receiver.await.expect("the pool dropped queued work") {
        Ok(value) => value,
        Err(panic) => resume_unwind(panic),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use futures_executor::block_on;
    use std::future::Future;
    use std::panic::catch_unwind;
    use std::pin::pin;
    use std::sync::mpsc::{channel, RecvTimeoutError};
    use std::sync::{Arc, Barrier, Mutex, MutexGuard, PoisonError};
    use std::task::{Context, Waker};
    use std::thread;
    use std::time::Duration;

    const TIMEOUT: Duration = Duration::from_secs(10);

    /// The pool is shared by the whole process, so the tests take turns.
    /// Without this, the test that fills all workers could stall the others.
    fn exclusive_pool() -> MutexGuard<'static, ()> {
        static LOCK: Mutex<()> = Mutex::new(());
        LOCK.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Polls a future one time, which is enough to queue its work.
    fn start(future: std::pin::Pin<&mut impl Future>) {
        let mut context = Context::from_waker(Waker::noop());
        assert!(future.poll(&mut context).is_pending());
    }

    #[test]
    fn returns_the_result() {
        let _pool = exclusive_pool();
        assert_eq!(block_on(run(|_| 7)), 7);
    }

    #[test]
    fn runs_on_another_thread() {
        let _pool = exclusive_pool();
        let worker = block_on(run(|_| thread::current().id()));
        assert_ne!(worker, thread::current().id());
    }

    #[test]
    fn panic_reaches_the_caller() {
        let _pool = exclusive_pool();
        let outcome = catch_unwind(|| block_on(run(|_| -> u8 { panic!("x") })));
        let payload = outcome.expect_err("the panic must reach the caller");
        assert_eq!(payload.downcast_ref::<&str>(), Some(&"x"));
        assert_eq!(block_on(run(|_| 1)), 1);
    }

    #[test]
    fn drop_cancels_running_work() {
        let _pool = exclusive_pool();
        let (started_tx, started_rx) = channel();
        let (dropped_tx, dropped_rx) = channel();
        let (seen_tx, seen_rx) = channel();
        {
            let future = pin!(run(move |token| {
                started_tx.send(token.is_cancelled()).unwrap();
                dropped_rx.recv_timeout(TIMEOUT).unwrap();
                seen_tx.send(token.is_cancelled()).unwrap();
            }));
            start(future);
            assert_eq!(started_rx.recv_timeout(TIMEOUT), Ok(false));
        } // The future is dropped here.
        dropped_tx.send(()).unwrap();
        assert_eq!(seen_rx.recv_timeout(Duration::from_secs(1)), Ok(true));
    }

    #[test]
    fn drop_skips_queued_work() {
        let _pool = exclusive_pool();
        let workers = pool().current_num_threads();
        let started = Arc::new(Barrier::new(workers + 1));
        let release = Arc::new(Barrier::new(workers + 1));
        let mut blockers: Vec<_> = (0..workers)
            .map(|_| {
                let (started, release) = (started.clone(), release.clone());
                Box::pin(run(move |_| {
                    started.wait();
                    release.wait();
                }))
            })
            .collect();
        for blocker in &mut blockers {
            start(blocker.as_mut());
        }
        started.wait();

        let (ran_tx, ran_rx) = channel();
        {
            let queued = pin!(run(move |_| ran_tx.send(()).unwrap()));
            start(queued);
        }
        release.wait();
        for blocker in blockers {
            block_on(blocker);
        }

        // The sender disconnects when the pool discards the closure without a call.
        assert_eq!(
            ran_rx.recv_timeout(TIMEOUT),
            Err(RecvTimeoutError::Disconnected)
        );
    }
}
