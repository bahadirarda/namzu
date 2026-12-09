//! `protect` and `unprotect`: Windows data protection for a secret Namzu keeps
//! on disk, as plain Rust that tests on any platform.
//!
//! The caller sends the bytes as base64 (`data`), and may add a fixed secondary
//! value (`entropy`, base64) that the same account must send again to get the
//! bytes back. The reply carries the result as base64 (`data`). The scope is
//! always the current user: a blob made by one account cannot be opened by
//! another, nor on another machine. No prompt is ever shown.
//!
//! This module checks and frames the request and shapes the failure; the
//! system call itself sits behind [`Protector`], which the Windows build
//! implements with `CryptProtectData` and `CryptUnprotectData`. A test
//! implements it with a reversible stand-in, so the framing and failure
//! shapes are held to `conformance/namzu-native/dpapi.json` on every platform.

use crate::bytes::{base64, base64_decode};
use crate::protocol::{ErrorCode, ReplyBody, WireError};
use serde::{Deserialize, Serialize};

/// The most bytes one call takes, before or after protecting. A secret store
/// keeps a few kilobytes; the conformance vectors go to 64 KB.
pub const MAX_DATA_BYTES: usize = 1_048_576;

/// The longest `entropy`.
pub const MAX_ENTROPY_BYTES: usize = 1_024;

/// `protect`: `data` is the secret, as base64.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProtectRequest {
    pub data: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub entropy: Option<String>,
}

/// `unprotect`: `data` is a blob `protect` returned, as base64.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnprotectRequest {
    pub data: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub entropy: Option<String>,
}

/// The answer to either: the protected blob, or the secret, as base64.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DataReply {
    pub data: String,
}

/// Why the system refused. Carries no secret and no blob.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SystemFailure {
    /// The system's error number, for the message.
    pub code: u32,
}

/// What does the protecting. The Windows build calls the system; a test uses a stand-in.
pub trait Protector {
    fn protect(&self, data: &[u8], entropy: Option<&[u8]>) -> Result<Vec<u8>, SystemFailure>;
    fn unprotect(&self, blob: &[u8], entropy: Option<&[u8]>) -> Result<Vec<u8>, SystemFailure>;
}

/// The words for a blob the system would not open. One message for a blob made
/// by another account, another machine or a different `entropy`, and for a
/// damaged one: the system does not say which, and neither does the helper.
pub const UNPROTECT_FAILED_MESSAGE: &str = "the blob could not be opened: it was not protected for this user on this machine with this entropy, or it is damaged";

/// The words for a protect the system refused.
pub const PROTECT_FAILED_MESSAGE: &str = "the system could not protect the data";

fn bad(message: impl Into<String>) -> WireError {
    WireError::new(ErrorCode::BadRequest, message)
}

fn decode_input(
    data: &str,
    entropy: Option<&str>,
) -> Result<(Vec<u8>, Option<Vec<u8>>), WireError> {
    // The limit is checked on the text first, so an oversized line is never decoded.
    if data.len() > MAX_DATA_BYTES.div_ceil(3) * 4 {
        return Err(bad(format!("data is larger than {MAX_DATA_BYTES} bytes")));
    }
    let bytes = base64_decode(data).ok_or_else(|| bad("data is not base64"))?;
    if bytes.is_empty() {
        return Err(bad("data is empty"));
    }
    if bytes.len() > MAX_DATA_BYTES {
        return Err(bad(format!("data is larger than {MAX_DATA_BYTES} bytes")));
    }
    let entropy = match entropy {
        None => None,
        Some(text) => {
            let value = base64_decode(text).ok_or_else(|| bad("entropy is not base64"))?;
            if value.len() > MAX_ENTROPY_BYTES {
                return Err(bad(format!(
                    "entropy is longer than {MAX_ENTROPY_BYTES} bytes"
                )));
            }
            // An empty entropy is the same as none.
            (!value.is_empty()).then_some(value)
        }
    };
    Ok((bytes, entropy))
}

/// Answers a `protect` request.
pub fn handle_protect(
    request: &ProtectRequest,
    protector: &dyn Protector,
) -> Result<ReplyBody, WireError> {
    let (data, entropy) = decode_input(&request.data, request.entropy.as_deref())?;
    let blob = protector
        .protect(&data, entropy.as_deref())
        .map_err(|_| WireError::new(ErrorCode::ProtectFailed, PROTECT_FAILED_MESSAGE))?;
    Ok(ReplyBody::Protect(DataReply {
        data: base64(&blob),
    }))
}

/// Answers an `unprotect` request.
pub fn handle_unprotect(
    request: &UnprotectRequest,
    protector: &dyn Protector,
) -> Result<ReplyBody, WireError> {
    let (blob, entropy) = decode_input(&request.data, request.entropy.as_deref())?;
    let data = protector
        .unprotect(&blob, entropy.as_deref())
        .map_err(|_| WireError::new(ErrorCode::UnprotectFailed, UNPROTECT_FAILED_MESSAGE))?;
    Ok(ReplyBody::Unprotect(DataReply {
        data: base64(&data),
    }))
}

