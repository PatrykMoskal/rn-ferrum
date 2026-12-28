//! Limits the memory of all images that are processed at the same time.

use crate::ImageError;
use std::collections::VecDeque;
use std::sync::{Condvar, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

/// The budget for the whole process.
///
/// This is a sixth of the memory of a phone with 3 GB. A photo of 12 megapixels
/// that must be turned needs about 75 MiB, so 6 of them can run at the same
/// time: almost all threads of the pool on a phone with 8 cores.
pub static MEMORY: MemoryBudget = MemoryBudget::new(512 * 1024 * 1024);

/// How long a cancelled job can continue to wait.
const CANCEL_INTERVAL: Duration = Duration::from_millis(20);

/// Jobs reserve memory in the order in which they ask for it, so small images
/// cannot keep a large one waiting forever.
///
/// The budget covers a job from its header to its result. It does not cover the
/// `data` of calls that wait, or results that JavaScript did not take yet.
///
/// A waiting job blocks its thread, so it can delay other work in this module,
/// also work that needs little memory. This cannot deadlock while two rules hold:
/// a job reserves one time only, and it does not wait for other work of the
/// thread pool while it holds a reservation. A nested rayon call breaks the
/// second rule: the thread can start another job in the middle of the first,
/// and that job would wait for memory that its own thread holds.
pub struct MemoryBudget {
    total: u64,
    state: Mutex<State>,
    changed: Condvar,
}

struct State {
    reserved: u64,
    next_ticket: u64,
    /// The tickets of the waiting jobs.
    queue: VecDeque<u64>,
}

/// Gives the memory back when it is dropped.
pub struct Reservation<'a> {
    budget: &'a MemoryBudget,
    bytes: u64,
}

impl MemoryBudget {
    const fn new(total: u64) -> Self {
        Self {
            total,
            state: Mutex::new(State {
                reserved: 0,
                next_ticket: 0,
                queue: VecDeque::new(),
            }),
            changed: Condvar::new(),
        }
    }

    /// Waits until `bytes` are free. A job that needs more than the whole
    /// budget waits until no other job runs, and then runs alone.
    pub fn reserve(
        &self,
        bytes: u64,
        is_cancelled: &dyn Fn() -> bool,
    ) -> Result<Reservation<'_>, ImageError> {
        let bytes = bytes.min(self.total);
        let mut state = self.lock();
        let ticket = state.next_ticket;
        state.next_ticket += 1;
        state.queue.push_back(ticket);

        let result = loop {
            if is_cancelled() {
                break Err(ImageError::Cancelled);
            }
            if state.queue.front() == Some(&ticket) && state.reserved + bytes <= self.total {
                state.reserved += bytes;
                break Ok(Reservation {
                    budget: self,
                    bytes,
                });
            }
            state = self
                .changed
                .wait_timeout(state, CANCEL_INTERVAL)
                .unwrap_or_else(PoisonError::into_inner)
                .0;
        };
        state.queue.retain(|&waiting| waiting != ticket);
        drop(state);
        // The next job in the queue can perhaps start too.
        self.changed.notify_all();
        result
    }

    #[cfg(test)]
    pub fn reserved(&self) -> u64 {
        self.lock().reserved
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl Drop for Reservation<'_> {
    fn drop(&mut self) {
        self.budget.lock().reserved -= self.bytes;
        self.budget.changed.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::SeqCst};
    use std::sync::Barrier;
    use std::thread::{scope, sleep, yield_now};
    use std::time::Instant;

    const NEVER: &dyn Fn() -> bool = &|| false;

    fn wait_for_queue(budget: &MemoryBudget, length: usize) {
        while budget.lock().queue.len() != length {
            yield_now();
        }
    }

    #[test]
    fn running_jobs_stay_within_the_budget() {
        let budget = MemoryBudget::new(100);
        let (running, peak) = (AtomicU64::new(0), AtomicU64::new(0));
        scope(|threads| {
            for job in 0..64 {
                let (budget, running, peak) = (&budget, &running, &peak);
                threads.spawn(move || {
                    let bytes = 10 + job % 7 * 15;
                    let _memory = budget.reserve(bytes, NEVER).unwrap();
                    peak.fetch_max(running.fetch_add(bytes, SeqCst) + bytes, SeqCst);
                    sleep(Duration::from_millis(1));
                    running.fetch_sub(bytes, SeqCst);
                });
            }
        });
        assert!(peak.into_inner() <= 100);
        assert_eq!(budget.reserved(), 0);
    }

    #[test]
    fn small_jobs_run_at_the_same_time() {
        let budget = MemoryBudget::new(100);
        let all_running = Barrier::new(10);
        scope(|threads| {
            for _ in 0..10 {
                threads.spawn(|| {
                    let _memory = budget.reserve(10, NEVER).unwrap();
                    all_running.wait();
                });
            }
        });
    }

    #[test]
    fn job_above_the_budget_runs_alone() {
        let budget = MemoryBudget::new(100);
        let small = budget.reserve(1, NEVER).unwrap();
        scope(|threads| {
            let large = threads.spawn(|| budget.reserve(1000, NEVER).map(|_memory| ()));
            wait_for_queue(&budget, 1);
            sleep(3 * CANCEL_INTERVAL);
            assert!(!large.is_finished());
            drop(small);
            assert!(large.join().unwrap().is_ok());
        });
    }

    #[test]
    fn memory_is_returned_after_a_panic() {
        let budget = MemoryBudget::new(100);
        let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let _memory = budget.reserve(100, NEVER);
            panic!("in a job");
        }));
        assert!(outcome.is_err());
        assert_eq!(budget.reserved(), 0);
    }

    #[test]
    fn cancelled_job_stops_waiting_and_unblocks_the_next() {
        let budget = MemoryBudget::new(100);
        let _running = budget.reserve(60, NEVER).unwrap();
        let cancelled = AtomicBool::new(false);
        let is_cancelled = || cancelled.load(SeqCst);
        scope(|threads| {
            let large = threads.spawn(|| budget.reserve(100, &is_cancelled).map(|_memory| ()));
            wait_for_queue(&budget, 1);
            let small = threads.spawn(|| budget.reserve(10, NEVER).map(|_memory| ()));
            wait_for_queue(&budget, 2);
            sleep(3 * CANCEL_INTERVAL);
            // The small job fits, but it does not overtake the large one.
            assert!(!small.is_finished());

            let start = Instant::now();
            cancelled.store(true, SeqCst);
            assert!(matches!(large.join().unwrap(), Err(ImageError::Cancelled)));
            assert!(small.join().unwrap().is_ok());
            assert!(start.elapsed() < Duration::from_secs(1));
        });
    }
}
