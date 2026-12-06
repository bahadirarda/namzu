//! The screen-edge glow: one layered, click-through, never-activated,
//! always-on-top window per monitor that shows a person that a computer-use
//! run is going on, whichever program they are looking at.
//!
//! Each window is asked to be left out of every screen capture
//! (`WDA_EXCLUDEFROMCAPTURE`, Windows 10 version 2004 and later), so the model
//! never sees it. Where the system cannot do that, the windows draw only a thin
//! ring and are hidden for the length of a screen or region capture
//! ([`Glow::suspend`]).
//!
//! What is drawn, and when, comes from [`namzu_native_core::presence`]
//! (`GlowAnimator`, `render_glow`); this file owns the windows. One thread owns
//! them and pumps messages. The helper dying closes the windows with it, and a
//! parent that stays silent for 5 s turns the glow off by the animator's own
//! watchdog, so a crashed parent never leaves it on the screen.

use namzu_native_core::presence::{GlowAnimator, constant_alpha, render_glow};
use namzu_native_core::protocol::Rect;
use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::Instant;
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::WindowsAndMessaging::{
    DefWindowProcW, DispatchMessageW, GetMessageW, HWND_TOPMOST, KillTimer, MSG, PM_NOREMOVE,
    PeekMessageW, PostThreadMessageW, RegisterClassExW, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
    SetTimer, SetWindowPos, TranslateMessage, UnregisterClassW, WM_APP, WM_DISPLAYCHANGE, WM_QUIT,
    WM_TIMER, WNDCLASSEXW,
};
use windows::core::w;

use super::enumerate;
use super::presence::Layer;

const WM_COMMANDS: u32 = WM_APP + 1;
/// About 30 frames a second: the glow only changes its strength.
const TICK_MS: u32 = 33;

/// Set by the window procedure when the monitors changed; the thread rebuilds its windows.
static DISPLAYS_CHANGED: AtomicBool = AtomicBool::new(false);

enum Cmd {
    On {
        dim: bool,
        done: Sender<(u32, bool)>,
    },
    Off {
        done: Sender<()>,
    },
    Beat {
        done: Sender<()>,
    },
    Suspend {
        suspended: bool,
        done: Sender<()>,
    },
}

pub struct Glow {
    thread_id: u32,
    queue: Arc<Mutex<VecDeque<Cmd>>>,
    join: Mutex<Option<JoinHandle<()>>>,
    /// Whether the last `on` could keep the windows out of capture.
    excluded: AtomicBool,
}

impl Glow {
    pub fn start() -> Option<Glow> {
        let queue: Arc<Mutex<VecDeque<Cmd>>> = Arc::new(Mutex::new(VecDeque::new()));
        let (ready_tx, ready_rx) = channel::<u32>();
        let worker = Arc::clone(&queue);
        let join = std::thread::Builder::new()
            .name("namzu-native-glow".to_owned())
            .spawn(move || run(worker, ready_tx))
            .ok()?;
        let thread_id = ready_rx.recv().ok()?;
        Some(Glow {
            thread_id,
            queue,
            join: Mutex::new(Some(join)),
            excluded: AtomicBool::new(true),
        })
    }

    fn call<T>(&self, make: impl FnOnce(Sender<T>) -> Cmd) -> Option<T> {
        let (tx, rx) = channel();
        self.queue.lock().ok()?.push_back(make(tx));
        // SAFETY: a plain post to a thread of this process.
        unsafe {
            PostThreadMessageW(self.thread_id, WM_COMMANDS, WPARAM(0), LPARAM(0)).ok()?;
        }
        rx.recv().ok()
    }

    /// Shows the glow on every monitor, or changes whether it waits. How many
    /// monitors got a window, and whether they are kept out of capture.
    pub fn on(&self, dim: bool) -> Option<(u32, bool)> {
        let got = self.call(|done| Cmd::On { dim, done })?;
        self.excluded.store(got.1, Ordering::Relaxed);
        Some(got)
    }

    pub fn off(&self) {
        let _ = self.call(|done| Cmd::Off { done });
    }

    pub fn heartbeat(&self) {
        let _ = self.call(|done| Cmd::Beat { done });
    }

    /// True when a capture of the screen needs the glow hidden first.
    pub fn must_hide_for_capture(&self) -> bool {
        !self.excluded.load(Ordering::Relaxed)
    }

    /// Hides the windows for the length of a screen capture (and shows them again after).
    pub fn suspend(&self, suspended: bool) {
        let _ = self.call(|done| Cmd::Suspend { suspended, done });
    }

    /// Ends the thread; its windows go with it.
    pub fn stop(&self) {
        // SAFETY: a plain post to a thread of this process.
        unsafe {
            let _ = PostThreadMessageW(self.thread_id, WM_QUIT, WPARAM(0), LPARAM(0));
        }
        let join = self.join.lock().ok().and_then(|mut j| j.take());
        if let Some(join) = join {
            let _ = join.join();
        }
    }
}

unsafe extern "system" fn wnd_proc(h: HWND, m: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    if m == WM_DISPLAYCHANGE {
        DISPLAYS_CHANGED.store(true, Ordering::SeqCst);
    }
    // SAFETY: the arguments are the ones the system gave this procedure.
    unsafe { DefWindowProcW(h, m, w, l) }
}

