//! Runs blocking Rust work on a background thread pool, for async exports, and
//! passes [`Bytes`] to and from JavaScript.

mod bytes;

pub use bytes::Bytes;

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
    /// Returns `true` when nobody waits for the result any more: the future
    /// from [`run`] was dropped, or it returned the result already. So a clone
    /// that outlives the work also reports `true` after a normal end.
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
            // `run` catches panics in the work. What arrives here is a panic in
            // the `Drop` of a value that nobody waits for: a cancelled closure
            // or its result. Without a handler, rayon aborts the process.
            // `forget`, because the drop of the payload could panic again.
            .panic_handler(std::mem::forget)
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
/// Do not wait for another `run` inside the work. All threads can wait for each
/// other.
///
/// # Panics
///
/// A panic in `work` continues in the caller. If the caller dropped the future,
/// a panic in the `Drop` of `work` or of its result has no effect.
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
        // Give the panic to the caller. The pool would discard it.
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
    use std::pin::{pin, Pin};
    use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
    use std::sync::{Arc, Barrier, Mutex, MutexGuard, PoisonError};
    use std::task::{Context, Waker};
    use std::thread;
    use std::time::Duration;

    const TIMEOUT: Duration = Duration::from_secs(10);

    type Blocker = Pin<Box<dyn Future<Output = ()>>>;

    /// The pool is shared by the whole process, so the tests take turns.
    /// Without this, the test that fills all workers could stall the others.
    fn exclusive_pool() -> MutexGuard<'static, ()> {
        static LOCK: Mutex<()> = Mutex::new(());
        LOCK.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Polls a future one time, which is enough to queue its work.
    fn start(future: Pin<&mut (impl Future + ?Sized)>) {
        let mut context = Context::from_waker(Waker::noop());
        assert!(future.poll(&mut context).is_pending());
    }

    /// Keeps every worker busy until the barrier opens. This works only if no
    /// worker was lost before.
    fn occupy_all_workers() -> (Vec<Blocker>, Arc<Barrier>) {
        let workers = pool().current_num_threads();
        let started = Arc::new(Barrier::new(workers + 1));
        let release = Arc::new(Barrier::new(workers + 1));
        let mut blockers: Vec<Blocker> = (0..workers)
            .map(|_| {
                let (started, release) = (started.clone(), release.clone());
                Box::pin(run(move |_| {
                    started.wait();
                    release.wait();
                })) as Blocker
            })
            .collect();
        for blocker in &mut blockers {
            start(blocker.as_mut());
        }
        started.wait();
        (blockers, release)
    }

    /// Reports its drop, then panics.
    struct PanicOnDrop(Sender<()>);

    impl Drop for PanicOnDrop {
        fn drop(&mut self) {
            self.0.send(()).unwrap();
            panic!("panic in drop");
        }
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
        let (blockers, release) = occupy_all_workers();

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

    /// Without protection, these two panics abort the whole test process.
    #[test]
    fn panic_in_drop_of_a_cancelled_closure_is_contained() {
        let _pool = exclusive_pool();
        let (blockers, release) = occupy_all_workers();
        let (dropped_tx, dropped_rx) = channel();
        let captured = PanicOnDrop(dropped_tx);
        {
            let queued = pin!(run(move |_| {
                let _captured = &captured;
            }));
            start(queued);
        }
        release.wait();
        assert_eq!(dropped_rx.recv_timeout(TIMEOUT), Ok(()));
        for blocker in blockers {
            block_on(blocker);
        }
        assert_all_workers_alive();
    }

    #[test]
    fn panic_in_drop_of_an_unreceived_result_is_contained() {
        let _pool = exclusive_pool();
        let (started_tx, started_rx) = channel();
        let (finish_tx, finish_rx) = channel();
        let (dropped_tx, dropped_rx) = channel();
        {
            let future = pin!(run(move |_| {
                started_tx.send(()).unwrap();
                finish_rx.recv_timeout(TIMEOUT).unwrap();
                PanicOnDrop(dropped_tx)
            }));
            start(future);
            started_rx.recv_timeout(TIMEOUT).unwrap();
        } // The future is dropped here, so nobody receives the result.
        finish_tx.send(()).unwrap();
        assert_eq!(dropped_rx.recv_timeout(TIMEOUT), Ok(()));
        assert_all_workers_alive();
    }

    /// The pool must not drop the payload outside its protection.
    #[test]
    fn panic_in_drop_of_an_unreceived_panic_payload_is_contained() {
        let _pool = exclusive_pool();
        let (started_tx, started_rx) = channel();
        let (finish_tx, finish_rx) = channel();
        let (dropped_tx, dropped_rx) = channel();
        {
            let future = pin!(run(move |_| {
                started_tx.send(()).unwrap();
                finish_rx.recv_timeout(TIMEOUT).unwrap();
                std::panic::panic_any(PanicOnDrop(dropped_tx));
            }));
            start(future);
            started_rx.recv_timeout(TIMEOUT).unwrap();
        } // The future is dropped here, so nobody receives the panic.
        finish_tx.send(()).unwrap();
        assert_eq!(dropped_rx.recv_timeout(TIMEOUT), Ok(()));
        assert_all_workers_alive();
    }

    fn assert_all_workers_alive() {
        let (blockers, release) = occupy_all_workers();
        release.wait();
        for blocker in blockers {
            block_on(blocker);
        }
    }

    #[test]
    fn a_kept_token_reports_true_after_the_result() {
        let _pool = exclusive_pool();
        let token = block_on(run(|token| {
            assert!(!token.is_cancelled());
            token
        }));
        assert!(token.is_cancelled());
    }
}
