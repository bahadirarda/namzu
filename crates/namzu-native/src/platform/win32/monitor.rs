//! Watching the desk without a global hook: that a person used the keyboard or
//! the mouse, and which window came to the front.
//!
//! Input is learned through Raw Input registered with `RIDEV_INPUTSINK` on a
//! message-only window. A `WM_INPUT` message is read through its header only
//! (`RID_HEADER`): the header says which class of device sent it and whether
//! the system synthesised it (`hDevice` is null for `SendInput`). The body of
//! the message, where a key or a button would be, is never requested, so
//! nothing here can know what a person typed. There is no `SetWindowsHookEx`,
//! and no code of this helper runs inside another program.
//!
//! The one key the monitor knows is Escape, and only as a registered system
//! hotkey (`RegisterHotKey` with `VK_ESCAPE` on the same message-only window):
//! the system sends `WM_HOTKEY` when it is pressed and says nothing about any
//! other key, and no key is read from it. The hotkey is given back on
//! `lease.end`, around the helper's own Escape, on `monitor.stop` and when the
//! thread ends. It is held only between `lease.begin` and `lease.end`, so
//! outside a burst a person's Escape reaches their own program; while it is
//! held the system keeps an Escape press from the program in front. When
//! another program owns it the registration fails, the burst runs without it
//! and says so (`escapeAvailable: false`).
//!
//! The foreground is followed with `SetWinEventHook(EVENT_SYSTEM_FOREGROUND)`,
//! delivered to this thread's message loop.
//!
//! One thread does all of it and nothing else. Events go into a
//! [`MonitorLog`], which the `monitor.poll` op and the lease read.

use namzu_native_core::monitor::{
    Device, EscapeWatch, Hook, HotkeySource, MonitorLog, MonitorPollReply, MonitorStartRequest,
};
use namzu_native_core::window_id;
use std::cell::RefCell;
use std::collections::VecDeque;
use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::mpsc::{Sender, channel};
use std::sync::{Mutex, MutexGuard, OnceLock};
use std::thread::JoinHandle;
use std::time::Duration;
use std::time::Instant;
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::Accessibility::{HWINEVENTHOOK, SetWinEventHook, UnhookWinEvent};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    MOD_NOREPEAT, RegisterHotKey, UnregisterHotKey, VK_ESCAPE,
};
use windows::Win32::UI::Input::{
    GetRawInputData, HRAWINPUT, RAWINPUTDEVICE, RAWINPUTHEADER, RID_HEADER, RIDEV_INPUTSINK,
    RIDEV_REMOVE, RIM_TYPEKEYBOARD, RIM_TYPEMOUSE, RegisterRawInputDevices,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetForegroundWindow,
    GetMessageW, HWND_MESSAGE, MSG, PM_NOREMOVE, PeekMessageW, PostThreadMessageW,
    RegisterClassExW, TranslateMessage, UnregisterClassW, WINDOW_EX_STYLE, WINDOW_STYLE, WM_APP,
    WM_HOTKEY, WM_INPUT, WM_QUIT, WNDCLASSEXW,
};
use windows::core::w;

use super::enumerate;

const EVENT_SYSTEM_FOREGROUND: u32 = 3;
const WINEVENT_OUTOFCONTEXT: u32 = 0;
/// The usage page and usages of the generic desktop keyboard and mouse.
const USAGE_PAGE_GENERIC: u16 = 0x01;
const USAGE_MOUSE: u16 = 0x02;
const USAGE_KEYBOARD: u16 = 0x06;
/// The id of the one hotkey, on the monitor's own window.
const ESCAPE_HOTKEY: i32 = 1;

/// `RegisterHotKey` for Escape on the monitor's window.
struct EscapeHotkey {
    window: HWND,
}

impl HotkeySource for EscapeHotkey {
    fn register(&mut self) -> bool {
        // SAFETY: the window belongs to this thread, which also unregisters.
        unsafe {
            RegisterHotKey(
                Some(self.window),
                ESCAPE_HOTKEY,
                MOD_NOREPEAT,
                u32::from(VK_ESCAPE.0),
            )
        }
        .is_ok()
    }

