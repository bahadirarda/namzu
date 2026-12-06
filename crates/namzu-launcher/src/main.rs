//! `namzu-launcher`, installed as `Namzu.exe`: the one file every shortcut, the uninstall entry
//! and the `namzu://` handler point at. It reads `current.json`, starts
//! `app-<version>\Namzu-app.exe` and exits. Exit codes: 0 started (or marked), 1 nothing could be
//! started, 64 bad command line.
//!
//! It has no window and no console (the GUI subsystem). `--launcher-selftest` prints its protocol
//! line to a redirected standard output; a failure is a line in `logs\launcher.ndjson` and, on
//! Windows, one plain message box.

#![cfg_attr(windows, windows_subsystem = "windows")]

mod host;

use std::process::ExitCode;
use std::time::Duration;

use namzu_launcher_core::args::{self, Command};
use namzu_launcher_core::launch;
use namzu_launcher_core::machine::Policy;
use namzu_updater_core::fs::RealFs;

fn main() -> ExitCode {
    let argv: Vec<String> = std::env::args().skip(1).collect();
    let command = match args::parse(&argv) {
        Ok(c) => c,
        Err(_) => return ExitCode::from(64),
    };
    if command == Command::Selftest {
        println!("{}", args::PROTOCOL);
        return ExitCode::SUCCESS;
    }

    // The install folder is the folder this program is in: it never moves, whatever the shortcut's
    // working folder was.
    let Some(install) = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(std::path::Path::to_path_buf))
    else {
        return fail("the launcher cannot find its own folder");
    };
    let Some(install_text) = install.to_str().map(str::to_string) else {
        return fail("the install folder's name is not text");
    };

    let _lock = host::InstallLock::take(&install, Duration::from_secs(3));
    let mut host = host::RealHost::new(&install);
    let mut fs = RealFs;
    match command {
        Command::Run { wait_pid, pass } => {
            let out = launch::run(
                &mut fs,
                &mut host,
                &install_text,
                wait_pid,
                &pass,
                &Policy::default(),
            );
            if out.code == 0 {
                ExitCode::SUCCESS
            } else {
                fail(
                    "Namzu could not be started. The details are in logs\\launcher.ndjson in the install folder.",
                )
            }
        }
        Command::MarkGood { version } => {
            let code = launch::mark_good(&mut fs, &mut host, &install_text, &version);
            ExitCode::from(code as u8)
        }
        Command::QuitClean { version } => {
            let code = launch::quit_clean(&mut fs, &mut host, &install_text, &version);
            ExitCode::from(code as u8)
        }
        Command::Daemon { pass } => {
            // The task waits for the daemon, so the install lock is let go first: a restart or
            // another start must not wait three seconds behind a process that never ends.
            drop(_lock);
            let code = launch::daemon(&mut fs, &mut host, &install_text, &pass);
            // The exit code is the daemon's own, whole: a Windows code does not fit a byte.
            std::process::exit(code)
        }
        Command::Selftest => ExitCode::SUCCESS,
    }
}

#[cfg(windows)]
fn fail(message: &str) -> ExitCode {
    use windows_sys::Win32::UI::WindowsAndMessaging::{MB_ICONERROR, MB_OK, MessageBoxW};
    let text: Vec<u16> = message.encode_utf16().chain(Some(0)).collect();
    let title: Vec<u16> = "Namzu".encode_utf16().chain(Some(0)).collect();
    // SAFETY: both strings are NUL-terminated and outlive the call.
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            text.as_ptr(),
            title.as_ptr(),
            MB_OK | MB_ICONERROR,
        );
    }
    ExitCode::from(1)
}

#[cfg(not(windows))]
fn fail(message: &str) -> ExitCode {
    eprintln!("namzu-launcher: {message}");
    ExitCode::from(1)
}
