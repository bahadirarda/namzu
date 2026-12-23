//! The real machine under [`namzu_launcher_core::launch::Host`].

use std::io::Write;
use std::path::PathBuf;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use namzu_launcher_core::current::{APP_EXE, version_of_dir};
use namzu_launcher_core::launch::{Holder, HolderRole, Host};
use namzu_updater_core::paths::{is_within, normalize};

/// The log is moved aside, replacing the one before it, once it passes this size.
const LOG_LIMIT: u64 = 256 * 1024;

pub struct RealHost {
    log_file: PathBuf,
}

impl RealHost {
    pub fn new(install: &std::path::Path) -> RealHost {
        RealHost {
            log_file: install.join("logs").join("launcher.ndjson"),
        }
    }
}

/// The version an app image belongs to: `<install>/app-<version>/Namzu-app.exe`, nothing deeper.
fn version_of_image(install: &str, image: &str) -> Option<String> {
    let image = normalize(image);
    if !is_within(install, &image) {
        return None;
    }
    let depth = install.split('/').count();
    let parts: Vec<&str> = image.split('/').collect();
    if parts.len() != depth + 2 || !parts[depth + 1].eq_ignore_ascii_case(APP_EXE) {
        return None;
    }
    version_of_dir(parts[depth]).map(str::to_string)
}

/// True for `<install>/Namzu.exe`.
fn is_launcher_of(install: &str, image: &str) -> bool {
    let image = normalize(image);
    is_within(install, &image)
        && image.split('/').count() == install.split('/').count() + 1
        && image
            .rsplit('/')
            .next()
            .is_some_and(|n| n.eq_ignore_ascii_case("Namzu.exe"))
}

/// An app process of any install, as the platform lists it.
pub struct RunningApp {
    pub pid: u32,
    pub image: String,
    pub parent_image: Option<String>,
}

impl Host for RealHost {
    fn now_ms(&self) -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0)
    }

    fn running_versions(&self, install: &str) -> Vec<String> {
        let install = normalize(install);
        let mut found: Vec<String> = Vec::new();
        for image in platform::running_images() {
            if let Some(v) = version_of_image(&install, &image) {
                if !found.contains(&v) {
                    found.push(v);
                }
            }
        }
        found
    }

    fn holders(&self, install: &str) -> Vec<Holder> {
        let install = normalize(install);
        platform::running_apps()
            .into_iter()
            .filter(|app| version_of_image(&install, &app.image).is_some())
            .map(|app| {
                // The schedule service is the app run attached by this launcher: its parent is
                // the launcher of this install. A normal app's launcher is gone by then.
                let by_launcher = app
                    .parent_image
                    .as_deref()
                    .is_some_and(|p| is_launcher_of(&install, p));
                Holder {
                    pid: app.pid,
                    role: if by_launcher {
                        HolderRole::Service
                    } else {
                        HolderRole::App
                    },
                }
            })
            .collect()
    }

    fn identity(&self, pid: u32) -> Option<(u64, String)> {
        platform::identity(pid)
    }

    fn wait_exit(&mut self, pid: u32, max_ms: u64) -> bool {
        platform::wait_exit(pid, max_ms)
    }

    fn wait_idle(&mut self, install: &str, max_ms: u64) -> bool {
        let step = 50;
        let mut waited = 0;
        loop {
            if self.running_versions(install).is_empty() {
                return true;
            }
            if waited >= max_ms {
                return false;
            }
            std::thread::sleep(Duration::from_millis(step));
            waited += step;
        }
    }

    fn spawn(&mut self, exe: &str, cwd: &str, args: &[String]) -> Result<(), String> {
        let mut command = std::process::Command::new(exe);
        command
            .args(args)
            .current_dir(cwd)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());
        platform::detach(&mut command);
        // The handle is dropped: the launcher never waits for the app.
        command.spawn().map(drop).map_err(|e| e.kind().to_string())
    }

    fn run_attached(&mut self, exe: &str, cwd: &str, args: &[String]) -> Result<i32, String> {
        let status = std::process::Command::new(exe)
            .args(args)
            .current_dir(cwd)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .map_err(|e| e.kind().to_string())?;
        Ok(status.code().unwrap_or(1))
    }

    fn log(&mut self, line: &str) {
        if let Some(dir) = self.log_file.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if std::fs::metadata(&self.log_file).is_ok_and(|m| m.len() > LOG_LIMIT) {
            let _ = std::fs::rename(
                &self.log_file,
                self.log_file.with_file_name("launcher.1.ndjson"),
            );
        }
        if let Ok(mut f) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.log_file)
        {
            let _ = writeln!(f, "{line}");
        }
    }
}

