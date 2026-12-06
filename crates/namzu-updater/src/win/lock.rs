//! The update lock: the named mutex `Local\NamzuUpdating-<SID>` and the
//! delete-on-close file `%LOCALAPPDATA%\Namzu\updating.lock`.
//!
//! The app cannot open a mutex from Node, so it looks at the file: while the
//! helper holds it with no sharing, opening it fails; if the helper dies, the
//! system deletes it. The mutex is what the installer and a second helper check.

use std::ffi::c_void;

use windows_sys::Win32::Foundation::{
    CloseHandle, ERROR_ALREADY_EXISTS, GENERIC_READ, GENERIC_WRITE, GetLastError, HANDLE,
    INVALID_HANDLE_VALUE, LocalFree,
};
use windows_sys::Win32::Security::Authorization::ConvertSidToStringSidW;
use windows_sys::Win32::Security::{GetTokenInformation, TOKEN_QUERY, TOKEN_USER, TokenUser};
use windows_sys::Win32::Storage::FileSystem::{
    CREATE_ALWAYS, CreateFileW, DELETE, FILE_ATTRIBUTE_NORMAL, FILE_FLAG_DELETE_ON_CLOSE,
};
use windows_sys::Win32::System::Threading::{CreateMutexW, GetCurrentProcess, OpenProcessToken};

use super::wide;

/// ERROR_SHARING_VIOLATION: another handle holds the file with no sharing.
const SHARING_VIOLATION: u32 = 32;

pub enum LockError {
    /// Another updater has it.
    Held,
    Failed(String),
}

pub struct UpdateLock {
    mutex: HANDLE,
    file: HANDLE,
}

impl Drop for UpdateLock {
    fn drop(&mut self) {
        // SAFETY: both handles were returned by the calls below and are closed once.
        // Closing the file handle deletes the file.
        unsafe {
            if self.file != INVALID_HANDLE_VALUE {
                CloseHandle(self.file);
            }
            if !self.mutex.is_null() {
                CloseHandle(self.mutex);
            }
        }
    }
}

fn user_sid() -> Option<String> {
    // SAFETY: each call is given buffers of the size it asked for.
    unsafe {
        let mut token: HANDLE = std::ptr::null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
            return None;
        }
        let mut needed = 0u32;
        GetTokenInformation(token, TokenUser, std::ptr::null_mut(), 0, &mut needed);
        if needed == 0 {
            CloseHandle(token);
            return None;
        }
        // A u64 buffer so the TOKEN_USER inside is aligned.
        let mut buf = vec![0u64; (needed as usize).div_ceil(8)];
        let ok = GetTokenInformation(
            token,
            TokenUser,
            buf.as_mut_ptr() as *mut c_void,
            needed,
            &mut needed,
        );
        CloseHandle(token);
        if ok == 0 {
            return None;
        }
        let user = &*(buf.as_ptr() as *const TOKEN_USER);
        let mut text: *mut u16 = std::ptr::null_mut();
        if ConvertSidToStringSidW(user.User.Sid, &mut text) == 0 || text.is_null() {
            return None;
        }
        let mut len = 0usize;
        while *text.add(len) != 0 {
            len += 1;
        }
        let sid = String::from_utf16_lossy(std::slice::from_raw_parts(text, len));
        LocalFree(text as *mut c_void);
        Some(sid)
    }
}

pub fn take(local_app_data: &str) -> Result<UpdateLock, LockError> {
    let who = user_sid()
        .or_else(|| std::env::var("USERNAME").ok())
        .unwrap_or_else(|| "user".to_string());
    let name = wide(&format!("Local\\NamzuUpdating-{who}"));
    // SAFETY: `name` is nul terminated and outlives the call.
    let (mutex, already) = unsafe {
        let mutex = CreateMutexW(std::ptr::null(), 0, name.as_ptr());
        (mutex, GetLastError() == ERROR_ALREADY_EXISTS)
    };
    if mutex.is_null() {
        return Err(LockError::Failed(
            "the mutex could not be created".to_string(),
        ));
    }
    if already {
        // SAFETY: the handle is ours.
        unsafe { CloseHandle(mutex) };
        return Err(LockError::Held);
    }

    let dir = format!("{}\\Namzu", local_app_data.trim_end_matches('\\'));
    let _ = std::fs::create_dir_all(&dir);
    let path = wide(&format!("{dir}\\updating.lock"));
    // SAFETY: `path` is nul terminated. No sharing at all: any other open fails.
    let (file, error) = unsafe {
        let file = CreateFileW(
            path.as_ptr(),
            GENERIC_READ | GENERIC_WRITE | DELETE,
            0,
            std::ptr::null(),
            CREATE_ALWAYS,
            FILE_ATTRIBUTE_NORMAL | FILE_FLAG_DELETE_ON_CLOSE,
            std::ptr::null_mut(),
        );
        (file, GetLastError())
    };
    if file == INVALID_HANDLE_VALUE {
        // SAFETY: the handle is ours.
        unsafe { CloseHandle(mutex) };
        return Err(if error == SHARING_VIOLATION {
            LockError::Held
        } else {
            LockError::Failed(format!(
                "the lock file could not be created (error {error})"
            ))
        });
    }
    Ok(UpdateLock { mutex, file })
}