/// One monitor's window and what is on it.
struct Pane {
    layer: Layer,
    bounds: Rect,
    scale: f64,
    /// What the bitmap was drawn for: width, height, ring only.
    key: Option<(u32, u32, bool)>,
    /// The last constant alpha put on screen.
    alpha: Option<u8>,
}

struct State {
    panes: Vec<Pane>,
    anim: GlowAnimator,
    excluded: bool,
    suspended: bool,
    timer: usize,
    started: Instant,
}

impl State {
    fn now(&self) -> f64 {
        self.started.elapsed().as_secs_f64() * 1000.0
    }

    fn destroy_panes(&mut self) {
        for pane in &mut self.panes {
            pane.layer.destroy();
        }
        self.panes.clear();
    }

    /// One window per monitor, as the system lists them now.
    fn build_panes(&mut self) {
        self.destroy_panes();
        let mut all_excluded = true;
        for (_, display) in enumerate::monitors() {
            let Some(layer) = Layer::create(w!("NamzuWinGlow"), true) else {
                continue;
            };
            if !layer.exclude_from_capture() {
                all_excluded = false;
            }
            self.panes.push(Pane {
                layer,
                bounds: display.bounds,
                scale: display.scale,
                key: None,
                alpha: None,
            });
        }
        self.excluded = all_excluded;
    }

    fn hide_all(&mut self) {
        for pane in &mut self.panes {
            pane.layer.hide();
            pane.alpha = None;
        }
    }

    fn tick(&mut self) {
        if DISPLAYS_CHANGED.swap(false, Ordering::SeqCst) {
            self.build_panes();
        }
        let now = self.now();
        let level = if self.suspended {
            None
        } else {
            self.anim.level(now)
        };
        let Some(level) = level else {
            self.hide_all();
            if !self.anim.shown(now) {
                self.stop_timer();
            }
            return;
        };
        let alpha = constant_alpha(level);
        let ring_only = !self.excluded;
        for pane in &mut self.panes {
            let (w, h) = (
                pane.bounds.width.max(1) as u32,
                pane.bounds.height.max(1) as u32,
            );
            let key = (w, h, ring_only);
            if pane.key != Some(key) {
                let bitmap = render_glow(w, h, pane.scale, ring_only);
                if !pane.layer.paint(&bitmap) {
                    continue;
                }
                pane.key = Some(key);
                pane.alpha = None;
            }
            if pane.alpha != Some(alpha) {
                pane.layer.present((pane.bounds.x, pane.bounds.y), alpha);
                pane.alpha = Some(alpha);
            }
        }
    }

    fn keep_on_top(&self) {
        for pane in &self.panes {
            // SAFETY: a plain call on a window of this thread.
            unsafe {
                let _ = SetWindowPos(
                    pane.layer.hwnd,
                    Some(HWND_TOPMOST),
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                );
            }
        }
    }

    fn start_timer(&mut self) {
        if self.timer == 0 {
            // SAFETY: a thread timer with no callback; WM_TIMER comes to this thread's loop.
            self.timer = unsafe { SetTimer(None, 0, TICK_MS, None) };
        }
    }

    fn stop_timer(&mut self) {
        if self.timer != 0 {
            // SAFETY: the timer was made by `start_timer` on this thread.
            unsafe {
                let _ = KillTimer(None, self.timer);
            }
            self.timer = 0;
        }
    }

    fn handle(&mut self, cmd: Cmd) {
        match cmd {
            Cmd::On { dim, done } => {
                let now = self.now();
                if !self.anim.shown(now) || self.panes.is_empty() {
                    self.build_panes();
                }
                self.anim.on(now, dim);
                self.start_timer();
                self.tick();
                self.keep_on_top();
                let _ = done.send((self.panes.len() as u32, self.excluded));
            }
            Cmd::Off { done } => {
                let now = self.now();
                self.anim.off(now);
                // The fade runs on the timer.
                self.start_timer();
                let _ = done.send(());
            }
            Cmd::Beat { done } => {
                let now = self.now();
                self.anim.heartbeat(now);
                let _ = done.send(());
            }
            Cmd::Suspend { suspended, done } => {
                self.suspended = suspended;
                if suspended {
                    self.hide_all();
                } else if self.anim.shown(self.now()) {
                    self.start_timer();
                    self.tick();
                }
                let _ = done.send(());
            }
        }
    }
}

fn run(queue: Arc<Mutex<VecDeque<Cmd>>>, ready: Sender<u32>) {
    // SAFETY: the calls follow their documented contracts; every window made
    // here is destroyed here before the thread ends.
    unsafe {
        let mut msg = MSG::default();
        let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
        let class = WNDCLASSEXW {
            cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
            lpfnWndProc: Some(wnd_proc),
            lpszClassName: w!("NamzuWinGlow"),
            ..Default::default()
        };
        let _ = RegisterClassExW(&class);
        let _ = ready.send(GetCurrentThreadId());
        let mut state = State {
            panes: Vec::new(),
            anim: GlowAnimator::new(),
            excluded: true,
            suspended: false,
            timer: 0,
            started: Instant::now(),
        };
        while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
            if msg.message == WM_COMMANDS {
                loop {
                    let next = queue.lock().ok().and_then(|mut q| q.pop_front());
                    let Some(cmd) = next else { break };
                    state.handle(cmd);
                }
            } else if msg.message == WM_TIMER && msg.hwnd.0.is_null() {
                state.tick();
            } else {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
        state.stop_timer();
        state.destroy_panes();
        let _ = UnregisterClassW(w!("NamzuWinGlow"), None);
    }
}
