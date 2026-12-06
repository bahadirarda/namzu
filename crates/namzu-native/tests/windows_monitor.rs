//! The monitor and the presence overlay on a real desktop, on Windows only.
//!
//! The test makes windows of its own and drives the helper as a program, as
//! the CLI does. Raw Input is told apart by what it does here: the helper's
//! own `SendInput` is input the system synthesised, so it must arrive as
//! `injected` and as a device class only, with nothing of what was typed.
//! A runner has no person at it, so a person's own input (`inputs`) stays
//! zero; the unit tests of `namzu-native-core` cover how it is counted.
//!
//! Where the test must wait for the helper's thread to see a message it asks
//! again, and every such wait has a generous bound (`WAIT_BOUND`) after which
//! it panics naming the section and the last reply. The bound changes no
//! outcome on a healthy runner: a wait that is going to succeed does so in
//! milliseconds, so the bound is only ever reached by a hang, which then ends
//! as a fast, explained failure instead of the job's 20-minute limit.
#![cfg(windows)]

mod common;

use common::{Helper, hello};
use namzu_native_core::dpi::Point;
use namzu_native_core::foreground::{ForegroundSetRequest, LeaseBeginRequest, LeaseEndRequest};
use namzu_native_core::input::InputRequest;
use namzu_native_core::monitor::{
    Device, Kind, MonitorPollReply, MonitorPollRequest, MonitorStartRequest,
};
use namzu_native_core::presence::{PresenceActRequest, PresenceKind};
use namzu_native_core::protocol::{ReplyBody, Request};
use namzu_native_core::window_id;
use std::sync::mpsc::channel;
use windows::Win32::Foundation::{HWND, LPARAM, RECT, WPARAM};
use windows::Win32::Graphics::Dwm::{DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute};
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::HiDpi::{
    DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetProcessDpiAwarenessContext,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    INPUT, INPUT_0, INPUT_KEYBOARD, KEYBD_EVENT_FLAGS, KEYBDINPUT, KEYEVENTF_KEYUP, MOD_NOREPEAT,
    RegisterHotKey, SendInput, UnregisterHotKey, VK_ESCAPE,
};
use windows::Win32::UI::Input::{
    GetRawInputDeviceList, RAWINPUTDEVICELIST, RID_DEVICE_INFO_TYPE, RIM_TYPEKEYBOARD,
    RIM_TYPEMOUSE,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GWL_EXSTYLE, GetClassNameW,
    GetForegroundWindow, GetMessageW, GetWindowDisplayAffinity, GetWindowLongPtrW, GetWindowRect,
    GetWindowThreadProcessId, IsWindowVisible, MSG, PostThreadMessageW, RegisterClassExW,
    TranslateMessage, WDA_NONE, WINDOW_EX_STYLE, WM_QUIT, WNDCLASSEXW, WS_EX_APPWINDOW,
    WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT, WS_OVERLAPPEDWINDOW,
    WS_VISIBLE,
};
use windows::core::w;

/// Whether this process can register Escape for itself (and gives it back at once).
fn can_register_escape() -> bool {
    // SAFETY: a plain register and unregister on this thread's queue.
    unsafe {
        let ok = RegisterHotKey(None, 0x4e5a, MOD_NOREPEAT, u32::from(VK_ESCAPE.0)).is_ok();
        if ok {
            let _ = UnregisterHotKey(None, 0x4e5a);
        }
        ok
    }
}

/// Presses and releases Escape the way a keyboard would, from outside the helper.
fn press_escape() {
    let key = |up: bool| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: VK_ESCAPE,
                dwFlags: if up {
                    KEYEVENTF_KEYUP
                } else {
                    KEYBD_EVENT_FLAGS(0)
                },
                ..Default::default()
            },
        },
    };
    let batch = [key(false), key(true)];
    // SAFETY: two well-formed records.
    let sent = unsafe { SendInput(&batch, std::mem::size_of::<INPUT>() as i32) };
    assert_eq!(sent, 2, "the system took the Escape press");
}

unsafe extern "system" fn wnd_proc(
    h: HWND,
    m: u32,
    wp: WPARAM,
    lp: LPARAM,
) -> windows::Win32::Foundation::LRESULT {
    unsafe { DefWindowProcW(h, m, wp, lp) }
}

