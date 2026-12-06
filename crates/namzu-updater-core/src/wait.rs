//! How long the helper waits for Namzu to end, as a decision a test can drive
//! with numbers: no clock, no process list.

/// The old app is asked by having quit already; the helper polls this often.
pub const POLL_MS: u64 = 250;
/// Processes from the install folder get this long to end on their own.
pub const GRACE_MS: u64 = 15_000;
/// After they are ended, this long for the system to let go of their files.
pub const TERMINATE_WAIT_MS: u64 = 5_000;
/// Nothing in the wait lasts longer than this.
pub const TOTAL_MS: u64 = 30_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WaitAction {
    /// Nothing from the install folder is running.
    Done,
    /// Check again after [`POLL_MS`].
    Poll,
    /// End what is left, once.
    Terminate,
    /// Something will not end: leave the folder alone.
    GiveUp,
}

/// `elapsed_ms` since the wait began, `live` processes still running from the
/// install folder, `terminated_at` the elapsed time of the one Terminate.
pub fn decide(elapsed_ms: u64, live: usize, terminated_at: Option<u64>) -> WaitAction {
    if live == 0 {
        return WaitAction::Done;
    }
    if elapsed_ms >= TOTAL_MS {
        return WaitAction::GiveUp;
    }
    match terminated_at {
        None if elapsed_ms >= GRACE_MS => WaitAction::Terminate,
        None => WaitAction::Poll,
        Some(at) if elapsed_ms.saturating_sub(at) >= TERMINATE_WAIT_MS => WaitAction::GiveUp,
        Some(_) => WaitAction::Poll,
    }
}