/// Holds `launcher.lock` for as long as the value lives, so two launchers do not decide at once.
/// On Windows the file is opened with no sharing, so a second open fails while the first is held;
/// elsewhere (only tests and development run there) there is no lock.
pub struct InstallLock {
    _file: Option<std::fs::File>,
}

impl InstallLock {
    /// Waits up to `wait` for the lock, then goes on without it: a stuck lock must not keep the
    /// app from starting.
    pub fn take(install: &std::path::Path, wait: Duration) -> InstallLock {
        let path = install.join("launcher.lock");
        let step = Duration::from_millis(50);
        let mut waited = Duration::ZERO;
        loop {
            if let Some(file) = platform::open_exclusive(&path) {
                return InstallLock { _file: Some(file) };
            }
            if waited >= wait {
                return InstallLock { _file: None };
            }
            std::thread::sleep(step);
            waited += step;
        }
    }
}

#[cfg(windows)]
mod platform {
    use std::os::windows::process::CommandExt;

    use windows_sys::Win32::Foundation::{
        CloseHandle, FILETIME, HANDLE, INVALID_HANDLE_VALUE, WAIT_TIMEOUT,
    };
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW,
        TH32CS_SNAPPROCESS,
    };
    use windows_sys::Win32::System::Threading::{
        GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE,
        QueryFullProcessImageNameW, WaitForSingleObject,
    };

    const DETACHED_PROCESS: u32 = 0x0000_0008;
    const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;

    pub fn detach(command: &mut std::process::Command) {
        command.creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP);
    }

    /// Opened with no sharing: `None` while another launcher holds it (or the file cannot be made).
    pub fn open_exclusive(path: &std::path::Path) -> Option<std::fs::File> {
        use std::os::windows::fs::OpenOptionsExt;
        std::fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .share_mode(0)
            .open(path)
            .ok()
    }

    fn image_path(pid: u32) -> Option<String> {
        // SAFETY: the handle is checked before use and closed.
        unsafe {
            let handle: HANDLE = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if handle.is_null() {
                return None;
            }
            let image = image_of(handle);
            CloseHandle(handle);
            image
        }
    }

    /// # Safety
    /// `handle` is an open process handle that may query.
    unsafe fn image_of(handle: HANDLE) -> Option<String> {
        let mut buf = vec![0u16; 32_768];
        let mut len = buf.len() as u32;
        // SAFETY: the buffer length is passed in and updated by the call.
        let ok = unsafe { QueryFullProcessImageNameW(handle, 0, buf.as_mut_ptr(), &mut len) };
        (ok != 0).then(|| String::from_utf16_lossy(&buf[..len as usize]))
    }

    /// When a process started and its program, both read through one handle on it.
    pub fn identity(pid: u32) -> Option<(u64, String)> {
        // Between the Windows epoch (1601) and the Unix one, in milliseconds.
        const EPOCH_GAP_MS: u64 = 11_644_473_600_000;
        // SAFETY: the out parameters are zeroed structures of the right type; the handle is
        // checked before use and closed.
        unsafe {
            let handle: HANDLE = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if handle.is_null() {
                return None;
            }
            let mut created: FILETIME = std::mem::zeroed();
            let mut exited: FILETIME = std::mem::zeroed();
            let mut kernel: FILETIME = std::mem::zeroed();
            let mut user: FILETIME = std::mem::zeroed();
            let timed =
                GetProcessTimes(handle, &mut created, &mut exited, &mut kernel, &mut user) != 0;
            let image = image_of(handle);
            CloseHandle(handle);
            if !timed {
                return None;
            }
            let ticks =
                (u64::from(created.dwHighDateTime) << 32) | u64::from(created.dwLowDateTime);
            Some(((ticks / 10_000).checked_sub(EPOCH_GAP_MS)?, image?))
        }
    }

    /// The program file of every process whose image is `Namzu-app.exe`.
    pub fn running_images() -> Vec<String> {
        let mut found = Vec::new();
        // SAFETY: the entry's size field is set before the first call, as the API requires.
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap == INVALID_HANDLE_VALUE {
                return found;
            }
            let mut entry: PROCESSENTRY32W = std::mem::zeroed();
            entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            let mut more = Process32FirstW(snap, &mut entry) != 0;
            while more {
                let len = entry.szExeFile.iter().position(|c| *c == 0).unwrap_or(260);
                let name = String::from_utf16_lossy(&entry.szExeFile[..len]);
                if name.eq_ignore_ascii_case(namzu_launcher_core::current::APP_EXE) {
                    if let Some(path) = image_path(entry.th32ProcessID) {
                        found.push(path);
                    }
                }
                more = Process32NextW(snap, &mut entry) != 0;
            }
            CloseHandle(snap);
        }
        found
    }

    /// Every `Namzu-app.exe` with its process number and the program file of its parent.
    pub fn running_apps() -> Vec<super::RunningApp> {
        let mut found = Vec::new();
        // SAFETY: as in `running_images`.
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap == INVALID_HANDLE_VALUE {
                return found;
            }
            let mut entry: PROCESSENTRY32W = std::mem::zeroed();
            entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            let mut more = Process32FirstW(snap, &mut entry) != 0;
            while more {
                let len = entry.szExeFile.iter().position(|c| *c == 0).unwrap_or(260);
                let name = String::from_utf16_lossy(&entry.szExeFile[..len]);
                if name.eq_ignore_ascii_case(namzu_launcher_core::current::APP_EXE) {
                    if let Some(image) = image_path(entry.th32ProcessID) {
                        found.push(super::RunningApp {
                            pid: entry.th32ProcessID,
                            image,
                            parent_image: image_path(entry.th32ParentProcessID),
                        });
                    }
                }
                more = Process32NextW(snap, &mut entry) != 0;
            }
            CloseHandle(snap);
        }
        found
    }

    /// True when the process has ended or cannot be opened (it is not there to wait for).
    pub fn wait_exit(pid: u32, max_ms: u64) -> bool {
        // SAFETY: the handle is closed on every path.
        unsafe {
            let handle = OpenProcess(PROCESS_SYNCHRONIZE, 0, pid);
            if handle.is_null() {
                return true;
            }
            let state = WaitForSingleObject(handle, max_ms.min(u32::MAX as u64 - 1) as u32);
            CloseHandle(handle);
            state != WAIT_TIMEOUT
        }
    }
}