    fn unregister(&mut self) {
        // SAFETY: as above.
        let _ = unsafe { UnregisterHotKey(Some(self.window), ESCAPE_HOTKEY) };
    }
}

/// Sent to the monitor thread to hold or give back the hotkey (`RegisterHotKey`
/// belongs to the thread that owns the window).
const WM_ESCAPE_CMD: u32 = WM_APP + 1;
/// The monitor thread, 0 while none runs.
static ESCAPE_THREAD: AtomicU32 = AtomicU32::new(0);
/// What the monitor thread was asked, and where to say how it went.
static ESCAPE_COMMANDS: Mutex<VecDeque<(bool, Sender<bool>)>> = Mutex::new(VecDeque::new());
/// How long a hold or release waits for the monitor thread.
const ESCAPE_WAIT: Duration = Duration::from_secs(2);

fn escape_command(arm: bool) -> bool {
    let thread = ESCAPE_THREAD.load(Ordering::SeqCst);
    if thread == 0 {
        return false;
    }
    let (tx, rx) = channel();
    ESCAPE_COMMANDS
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .push_back((arm, tx));
    // SAFETY: a plain post to a thread of this process.
    let posted = unsafe { PostThreadMessageW(thread, WM_ESCAPE_CMD, WPARAM(0), LPARAM(0)) }.is_ok();
    if !posted {
        ESCAPE_COMMANDS
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .pop_back();
        return false;
    }
    rx.recv_timeout(ESCAPE_WAIT).unwrap_or(false)
}

/// Holds the Escape hotkey for a burst. True when it is held (it is not when
/// another program owns it, or no monitor runs).
pub fn arm_escape() -> bool {
    escape_command(true)
}

/// Gives the hotkey back, and waits until it is, so the count read next is final.
pub fn disarm_escape() {
    let _ = escape_command(false);
}

/// Runs on the monitor thread: answers every waiting hold or release.
fn serve_escape_commands() {
    loop {
        let next = ESCAPE_COMMANDS
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .pop_front();
        let Some((arm, reply)) = next else { return };
        let held = ESCAPE.with(|slot| {
            slot.borrow_mut().as_mut().is_some_and(|watch| {
                if arm {
                    watch.arm()
                } else {
                    watch.disarm();
                    false
                }
            })
        });
        let _ = reply.send(held);
    }
}

thread_local! {
    /// The Escape hotkey, held by the monitor's thread (the only one that gets `WM_HOTKEY`).
    static ESCAPE: RefCell<Option<EscapeWatch<EscapeHotkey>>> = const { RefCell::new(None) };
}

fn log() -> MutexGuard<'static, MonitorLog> {
    static LOG: OnceLock<Mutex<MonitorLog>> = OnceLock::new();
    match LOG.get_or_init(|| Mutex::new(MonitorLog::new())).lock() {
        Ok(g) => g,
        Err(p) => p.into_inner(),
    }
}

fn epoch() -> &'static Instant {
    static EPOCH: OnceLock<Instant> = OnceLock::new();
    EPOCH.get_or_init(Instant::now)
}

fn now_ms() -> u64 {
    epoch().elapsed().as_millis() as u64
}

/// The window (as `window_id` counts it) the monitor last recorded as in front,
/// or 0 before there is one.
static LAST_FRONT: AtomicU64 = AtomicU64::new(0);
/// The foreground is being watched, so a poll checks it against what was recorded.
static WATCHING_FOREGROUND: AtomicBool = AtomicBool::new(false);

/// The top-level window in front now, or `None` when there is none.
fn front_root() -> Option<HWND> {
    // SAFETY: a plain query.
    let fg = unsafe { GetForegroundWindow() };
    (!fg.0.is_null()).then(|| enumerate::root(fg).0)
}

/// Records `root` as having come to the front, unless it is the window the
/// monitor already recorded (an event and a poll's own check can both see one change).
fn record_front(root: HWND) {
    let value = enumerate::hwnd_value(root);
    if LAST_FRONT.swap(value, Ordering::SeqCst) == value {
        return;
    }
    let id = window_id::format(value, enumerate::pid_of(root));
    log().record_foreground(now_ms(), id);
}

