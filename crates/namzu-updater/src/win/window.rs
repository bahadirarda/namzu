//! The small progress window: a title, one line of text, a bar, no buttons and
//! no close box. It runs its own message loop on its own thread; the run posts
//! messages to it. While it exists, Windows is told why it cannot shut down.

use std::sync::Mutex;
use std::sync::atomic::{AtomicIsize, Ordering};
use std::sync::mpsc;
use std::thread::JoinHandle;

use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows_sys::Win32::Graphics::Gdi::{
    COLOR_WINDOW, DEFAULT_GUI_FONT, GetStockObject, HBRUSH, UpdateWindow,
};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::System::Shutdown::{ShutdownBlockReasonCreate, ShutdownBlockReasonDestroy};
use windows_sys::Win32::UI::Controls::{
    ICC_PROGRESS_CLASS, INITCOMMONCONTROLSEX, InitCommonControlsEx, PBM_SETPOS, PBM_SETRANGE32,
    PBS_SMOOTH, PROGRESS_CLASSW,
};
use windows_sys::Win32::UI::HiDpi::GetDpiForSystem;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetMessageW,
    GetSystemMetrics, IDC_ARROW, LoadCursorW, MSG, PostMessageW, PostQuitMessage, RegisterClassExW,
    SM_CXSCREEN, SM_CYSCREEN, SW_SHOW, SendMessageW, SetWindowTextW, ShowWindow, TranslateMessage,
    WM_APP, WM_CLOSE, WM_DESTROY, WM_SETFONT, WNDCLASSEXW, WS_CAPTION, WS_CHILD, WS_EX_TOPMOST,
    WS_POPUP, WS_VISIBLE,
};

use super::wide;

/// SS_LEFT: left-aligned static text (the style is 0).
const SS_LEFT: u32 = 0;
const SET: u32 = WM_APP + 1;
const END: u32 = WM_APP + 2;

static BAR: AtomicIsize = AtomicIsize::new(0);
static LABEL: AtomicIsize = AtomicIsize::new(0);
static TEXT: Mutex<String> = Mutex::new(String::new());

pub struct ProgressWindow {
    hwnd: isize,
    thread: Option<JoinHandle<()>>,
}

impl ProgressWindow {
    /// `None` when the window could not be made; the update goes on without it.
    pub fn open(title: &'static str, reason: &'static str) -> Option<ProgressWindow> {
        let (tx, rx) = mpsc::channel::<isize>();
        let thread = std::thread::spawn(move || {
            // SAFETY: everything the thread creates it also destroys.
            let hwnd = unsafe { create(title, reason) };
            let _ = tx.send(hwnd);
            if hwnd != 0 {
                // SAFETY: the loop belongs to the window made on this thread.
                unsafe { pump() };
            }
        });
        match rx.recv() {
            Ok(hwnd) if hwnd != 0 => Some(ProgressWindow {
                hwnd,
                thread: Some(thread),
            }),
            _ => {
                let _ = thread.join();
                None
            }
        }
    }

    pub fn set(&self, percent: u8, text: &str) {
        if let Ok(mut t) = TEXT.lock() {
            *t = text.to_string();
        }
        // SAFETY: posting to a window from another thread is what the API is for.
        unsafe {
            PostMessageW(self.hwnd as HWND, SET, percent as WPARAM, 0);
        }
    }