/// A reversible stand-in for the system, for tests on any platform (this crate's and the helper's). It is not
/// protection: it frames the bytes the way a blob is framed (a marker, the
/// account, a check over the entropy, the bytes) so the cases a caller must
/// handle (another account, a different entropy, a damaged blob) arise.
pub struct StandIn {
    pub account: &'static str,
}

impl StandIn {
    const MARKER: &'static [u8] = b"NZDP1";

    fn check(entropy: Option<&[u8]>) -> u8 {
        entropy
            .unwrap_or(&[])
            .iter()
            .fold(0x5a_u8, |acc, b| acc.rotate_left(3) ^ b)
    }
}

impl Protector for StandIn {
    fn protect(&self, data: &[u8], entropy: Option<&[u8]>) -> Result<Vec<u8>, SystemFailure> {
        let mut blob = Self::MARKER.to_vec();
        blob.push(self.account.len() as u8);
        blob.extend_from_slice(self.account.as_bytes());
        blob.push(Self::check(entropy));
        blob.extend(data.iter().map(|b| b ^ 0xa5));
        Ok(blob)
    }

    fn unprotect(&self, blob: &[u8], entropy: Option<&[u8]>) -> Result<Vec<u8>, SystemFailure> {
        let invalid = SystemFailure { code: 13 };
        let rest = blob
            .strip_prefix(Self::MARKER)
            .ok_or(SystemFailure { code: 13 })?;
        let (len, rest) = rest.split_first().ok_or(SystemFailure { code: 13 })?;
        let len = usize::from(*len);
        if rest.len() < len + 1 {
            return Err(invalid);
        }
        let (account, rest) = rest.split_at(len);
        if account != self.account.as_bytes() {
            return Err(invalid);
        }
        let (check, body) = rest.split_first().ok_or(SystemFailure { code: 13 })?;
        if *check != Self::check(entropy) {
            return Err(invalid);
        }
        Ok(body.iter().map(|b| b ^ 0xa5).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ok_data(reply: Result<ReplyBody, WireError>) -> String {
        match reply.expect("an answer") {
            ReplyBody::Protect(r) | ReplyBody::Unprotect(r) => r.data,
            other => panic!("not a data reply: {other:?}"),
        }
    }

    #[test]
    fn round_trips_with_and_without_entropy() {
        let sys = StandIn { account: "ada" };
        for entropy in [None, Some(base64(b"namzu"))] {
            let secret = base64(b"a refresh token");
            let blob = ok_data(handle_protect(
                &ProtectRequest {
                    data: secret.clone(),
                    entropy: entropy.clone(),
                },
                &sys,
            ));
            let back = ok_data(handle_unprotect(
                &UnprotectRequest {
                    data: blob,
                    entropy,
                },
                &sys,
            ));
            assert_eq!(back, secret);
        }
    }

    #[test]
    fn another_account_a_wrong_entropy_and_a_damaged_blob_are_one_failure() {
        let ada = StandIn { account: "ada" };
        let bob = StandIn { account: "bob" };
        let blob = ok_data(handle_protect(
            &ProtectRequest {
                data: base64(b"secret"),
                entropy: Some(base64(b"e")),
            },
            &ada,
        ));
        let open = |sys: &StandIn, data: String, entropy: Option<String>| {
            handle_unprotect(&UnprotectRequest { data, entropy }, sys)
        };
        for reply in [
            open(&bob, blob.clone(), Some(base64(b"e"))),
            open(&ada, blob.clone(), Some(base64(b"other"))),
            open(&ada, blob.clone(), None),
            open(&ada, base64(b"not a blob"), None),
        ] {
            let e = reply.unwrap_err();
            assert_eq!(e.code, "unprotect_failed");
            assert_eq!(e.message, UNPROTECT_FAILED_MESSAGE);
        }
    }

    #[test]
    fn bad_input_is_refused_before_the_system_is_asked() {
        let sys = StandIn { account: "ada" };
        let refuse = |data: &str, entropy: Option<&str>| {
            handle_protect(
                &ProtectRequest {
                    data: data.to_owned(),
                    entropy: entropy.map(str::to_owned),
                },
                &sys,
            )
            .unwrap_err()
        };
        for e in [
            refuse("", None),
            refuse("not base64!", None),
            refuse(&base64(b"x"), Some("%%%")),
            refuse(&base64(b"x"), Some(&base64(&[0u8; MAX_ENTROPY_BYTES + 1]))),
            refuse(&base64(&vec![1u8; MAX_DATA_BYTES + 1]), None),
        ] {
            assert_eq!(e.code, "bad_request");
        }
    }
}