/// Escape presses counted so far.
pub fn escapes() -> u64 {
    log().escapes()
}

/// A person's input events counted so far (all of them, from the start of the helper's monitor).
pub fn person_inputs() -> u64 {
    log().inputs()
}

/// A person's keyboard events counted so far.
pub fn person_keys() -> u64 {
    log().keys()
}

/// The log as `monitor.poll` reports it.
pub fn poll(since: Option<u64>) -> MonitorPollReply {
    // The system is not guaranteed to deliver every foreground event to an
    // out-of-context hook (a change can come with none), so what is in front
    // is also read here, and a change the hook did not report is recorded.
    if WATCHING_FOREGROUND.load(Ordering::SeqCst) {
        if let Some(front) = front_root() {
            record_front(front);
        }
    }
    log().poll(since, now_ms())
}

pub struct Monitor {
    thread_id: u32,
    join: Option<JoinHandle<()>>,
    pub input: bool,
    pub foreground: bool,
    /// The Escape hotkey is registered.
    pub escape: bool,
}

unsafe extern "system" fn on_foreground(
    _hook: HWINEVENTHOOK,
    event: u32,
    hwnd: HWND,
    _id_object: i32,
    _id_child: i32,
    _thread: u32,
    _time: u32,
) {
    if event != EVENT_SYSTEM_FOREGROUND || hwnd.0.is_null() {
        return;
    }
    record_front(enumerate::root(hwnd).0);
}

unsafe extern "system" fn wnd_proc(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if message == WM_HOTKEY && wparam.0 == ESCAPE_HOTKEY as usize {
        ESCAPE.with(|w| {
            if let Some(watch) = w.borrow().as_ref() {
                watch.pressed(now_ms(), &mut log());
            }
        });
        return LRESULT(0);
    }
    if message == WM_INPUT {
        // The header alone: which device class, and whether the system made it up.
        let mut header = RAWINPUTHEADER::default();
        let size = std::mem::size_of::<RAWINPUTHEADER>() as u32;
        let mut got = size;
        // SAFETY: `header` is `size` bytes, as the call is told.
        let n = unsafe {
            GetRawInputData(
                HRAWINPUT(lparam.0 as *mut c_void),
                RID_HEADER,
                Some(&mut header as *mut RAWINPUTHEADER as *mut c_void),
                &mut got,
                size,
            )
        };
        if n == size {
            let device = match header.dwType {
                t if t == RIM_TYPEKEYBOARD.0 => Some(Device::Keyboard),
                t if t == RIM_TYPEMOUSE.0 => Some(Device::Mouse),
                _ => None,
            };
            if let Some(device) = device {
                log().record_input(now_ms(), device, header.hDevice.is_invalid());
            }
        }
    }
    // The system cleans up after a message sent to an input sink in here.
    // SAFETY: the arguments are the ones the system gave this procedure.
    unsafe { DefWindowProcW(hwnd, message, wparam, lparam) }
}

impl Monitor {
    /// Starts the thread. `None` when it did not come up at all; `input` and
    /// `foreground` say which of the two things are being watched.
    pub fn start(request: &MonitorStartRequest) -> Option<Monitor> {
        let want_input = request.wants(Hook::Input);
        let want_foreground = request.wants(Hook::Foreground);
        let want_escape = request.wants(Hook::Escape);
        let _ = epoch();
        let (ready_tx, ready_rx) = channel::<(u32, bool, bool, bool)>();
        let join = std::thread::Builder::new()
            .name("namzu-native-monitor".to_owned())
            .spawn(move || run(want_input, want_foreground, want_escape, ready_tx))
            .ok()?;
        let (thread_id, input, foreground, escape) = ready_rx.recv().ok()?;
        WATCHING_FOREGROUND.store(foreground, Ordering::SeqCst);
        Some(Monitor {
            thread_id,
            join: Some(join),
            input,
            foreground,
            escape,
        })
    }