    pub fn close(mut self) {
        // SAFETY: as above.
        unsafe {
            PostMessageW(self.hwnd as HWND, END, 0, 0);
        }
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

unsafe extern "system" fn procedure(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    // SAFETY: called by the system with a live window.
    unsafe {
        match msg {
            SET => {
                SendMessageW(BAR.load(Ordering::Relaxed) as HWND, PBM_SETPOS, wp, 0);
                let text = TEXT.lock().map(|t| t.clone()).unwrap_or_default();
                SetWindowTextW(LABEL.load(Ordering::Relaxed) as HWND, wide(&text).as_ptr());
                0
            }
            END => {
                DestroyWindow(hwnd);
                0
            }
            // No close box, and Alt+F4 does not end the swap.
            WM_CLOSE => 0,
            WM_DESTROY => {
                ShutdownBlockReasonDestroy(hwnd);
                PostQuitMessage(0);
                0
            }
            _ => DefWindowProcW(hwnd, msg, wp, lp),
        }
    }
}

unsafe fn create(title: &str, reason: &str) -> isize {
    // SAFETY: plain window creation with strings that outlive each call.
    unsafe {
        InitCommonControlsEx(&INITCOMMONCONTROLSEX {
            dwSize: std::mem::size_of::<INITCOMMONCONTROLSEX>() as u32,
            dwICC: ICC_PROGRESS_CLASS,
        });
        let instance = GetModuleHandleW(std::ptr::null());
        let class = wide("NamzuUpdater");
        let spec = WNDCLASSEXW {
            cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
            style: 0,
            lpfnWndProc: Some(procedure),
            cbClsExtra: 0,
            cbWndExtra: 0,
            hInstance: instance,
            hIcon: std::ptr::null_mut(),
            hCursor: LoadCursorW(std::ptr::null_mut(), IDC_ARROW),
            hbrBackground: (COLOR_WINDOW as usize + 1) as HBRUSH,
            lpszMenuName: std::ptr::null(),
            lpszClassName: class.as_ptr(),
            hIconSm: std::ptr::null_mut(),
        };
        if RegisterClassExW(&spec) == 0 {
            return 0;
        }
        let scale = |v: i32| v * GetDpiForSystem() as i32 / 96;
        let (width, height) = (scale(420), scale(130));
        let x = (GetSystemMetrics(SM_CXSCREEN) - width) / 2;
        let y = (GetSystemMetrics(SM_CYSCREEN) - height) / 2;
        let title = wide(title);
        let hwnd = CreateWindowExW(
            WS_EX_TOPMOST,
            class.as_ptr(),
            title.as_ptr(),
            WS_POPUP | WS_CAPTION,
            x,
            y,
            width,
            height,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            instance,
            std::ptr::null(),
        );
        if hwnd.is_null() {
            return 0;
        }
        let font = GetStockObject(DEFAULT_GUI_FONT);
        let child_width = width - scale(60);
        let static_class = wide("STATIC");
        let label = CreateWindowExW(
            0,
            static_class.as_ptr(),
            title.as_ptr(),
            WS_CHILD | WS_VISIBLE | SS_LEFT,
            scale(20),
            scale(20),
            child_width,
            scale(24),
            hwnd,
            std::ptr::null_mut(),
            instance,
            std::ptr::null(),
        );
        let bar = CreateWindowExW(
            0,
            PROGRESS_CLASSW,
            std::ptr::null(),
            WS_CHILD | WS_VISIBLE | PBS_SMOOTH,
            scale(20),
            scale(56),
            child_width,
            scale(20),
            hwnd,
            std::ptr::null_mut(),
            instance,
            std::ptr::null(),
        );
        SendMessageW(label, WM_SETFONT, font as WPARAM, 1);
        SendMessageW(bar, PBM_SETRANGE32, 0, 100);
        BAR.store(bar as isize, Ordering::Relaxed);
        LABEL.store(label as isize, Ordering::Relaxed);
        ShowWindow(hwnd, SW_SHOW);
        UpdateWindow(hwnd);
        // Asks Windows to say why it cannot shut down, instead of cutting the swap.
        ShutdownBlockReasonCreate(hwnd, wide(reason).as_ptr());
        hwnd as isize
    }
}

unsafe fn pump() {
    // SAFETY: a standard message loop; GetMessageW returns 0 on WM_QUIT.
    unsafe {
        let mut msg: MSG = std::mem::zeroed();
        while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }
}
