//! The system side of `protect` and `unprotect`: `CryptProtectData` and
//! `CryptUnprotectData` for the current user, with no prompt ever.
//!
//! Scope is the current user (no `CRYPTPROTECT_LOCAL_MACHINE`), so a blob opens
//! only for the account that made it, on the machine that made it. The
//! checking and framing of a request live in `namzu_native_core::dpapi`; this
//! file holds only the calls. It runs on a Windows runner only (the
//! `windows-helper` job); nothing here compiles elsewhere.

use namzu_native_core::dpapi::{Protector, SystemFailure};
use windows::Win32::Foundation::{HLOCAL, LocalFree};
use windows::Win32::Security::Cryptography::{
    CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
};
use windows::core::PCWSTR;

/// Data protection under the signed-in account.
pub struct CurrentUser;

fn blob_of(bytes: &[u8]) -> CRYPT_INTEGER_BLOB {
    CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_ptr().cast_mut(),
    }
}

/// Copies the system's output, clears it and hands it back to the system.
///
/// # Safety
/// `out` must be an output the system just filled (or an empty one).
unsafe fn take(out: CRYPT_INTEGER_BLOB) -> Vec<u8> {
    if out.pbData.is_null() {
        return Vec::new();
    }
    let slice = unsafe { std::slice::from_raw_parts_mut(out.pbData, out.cbData as usize) };
    let copy = slice.to_vec();
    slice.fill(0);
    unsafe {
        let _ = LocalFree(Some(HLOCAL(out.pbData.cast())));
    }
    copy
}

fn failure(error: &windows::core::Error) -> SystemFailure {
    SystemFailure {
        code: error.code().0 as u32,
    }
}

impl Protector for CurrentUser {
    fn protect(&self, data: &[u8], entropy: Option<&[u8]>) -> Result<Vec<u8>, SystemFailure> {
        let input = blob_of(data);
        let entropy_blob = entropy.map(blob_of);
        let mut out = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: std::ptr::null_mut(),
        };
        // SAFETY: the blobs point at slices that outlive the call; the output is
        // the system's and is released by `take`.
        let result = unsafe {
            CryptProtectData(
                &input,
                PCWSTR::null(),
                entropy_blob.as_ref().map(std::ptr::from_ref),
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        };
        match result {
            Ok(()) => Ok(unsafe { take(out) }),
            Err(e) => Err(failure(&e)),
        }
    }

    fn unprotect(&self, blob: &[u8], entropy: Option<&[u8]>) -> Result<Vec<u8>, SystemFailure> {
        let input = blob_of(blob);
        let entropy_blob = entropy.map(blob_of);
        let mut out = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: std::ptr::null_mut(),
        };
        // SAFETY: as in `protect`.
        let result = unsafe {
            CryptUnprotectData(
                &input,
                None,
                entropy_blob.as_ref().map(std::ptr::from_ref),
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        };
        match result {
            Ok(()) => Ok(unsafe { take(out) }),
            Err(e) => Err(failure(&e)),
        }
    }
}