    /// Stops watching and waits for the thread to finish.
    pub fn stop(mut self) {
        WATCHING_FOREGROUND.store(false, Ordering::SeqCst);
        // SAFETY: a plain post to a thread of this process.
        unsafe {
            let _ = PostThreadMessageW(self.thread_id, WM_QUIT, WPARAM(0), LPARAM(0));
        }
        if let Some(join) = self.join.take() {
            let _ = join.join();
        }
    }
}

fn run(
    want_input: bool,
    want_foreground: bool,
    want_escape: bool,
    ready: std::sync::mpsc::Sender<(u32, bool, bool, bool)>,
) {
    // SAFETY: the calls below follow their documented contracts; handles made
    // here are released here before the thread ends.
    unsafe {
        let mut msg = MSG::default();
        // Touching the queue creates it, so a message posted early is kept.
        let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
        let class = WNDCLASSEXW {
            cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
            lpfnWndProc: Some(wnd_proc),
            lpszClassName: w!("NamzuWinMonitor"),
            ..Default::default()
        };
        let _ = RegisterClassExW(&class);
        let window = CreateWindowExW(
            WINDOW_EX_STYLE(0),
            w!("NamzuWinMonitor"),
            w!(""),
            WINDOW_STYLE(0),
            0,
            0,
            0,
            0,
            Some(HWND_MESSAGE),
            None,
            None,
            None,
        )
        .ok();
        let mut input = false;
        if want_input {
            if let Some(w) = window {
                let list = [USAGE_KEYBOARD, USAGE_MOUSE].map(|usage| RAWINPUTDEVICE {
                    usUsagePage: USAGE_PAGE_GENERIC,
                    usUsage: usage,
                    dwFlags: RIDEV_INPUTSINK,
                    hwndTarget: w,
                });
                input =
                    RegisterRawInputDevices(&list, std::mem::size_of::<RAWINPUTDEVICE>() as u32)
                        .is_ok();
            }
        }
        // A hotkey that is refused (another program owns it) leaves the monitor
        // running; `escape` says so.
        let escape = match window {
            Some(w) => {
                // Asked for once to learn whether it can be had, and given back at
                // once: a burst holds it, nothing else does.
                let mut watch = EscapeWatch::new(EscapeHotkey { window: w }, want_escape);
                let granted = watch.probe();
                ESCAPE.with(|slot| *slot.borrow_mut() = Some(watch));
                granted
            }
            None => false,
        };
        let mut hook = HWINEVENTHOOK::default();
        if want_foreground {
            // What is in front at the start is not a change, so it is not recorded.
            LAST_FRONT.store(
                front_root().map_or(0, enumerate::hwnd_value),
                Ordering::SeqCst,
            );
            hook = SetWinEventHook(
                EVENT_SYSTEM_FOREGROUND,
                EVENT_SYSTEM_FOREGROUND,
                None,
                Some(on_foreground),
                0,
                0,
                WINEVENT_OUTOFCONTEXT,
            );
        }
        let _ = ready.send((GetCurrentThreadId(), input, !hook.0.is_null(), escape));
        ESCAPE_THREAD.store(GetCurrentThreadId(), Ordering::SeqCst);
        while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
            if msg.hwnd.0.is_null() && msg.message == WM_ESCAPE_CMD {
                serve_escape_commands();
                continue;
            }
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        if input {
            let list = [USAGE_KEYBOARD, USAGE_MOUSE].map(|usage| RAWINPUTDEVICE {
                usUsagePage: USAGE_PAGE_GENERIC,
                usUsage: usage,
                dwFlags: RIDEV_REMOVE,
                hwndTarget: HWND::default(),
            });
            let _ = RegisterRawInputDevices(&list, std::mem::size_of::<RAWINPUTDEVICE>() as u32);
        }
        // Giving the hotkey back is the watch's drop; the window is still there to name it.
        ESCAPE_THREAD.store(0, Ordering::SeqCst);
        ESCAPE.with(|slot| slot.borrow_mut().take());
        // Anyone still waiting for an answer gets "not held".
        ESCAPE_COMMANDS
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clear();
        if !hook.0.is_null() {
            let _ = UnhookWinEvent(hook);
        }
        if let Some(w) = window {
            let _ = DestroyWindow(w);
        }
        let _ = UnregisterClassW(w!("NamzuWinMonitor"), None);
    }
}