#[cfg(not(windows))]
mod platform {
    use std::os::unix::process::CommandExt;
    use std::time::Duration;

    pub fn detach(command: &mut std::process::Command) {
        command.process_group(0);
    }

    /// No lock off Windows; the file is only made.
    pub fn open_exclusive(path: &std::path::Path) -> Option<std::fs::File> {
        std::fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(path)
            .ok()
    }

    pub fn running_images() -> Vec<String> {
        let Ok(entries) = std::fs::read_dir("/proc") else {
            return Vec::new();
        };
        entries
            .filter_map(Result::ok)
            .filter(|e| {
                e.file_name()
                    .to_string_lossy()
                    .chars()
                    .all(|c| c.is_ascii_digit())
            })
            .filter_map(|e| std::fs::read_link(e.path().join("exe")).ok())
            .filter_map(|p| p.into_os_string().into_string().ok())
            .collect()
    }

    /// Only the Windows launcher is shipped; off Windows nothing is listed.
    pub fn running_apps() -> Vec<super::RunningApp> {
        Vec::new()
    }

    pub fn identity(_pid: u32) -> Option<(u64, String)> {
        None
    }

    pub fn wait_exit(pid: u32, max_ms: u64) -> bool {
        let proc = format!("/proc/{pid}");
        let mut waited = 0;
        while std::path::Path::new(&proc).exists() {
            if waited >= max_ms {
                return false;
            }
            std::thread::sleep(Duration::from_millis(50));
            waited += 50;
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_app_of_a_version_folder_counts() {
        let install = "C:/Users/a/Programs/Namzu";
        let v = |p: &str| version_of_image(install, p);
        assert_eq!(
            v("C:\\Users\\a\\Programs\\Namzu\\app-0.8.47\\Namzu-app.exe"),
            Some("0.8.47".to_string())
        );
        assert_eq!(
            v("c:\\users\\a\\programs\\namzu\\app-0.8.47\\namzu-app.exe"),
            Some("0.8.47".into())
        );
        assert_eq!(
            v("C:\\Users\\a\\Programs\\Namzu\\app-0.8.47\\resources\\Namzu-app.exe"),
            None
        );
        assert_eq!(v("C:\\Users\\a\\Programs\\Namzu\\Namzu.exe"), None);
        assert_eq!(
            v("C:\\Users\\a\\Programs\\Namzu2\\app-0.8.47\\Namzu-app.exe"),
            None
        );
        assert_eq!(
            v("C:\\Users\\a\\Programs\\Namzu\\app-..\\Namzu-app.exe"),
            None
        );
    }

    #[test]
    fn only_the_launcher_of_this_install_makes_a_service() {
        let install = "C:/Users/a/Programs/Namzu";
        assert!(is_launcher_of(
            install,
            "C:\\Users\\a\\Programs\\Namzu\\Namzu.exe"
        ));
        assert!(!is_launcher_of(
            install,
            "C:\\Users\\a\\Programs\\Namzu2\\Namzu.exe"
        ));
        assert!(!is_launcher_of(
            install,
            "C:\\Users\\a\\Programs\\Namzu\\app-0.8.47\\Namzu.exe"
        ));
    }
}
