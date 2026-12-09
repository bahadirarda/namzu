//! `protect` and `unprotect` against the real Windows data protection, on
//! Windows only: the helper is driven as a program, as the CLI does.
//!
//! What the portable tests cannot show: that a blob the system made opens
//! again, that a different `entropy` and a damaged blob are refused with the
//! one failure shape, that the data is not left readable inside the blob, and
//! that sizes from 100 bytes to 64 KB survive. Nothing here needs a desktop.
#![cfg(windows)]

mod common;

use common::Helper;
use namzu_native_core::bytes::base64;
use namzu_native_core::dpapi::{ProtectRequest, UNPROTECT_FAILED_MESSAGE, UnprotectRequest};
use namzu_native_core::protocol::{ReplyBody, Request};

fn protect(h: &mut Helper, data: &[u8], entropy: Option<&[u8]>) -> String {
    match h.call(Request::Protect(ProtectRequest {
        data: base64(data),
        entropy: entropy.map(base64),
    })) {
        Ok(ReplyBody::Protect(r)) => r.data,
        other => panic!("protect: {other:?}"),
    }
}

fn unprotect(
    h: &mut Helper,
    blob: &str,
    entropy: Option<&[u8]>,
) -> Result<String, namzu_native_core::protocol::WireError> {
    match h.call(Request::Unprotect(UnprotectRequest {
        data: blob.to_owned(),
        entropy: entropy.map(base64),
    })) {
        Ok(ReplyBody::Unprotect(r)) => Ok(r.data),
        Ok(other) => panic!("unprotect: {other:?}"),
        Err(e) => Err(e),
    }
}

#[test]
fn a_secret_round_trips_at_every_size_and_is_not_readable_in_the_blob() {
    let mut h = Helper::start();
    let entropy = b"namzu-credential-vault/1";
    for size in [100usize, 1024, 8192, 65536] {
        let secret: Vec<u8> = (0..size).map(|i| ((i * 31 + 7) & 255) as u8).collect();
        let blob = protect(&mut h, &secret, Some(entropy));
        assert_ne!(blob, base64(&secret), "{size} bytes");
        let back = unprotect(&mut h, &blob, Some(entropy)).expect("opens for this user");
        assert_eq!(back, base64(&secret), "{size} bytes");
    }
    let text = b"{\"refreshToken\":\"rt-visible-marker\"}";
    let blob = protect(&mut h, text, None);
    let raw = namzu_native_core::bytes::base64_decode(&blob).expect("base64");
    assert!(
        !raw.windows(14).any(|w| w == b"rt-visible-mar"),
        "the secret is not readable in the blob"
    );
}

#[test]
fn another_entropy_and_a_damaged_blob_get_the_one_failure_shape() {
    let mut h = Helper::start();
    let blob = protect(&mut h, b"secret", Some(b"one"));
    let wrong = unprotect(&mut h, &blob, Some(b"two")).unwrap_err();
    assert_eq!(wrong.code, "unprotect_failed");
    assert_eq!(wrong.message, UNPROTECT_FAILED_MESSAGE);
    let mut raw = namzu_native_core::bytes::base64_decode(&blob).expect("base64");
    let last = raw.len() - 1;
    raw[last] ^= 0xff;
    let damaged = unprotect(&mut h, &base64(&raw), Some(b"one")).unwrap_err();
    assert_eq!(damaged.code, "unprotect_failed");
    let junk = unprotect(&mut h, &base64(b"not a blob at all"), None).unwrap_err();
    assert_eq!(junk.code, "unprotect_failed");
}
