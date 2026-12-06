//! The Windows half of the helper: the lock, the process list, the window and
//! the uninstall entry, behind the [`Host`] the portable run is written against.

mod lock;
mod procs;
mod registry;
mod window;

use std::collections::HashMap;
use std::io::Write;
use std::os::windows::process::CommandExt;
use std::process::{Child, Command, ExitCode, Stdio};
use std::time::Instant;

use namzu_updater_core::args::UpdateArgs;
use namzu_updater_core::fs::{RealFs, Sleeper};
use namzu_updater_core::message::{Lang, Phase, shutdown_reason, window_title};
use namzu_updater_core::run::{Host, Proc, RunOutcome, run};

use crate::log::Log;

pub(crate) fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

fn locale() -> Lang {
    let mut buf = [0u16; 85];
    // SAFETY: the buffer is 85 wide characters, the documented maximum.
    let n = unsafe {
        windows_sys::Win32::Globalization::GetUserDefaultLocaleName(
            buf.as_mut_ptr(),
            buf.len() as i32,
        )
    };
    if n > 1 {
        Lang::from_locale(&String::from_utf16_lossy(&buf[..(n as usize) - 1]))
    } else {
        Lang::En
    }
}

struct WinHost {
    log: Log,
    window: Option<window::ProgressWindow>,
    lang: Lang,
    began: Instant,
    children: HashMap<u32, Child>,
}

impl Sleeper for WinHost {
    fn sleep_ms(&mut self, ms: u64) {
        std::thread::sleep(std::time::Duration::from_millis(ms));
    }
}

impl Host for WinHost {
    fn now_ms(&mut self) -> u64 {
        self.began.elapsed().as_millis() as u64
    }

    fn progress(&mut self, phase: Phase) {
        self.log.line(&format!("phase={phase:?}"));
        if let Some(w) = &self.window {
            w.set(phase.percent(), phase.text(self.lang));
        }
    }

    fn log(&mut self, line: &str) {
        self.log.line(line);
    }

    fn alive(&mut self, pid: u32) -> bool {
        procs::alive(pid)
    }

    fn processes_in(&mut self, dir: &str) -> Vec<Proc> {
        procs::in_dir(dir, std::process::id())
    }

    fn terminate(&mut self, pid: u32) {
        procs::terminate(pid);
    }

    fn launch(&mut self, exe: &str, dir: &str, args: &[String]) -> Result<u32, String> {
        // DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP: the app outlives the helper.
        const FLAGS: u32 = 0x0000_0008 | 0x0000_0200;
        let child = Command::new(exe)
            .args(args)
            .current_dir(dir)
            .env_remove("ELECTRON_RUN_AS_NODE")
            // The app that the helper starts does not wait for the helper's lock: the helper
            // holds it until the new app has proved itself, and waiting would show a notice.
            .env("NAMZU_UPDATE_RELAUNCH", "1")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(FLAGS)
            .spawn()
            .map_err(|e| e.to_string())?;
        let pid = child.id();
        self.children.insert(pid, child);
        Ok(pid)
    }

    fn launched_alive(&mut self, pid: u32) -> bool {
        match self.children.get_mut(&pid) {
            Some(child) => matches!(child.try_wait(), Ok(None)),
            None => false,
        }
    }

    fn record_version(&mut self, install: &str, version: &str) {
        let done = registry::record_version(install, version);
        self.log.line(&format!("uninstall-entry updated={done}"));
    }

    fn installed_version(&mut self, install: &str) -> Option<String> {
        registry::installed_version(install)
    }
}

/// Exit codes: see the crate's `main.rs`.
/// Writes `DisplayVersion` into the uninstall entry of `install`. Best effort, answers whether it did.
pub fn record_version(install: &str, version: &str) -> bool {
    registry::record_version(install, version)
}

pub fn run_update(args: UpdateArgs) -> ExitCode {
    // The helper is a copy in the temp folder, but it inherits the app's working folder, which on a
    // start from a shortcut is the install folder: a process whose working folder is a folder
    // cannot have that folder renamed. Move off it before anything is renamed.
    let _ = std::env::set_current_dir(std::env::temp_dir());
    let mut log = Log::open(&args.log);
    let lang = locale();
    let local = std::env::var("LOCALAPPDATA").unwrap_or_default();

    let guard = match lock::take(&local) {
        Ok(guard) => Some(guard),
        Err(lock::LockError::Held) => {
            log.line("another updater is running; nothing to do");
            return ExitCode::from(3);
        }
        Err(lock::LockError::Failed(why)) => {
            // The update itself does not need the lock; only the reopen guard does.
            log.line(&format!("could not take the update lock: {why}"));
            None
        }
    };

    // The app waits for this line before it quits, so no start can slip in
    // between its exit and the lock.
    {
        let mut out = std::io::stdout();
        let _ = writeln!(out, "ready");
        let _ = out.flush();
    }

    let window = window::ProgressWindow::open(window_title(lang), shutdown_reason(lang));
    if window.is_none() {
        log.line("no progress window; continuing without one");
    }
    let mut host = WinHost {
        log,
        window,
        lang,
        began: Instant::now(),
        children: HashMap::new(),
    };
    let outcome = run(&mut RealFs, &mut host, &args);
    host.log.line(&format!("outcome={outcome:?}"));
    if let Some(window) = host.window.take() {
        window.close();
    }
    drop(guard);
    match outcome {
        RunOutcome::Updated | RunOutcome::NotApplied(_) => ExitCode::SUCCESS,
        RunOutcome::RolledBack(_) => ExitCode::from(1),
        RunOutcome::Manual(_) => ExitCode::from(2),
    }
}

/// Below-normal priority for this process, so unpacking in the background does not slow the app.
pub fn below_normal() {
    use windows_sys::Win32::System::Threading::{
        BELOW_NORMAL_PRIORITY_CLASS, GetCurrentProcess, SetPriorityClass,
    };
    // SAFETY: the pseudo-handle of the current process is always valid.
    unsafe {
        SetPriorityClass(GetCurrentProcess(), BELOW_NORMAL_PRIORITY_CLASS);
    }
}
