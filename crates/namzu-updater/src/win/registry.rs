//! The version in the uninstall entry. The installer wrote the old one; a swap
//! by rename leaves it, so the helper writes the new one. Best effort.

use windows_sys::Win32::Foundation::{ERROR_NO_MORE_ITEMS, ERROR_SUCCESS, FILETIME};
use windows_sys::Win32::System::Registry::{
    HKEY, HKEY_CURRENT_USER, KEY_READ, KEY_SET_VALUE, REG_SZ, RegCloseKey, RegEnumKeyExW,
    RegOpenKeyExW, RegQueryValueExW, RegSetValueExW,
};

use namzu_updater_core::paths::is_within;

use super::wide;

const UNINSTALL: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall";

fn read_string(key: HKEY, name: &str) -> Option<String> {
    let name = wide(name);
    // SAFETY: the data buffer is as large as the size the first call reported.
    unsafe {
        let mut kind = 0u32;
        let mut size = 0u32;
        if RegQueryValueExW(
            key,
            name.as_ptr(),
            std::ptr::null(),
            &mut kind,
            std::ptr::null_mut(),
            &mut size,
        ) != ERROR_SUCCESS
            || kind != REG_SZ
        {
            return None;
        }
        let mut buf = vec![0u16; (size as usize) / 2 + 1];
        let mut size2 = (buf.len() * 2) as u32;
        if RegQueryValueExW(
            key,
            name.as_ptr(),
            std::ptr::null(),
            &mut kind,
            buf.as_mut_ptr() as *mut u8,
            &mut size2,
        ) != ERROR_SUCCESS
        {
            return None;
        }
        let len = buf.iter().position(|c| *c == 0).unwrap_or(buf.len());
        Some(String::from_utf16_lossy(&buf[..len]))
    }
}

fn open(parent: HKEY, path: &str, access: u32) -> Option<HKEY> {
    let path = wide(path);
    let mut key: HKEY = std::ptr::null_mut();
    // SAFETY: `path` is nul terminated.
    let status = unsafe { RegOpenKeyExW(parent, path.as_ptr(), 0, access, &mut key) };
    (status == ERROR_SUCCESS).then_some(key)
}

/// Finds the entry whose uninstaller lives in `install` and sets its DisplayVersion.
pub fn record_version(install: &str, version: &str) -> bool {
    let Some(root) = open(HKEY_CURRENT_USER, UNINSTALL, KEY_READ) else {
        return false;
    };
    let mut done = false;
    let mut index = 0u32;
    loop {
        let mut name = [0u16; 256];
        let mut len = name.len() as u32;
        // SAFETY: `name` holds `len` wide characters.
        let status = unsafe {
            RegEnumKeyExW(
                root,
                index,
                name.as_mut_ptr(),
                &mut len,
                std::ptr::null(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut::<FILETIME>(),
            )
        };
        if status == ERROR_NO_MORE_ITEMS || status != ERROR_SUCCESS {
            break;
        }
        index += 1;
        let sub = format!(
            "{UNINSTALL}\\{}",
            String::from_utf16_lossy(&name[..len as usize])
        );
        let Some(key) = open(HKEY_CURRENT_USER, &sub, KEY_READ | KEY_SET_VALUE) else {
            continue;
        };
        let ours = read_string(key, "UninstallString")
            .map(|s| {
                is_within(
                    install,
                    s.trim_matches('"').split("\" ").next().unwrap_or(""),
                )
            })
            .unwrap_or(false);
        if ours {
            let value = wide(version);
            let label = wide("DisplayVersion");
            // SAFETY: the data is `value`'s bytes, nul included.
            let set = unsafe {
                RegSetValueExW(
                    key,
                    label.as_ptr(),
                    0,
                    REG_SZ,
                    value.as_ptr() as *const u8,
                    (value.len() * 2) as u32,
                )
            };
            done = set == ERROR_SUCCESS;
        }
        // SAFETY: the key was opened above.
        unsafe { RegCloseKey(key) };
        if ours {
            break;
        }
    }
    // SAFETY: the root key was opened above.
    unsafe { RegCloseKey(root) };
    done
}

/// The DisplayVersion of the entry whose uninstaller lives in `install`.
pub fn installed_version(install: &str) -> Option<String> {
    let Some(root) = open(HKEY_CURRENT_USER, UNINSTALL, KEY_READ) else {
        return None;
    };
    let mut found = None;
    let mut index = 0u32;
    loop {
        let mut name = [0u16; 256];
        let mut len = name.len() as u32;
        // SAFETY: `name` holds `len` wide characters.
        let status = unsafe {
            RegEnumKeyExW(
                root,
                index,
                name.as_mut_ptr(),
                &mut len,
                std::ptr::null(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut::<FILETIME>(),
            )
        };
        if status == ERROR_NO_MORE_ITEMS || status != ERROR_SUCCESS {
            break;
        }
        index += 1;
        let sub = format!(
            "{UNINSTALL}\\{}",
            String::from_utf16_lossy(&name[..len as usize])
        );
        let Some(key) = open(HKEY_CURRENT_USER, &sub, KEY_READ) else {
            continue;
        };
        let ours = read_string(key, "UninstallString")
            .map(|s| {
                is_within(
                    install,
                    s.trim_matches('"').split("\" ").next().unwrap_or(""),
                )
            })
            .unwrap_or(false);
        if ours {
            found = read_string(key, "DisplayVersion");
        }
        // SAFETY: the key was opened above.
        unsafe { RegCloseKey(key) };
        if ours {
            break;
        }
    }
    // SAFETY: the root key was opened above.
    unsafe { RegCloseKey(root) };
    found
}