/// A top-level window on its own thread, with its message loop.
struct TestWindow {
    hwnd: isize,
    thread_id: u32,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl TestWindow {
    fn new(x: i32) -> TestWindow {
        let (tx, rx) = channel();
        let thread = std::thread::spawn(move || unsafe {
            let class = WNDCLASSEXW {
                cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
                lpfnWndProc: Some(wnd_proc),
                lpszClassName: w!("NamzuHelperMonitorTest"),
                ..Default::default()
            };
            // The second window of the test registers the same class again, which fails and is fine.
            let _ = RegisterClassExW(&class);
            let h = CreateWindowExW(
                WINDOW_EX_STYLE(0),
                w!("NamzuHelperMonitorTest"),
                w!("Namzu monitor test window"),
                WS_OVERLAPPEDWINDOW | WS_VISIBLE,
                x,
                60,
                400,
                300,
                None,
                None,
                None,
                None,
            )
            .expect("create the test window");
            tx.send((h.0 as isize, GetCurrentThreadId())).unwrap();
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
            let _ = DestroyWindow(h);
        });
        let (hwnd, thread_id) = rx.recv().unwrap();
        TestWindow {
            hwnd,
            thread_id,
            thread: Some(thread),
        }
    }

    fn handle(&self) -> HWND {
        HWND(self.hwnd as *mut std::ffi::c_void)
    }

    fn id(&self) -> String {
        window_id::format(self.hwnd as u64, std::process::id())
    }

    fn center(&self) -> (i32, i32) {
        let mut r = RECT::default();
        unsafe {
            let _ = GetWindowRect(self.handle(), &mut r);
        }
        ((r.left + r.right) / 2, (r.top + r.bottom) / 2)
    }
}

impl Drop for TestWindow {
    fn drop(&mut self) {
        unsafe {
            let _ = PostThreadMessageW(self.thread_id, WM_QUIT, WPARAM(0), LPARAM(0));
        }
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

fn poll(h: &mut Helper, since: Option<u64>) -> MonitorPollReply {
    let ReplyBody::MonitorPoll(p) = h
        .call(Request::MonitorPoll(MonitorPollRequest { since }))
        .expect("monitor.poll")
    else {
        panic!("monitor.poll")
    };
    p
}

/// How long a wait may go on before it is called a hang. Far above anything a
/// healthy runner needs; it exists only so a hang fails fast and says where.
const WAIT_BOUND: std::time::Duration = std::time::Duration::from_secs(90);

/// Asks again until `ready` holds for what the monitor has recorded since
/// `since`, or panics, naming `section` and the last reply, after `WAIT_BOUND`.
fn poll_until(
    h: &mut Helper,
    section: &str,
    since: Option<u64>,
    ready: impl Fn(&MonitorPollReply) -> bool,
) -> MonitorPollReply {
    let started = std::time::Instant::now();
    loop {
        let p = poll(h, since);
        if ready(&p) {
            eprintln!("waited {:?} in section: {section}", started.elapsed());
            return p;
        }
        if started.elapsed() > WAIT_BOUND {
            // Everything the monitor has recorded, and which window is in front now.
            let all = poll(h, None);
            let front = unsafe { GetForegroundWindow() };
            panic!(
                "HANG in section `{section}`: no such event after {WAIT_BOUND:?}; last poll reply: {p:?}; \
                 everything recorded: {all:?}; front window now: {:#x}",
                front.0 as isize
            );
        }
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
}

/// Whether the system has a raw input device of this class (`RIM_TYPEMOUSE` or `RIM_TYPEKEYBOARD`).
fn device_exists(class: RID_DEVICE_INFO_TYPE) -> bool {
    let size = std::mem::size_of::<RAWINPUTDEVICELIST>() as u32;
    let mut count = 0u32;
    unsafe {
        if GetRawInputDeviceList(None, &mut count, size) == u32::MAX || count == 0 {
            return false;
        }
        let mut list = vec![RAWINPUTDEVICELIST::default(); count as usize];
        let got = GetRawInputDeviceList(Some(list.as_mut_ptr()), &mut count, size);
        got != u32::MAX && list[..got as usize].iter().any(|d| d.dwType == class)
    }
}

fn class_of(h: HWND) -> String {
    let mut buf = [0u16; 64];
    let n = unsafe { GetClassNameW(h, &mut buf) };
    String::from_utf16_lossy(&buf[..n.max(0) as usize])
}

fn overlay_window(value: u64) -> HWND {
    HWND(value as usize as *mut std::ffi::c_void)
}

#[test]
fn the_monitor_sees_input_without_its_content_and_the_overlay_is_plain_to_capture() {
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    }
    let a = TestWindow::new(40);
    let b = TestWindow::new(480);
    let mut h = Helper::start();
    let hi = hello(&mut h);
    for cap in ["monitor", "rawinput", "presence"] {
        assert!(hi.caps.iter().any(|c| c == cap), "missing cap {cap}");
    }

    eprintln!("section: before the monitor runs");
    // --- before the monitor runs ------------------------------------------------
    let refused = h
        .call(Request::MonitorPoll(MonitorPollRequest { since: None }))
        .unwrap_err();
    assert_eq!(refused.code, "bad_request");
    // A burst with no monitor says nothing about a person's input.
    let ReplyBody::LeaseBegin(_) = h
        .call(Request::LeaseBegin(LeaseBeginRequest::default()))
        .unwrap()
    else {
        panic!("lease.begin")
    };
    let ReplyBody::LeaseEnd(end) = h
        .call(Request::LeaseEnd(LeaseEndRequest {
            restore: false,
            keep_cursor: None,
            release: None,
        }))
        .unwrap()
    else {
        panic!("lease.end")
    };
    assert_eq!(end.inputs_during, None);

    // --- the monitor starts and says what it watches ------------------------------
    let ReplyBody::MonitorStart(started) = h
        .call(Request::MonitorStart(MonitorStartRequest::default()))
        .unwrap()
    else {
        panic!("monitor.start")
    };
    assert!(started.input, "raw input is registered");
    assert!(started.foreground, "the foreground hook is set");
    let ReplyBody::MonitorStart(again) = h
        .call(Request::MonitorStart(MonitorStartRequest::default()))
        .unwrap()
    else {
        panic!("monitor.start")
    };
    assert_eq!(again, started, "a second start changes nothing");

    eprintln!(
        "section: raw input (mouse device: {}, keyboard device: {})",
        device_exists(RIM_TYPEMOUSE),
        device_exists(RIM_TYPEKEYBOARD)
    );
    // --- raw input: the helper's own SendInput arrives as synthesised, by device only -
    let base = poll(&mut h, None).seq;
    let ReplyBody::LeaseBegin(begun) = h
        .call(Request::LeaseBegin(LeaseBeginRequest::default()))
        .unwrap()
    else {
        panic!("lease.begin")
    };
    // The hotkey is held for the burst only, and is held when it could be had.
    let held = begun.escape_available == Some(true);
    assert_eq!(
        begun.escape_available,
        Some(started.escape_available),
        "{begun:?}"
    );
    let (x, y) = a.center();
    h.call(Request::Input(InputRequest::Click {
        x,
        y,
        button: None,
        count: None,
    }))
    .expect("click");
    // The system raises a raw mouse event only when a mouse device exists; a
    // runner may have none, and then nothing would ever arrive to wait for.
    let mouse = if device_exists(RIM_TYPEMOUSE) {
        poll_until(&mut h, "raw mouse event", Some(base), |p| {
            p.events
                .iter()
                .any(|e| e.kind == Kind::Input && e.device == Some(Device::Mouse))
        })
    } else {
        eprintln!("no mouse device on this machine: not waiting for a raw mouse event");
        poll(&mut h, Some(base))
    };
    assert_eq!(mouse.inputs, 0, "no person is at a runner");
    assert!(
        mouse
            .events
            .iter()
            .filter(|e| e.kind == Kind::Input)
            .all(|e| e.injected == Some(true)),
        "{mouse:?}"
    );
    eprintln!("section: mouse seen");
    let typed = "qzxjk";
    h.call(Request::Input(InputRequest::Type { text: typed.into() }))
        .expect("type");
    // A runner has no keyboard device, so the system may report no raw
    // keyboard event for injected keys at all: the test does not wait for one.
    // Whatever the monitor has recorded must carry nothing of what was typed.
    h.call(Request::Input(InputRequest::Key { keys: "f13".into() }))
        .expect("key");
    let keys = poll(&mut h, Some(base));
    let line = serde_json::to_string(&keys).unwrap();
    assert!(!line.contains(typed), "what was typed is not in {line}");
    assert!(
        !line.contains("\"key\"") && !line.contains("vkey") && !line.contains("scan"),
        "{line}"
    );
    // The Escape hotkey. The helper's own Escape reaches the program and is not
    // a stop: the hotkey is given back for it.
    h.call(Request::Input(InputRequest::Key {
        keys: "escape".into(),
    }))
    .expect("escape");
    assert_eq!(
        poll(&mut h, Some(base)).escapes,
        0,
        "the helper's own Escape"
    );
    if held {
        // Held for the burst: another owner cannot have it.
        assert!(!can_register_escape(), "held during the burst");
        // A person's Escape (made here, outside the helper) is reported as an
        // event and a count, with no key in them.
        press_escape();
        let esc = poll_until(&mut h, "an Escape press", Some(base), |p| p.escapes >= 1);
        assert!(esc.events.iter().any(|e| e.kind == Kind::Escape), "{esc:?}");
        assert!(
            !serde_json::to_string(&esc).unwrap().contains("vkey"),
            "{esc:?}"
        );
    } else {
        eprintln!("the Escape hotkey is not ours on this machine: not waiting for a press");
    }
    // The burst counts a person's input only: the helper's own is left out.
    let ReplyBody::LeaseEnd(end) = h
        .call(Request::LeaseEnd(LeaseEndRequest {
            restore: false,
            keep_cursor: None,
            release: None,
        }))
        .unwrap()
    else {
        panic!("lease.end")
    };
    assert_eq!(end.inputs_during, Some(0));
    assert_eq!(end.person_input_during_burst, Some(false));
    assert_eq!(end.escapes_during, Some(u64::from(held)), "{end:?}");
    // Given back with the burst: outside it the key is anyone's.
    assert!(can_register_escape(), "given back after lease.end");

    eprintln!("section: foreground (a = {}, b = {})", a.id(), b.id());
    // --- foreground changes arrive --------------------------------------------------
    let mark = poll(&mut h, None).seq;
    let want_b = b.id();
    let ReplyBody::ForegroundSet(set_b) = h
        .call(Request::ForegroundSet(ForegroundSetRequest {
            window_id: want_b.clone(),
        }))
        .expect("foreground.set")
    else {
        panic!("foreground.set")
    };
    eprintln!("foreground.set b replied {set_b:?}");
    assert!(set_b.raised, "{set_b:?}");
    // The system raises a foreground event only when the front changed, so
    // that is the only case a test may wait for one.
    if set_b.changed {
        let seen_b = poll_until(&mut h, "foreground event for window b", Some(mark), |p| {
            p.events.iter().any(|e| {
                e.kind == Kind::Foreground && e.window_id.as_deref() == Some(want_b.as_str())
            })
        });
        eprintln!("section: foreground b seen");
        assert!(seen_b.foreground_changes > 0);
    } else {
        eprintln!("window b was in front already: no event to wait for");
    }
    let mark = poll(&mut h, None).seq;
    let want_a = a.id();
    let ReplyBody::ForegroundSet(set_a) = h
        .call(Request::ForegroundSet(ForegroundSetRequest {
            window_id: want_a.clone(),
        }))
        .expect("foreground.set")
    else {
        panic!("foreground.set")
    };
    eprintln!("foreground.set a replied {set_a:?}");
    if set_a.changed {
        poll_until(&mut h, "foreground event for window a", Some(mark), |p| {
            p.events.iter().any(|e| {
                e.kind == Kind::Foreground && e.window_id.as_deref() == Some(want_a.as_str())
            })
        });
    }

    eprintln!("section: stopping");
    // --- stopping ----------------------------------------------------------------------
    h.call(Request::MonitorStop).expect("monitor.stop");
    let gone = h
        .call(Request::MonitorPoll(MonitorPollRequest { since: None }))
        .unwrap_err();
    assert_eq!(gone.code, "bad_request");
    let ReplyBody::MonitorStart(restarted) = h
        .call(Request::MonitorStart(MonitorStartRequest {
            hooks: Some(vec![namzu_native_core::monitor::Hook::Foreground]),
        }))
        .unwrap()
    else {
        panic!("monitor.start")
    };
    assert!(restarted.foreground && !restarted.input, "{restarted:?}");
    h.call(Request::MonitorStop).expect("monitor.stop");

    eprintln!("section: presence");
    // --- the presence overlay ----------------------------------------------------------
    let (cx, cy) = a.center();
    let ReplyBody::PresenceAct(shown) = h
        .call(Request::PresenceAct(PresenceActRequest {
            window_id: a.id(),
            kind: PresenceKind::Click,
            at: Some(Point { x: cx, y: cy }),
        }))
        .expect("presence.act")
    else {
        panic!("presence.act")
    };
    let helper_pid = h.child.id();
    for (name, value) in [
        ("cursor", shown.cursor_window),
        ("frame", shown.frame_window),
    ] {
        let w = overlay_window(value);
        assert_eq!(class_of(w), "NamzuWinPresence", "{name}");
        let mut pid = 0u32;
        unsafe {
            GetWindowThreadProcessId(w, Some(&mut pid));
        }
        assert_eq!(pid, helper_pid, "{name} belongs to the helper");
        let ex = unsafe { GetWindowLongPtrW(w, GWL_EXSTYLE) } as u32;
        for (flag, what) in [
            (WS_EX_LAYERED.0, "layered"),
            (WS_EX_TRANSPARENT.0, "click-through"),
            (WS_EX_NOACTIVATE.0, "never activated"),
            (WS_EX_TOOLWINDOW.0, "a tool window"),
        ] {
            assert!(ex & flag != 0, "{name} is not {what}: {ex:#x}");
        }
        assert!(ex & WS_EX_APPWINDOW.0 == 0, "{name} stays off the taskbar");
        // The overlay is not hidden from screen capture.
        let mut affinity = 0u32;
        unsafe {
            GetWindowDisplayAffinity(w, &mut affinity).expect("read the display affinity");
        }
        assert_eq!(affinity, WDA_NONE.0, "{name} is excluded from capture");
        assert!(unsafe { IsWindowVisible(w).as_bool() }, "{name} is shown");
    }
    // The frame sits on the operated window.
    let mut want = RECT::default();
    unsafe {
        DwmGetWindowAttribute(
            a.handle(),
            DWMWA_EXTENDED_FRAME_BOUNDS,
            &mut want as *mut RECT as *mut std::ffi::c_void,
            std::mem::size_of::<RECT>() as u32,
        )
        .expect("the window's frame");
    }
    let mut got = RECT::default();
    unsafe {
        GetWindowRect(overlay_window(shown.frame_window), &mut got).expect("the frame's rectangle");
    }
    assert_eq!(
        (got.left, got.top, got.right, got.bottom),
        (want.left, want.top, want.right, want.bottom)
    );
    // A second action reuses the same two windows.
    let ReplyBody::PresenceAct(second) = h
        .call(Request::PresenceAct(PresenceActRequest {
            window_id: a.id(),
            kind: PresenceKind::Type,
            at: None,
        }))
        .unwrap()
    else {
        panic!("presence.act")
    };
    assert_eq!(second, shown);
    // A window that is gone is refused.
    let missing = h
        .call(Request::PresenceAct(PresenceActRequest {
            window_id: "w:0000000000000abc".into(),
            kind: PresenceKind::Click,
            at: None,
        }))
        .unwrap_err();
    assert_eq!(missing.code, "not_found");
    h.call(Request::PresenceHide).expect("presence.hide");
    for value in [shown.cursor_window, shown.frame_window] {
        assert!(
            !unsafe { IsWindowVisible(overlay_window(value)).as_bool() },
            "hidden"
        );
    }
}
