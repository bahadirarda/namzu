//! The one key a person holds to speak, read from the system's key state.
//!
//! There is no hook and no Raw Input body here. One thread runs from
//! `hold.start` to `hold.stop` and asks `GetAsyncKeyState` about the chosen key
//! and no other. While that key is down, and only then, it reads which other
//! keys are down too, to tell a shortcut from a hold; which key it was is not
//! kept or sent. The rules are `namzu_native_core::dictation::HoldRules`, and
//! a `hold.wait` is answered as soon as they say something.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use namzu_native_core::dictation::{HoldKey, HoldLog, HoldRules, HoldWaitReply, HoldWaitRequest};
use namzu_native_core::protocol::{ErrorCode, ReplyBody};
use windows::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;

use crate::backend::SharedResponder;

/// Between two readings of the chosen key.
const IDLE: Duration = Duration::from_millis(20);
/// Between two readings while it is held: a key tapped beside it is not missed.
const HELD: Duration = Duration::from_millis(10);

struct Waiter {
    id: u64,
    after: u64,
    until: Instant,
    responder: SharedResponder,
}

#[derive(Default)]
struct State {
    log: HoldLog,
    waiter: Option<Waiter>,
    ended: bool,
}

impl State {
    fn reply(&self, after: u64) -> ReplyBody {
        ReplyBody::HoldWait(HoldWaitReply {
            events: self.log.since(after),
            seq: self.log.seq(),
            watching: !self.ended,
        })
    }

    /// Answers the request that waits, when there is something for it.
    fn answer(&mut self, now: Instant) {
        let due = self
            .waiter
            .as_ref()
            .is_some_and(|w| self.ended || self.log.seq() > w.after || now >= w.until);
        if due {
            if let Some(w) = self.waiter.take() {
                w.responder.ok(self.reply(w.after));
            }
        }
    }
}

fn locked(state: &Mutex<State>) -> MutexGuard<'_, State> {
    match state.lock() {
        Ok(g) => g,
        Err(p) => p.into_inner(),
    }
}

fn down(vk: u16) -> bool {
    // SAFETY: a plain call.
    (unsafe { GetAsyncKeyState(i32::from(vk)) } as u16) & 0x8000 != 0
}

pub struct Hold {
    state: Arc<Mutex<State>>,
    stopping: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl Hold {
    /// Watches `key` until dropped. `None` when the thread did not start.
    pub fn start(key: HoldKey) -> Option<Hold> {
        let state = Arc::new(Mutex::new(State::default()));
        let stopping = Arc::new(AtomicBool::new(false));
        let (shared, stop) = (Arc::clone(&state), Arc::clone(&stopping));
        let thread = std::thread::Builder::new()
            .name("namzu-native-hold".to_owned())
            .spawn(move || {
                let mut rules = HoldRules::new(key);
                let vk = key.vk();
                while !stop.load(Ordering::SeqCst) {
                    let keys: Vec<u16> = if !down(vk) {
                        Vec::new()
                    } else {
                        (1..255u16).filter(|k| down(*k)).collect()
                    };
                    let said = rules.sample(&keys);
                    let mut state = locked(&shared);
                    if let Some(said) = said {
                        state.log.push(said);
                    }
                    state.answer(Instant::now());
                    drop(state);
                    std::thread::sleep(if rules.held() { HELD } else { IDLE });
                }
                let mut state = locked(&shared);
                state.ended = true;
                state.answer(Instant::now());
            })
            .ok()?;
        Some(Hold {
            state,
            stopping,
            thread: Some(thread),
        })
    }

    /// Answers `id` now when something came after `r.after`, else once something
    /// does or the wait is over. A newer wait ends the one before it.
    pub fn wait(&self, id: u64, r: &HoldWaitRequest, responder: SharedResponder) {
        let mut state = locked(&self.state);
        if let Some(older) = state.waiter.take() {
            older.responder.ok(state.reply(older.after));
        }
        let now = Instant::now();
        state.waiter = Some(Waiter {
            id,
            after: r.after.unwrap_or(0),
            until: now + Duration::from_millis(r.timeout_ms()),
            responder,
        });
        state.answer(now);
    }

    /// Answers the waiting request `target` as cancelled.
    pub fn cancel(&self, target: u64) {
        let mut state = locked(&self.state);
        if state.waiter.as_ref().is_some_and(|w| w.id == target) {
            if let Some(w) = state.waiter.take() {
                w.responder.fail(ErrorCode::Cancelled, "cancelled");
            }
        }
    }
}

impl Drop for Hold {
    fn drop(&mut self) {
        self.stopping.store(true, Ordering::SeqCst);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}
