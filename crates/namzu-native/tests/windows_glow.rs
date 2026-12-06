//! The screen-edge glow on a real desktop, on Windows only: one window per
//! monitor, kept out of screen capture, off again on request. Windows 10
//! version 2004 or later is where exclusion exists; on an older system the
//! helper says so (`excluded: false`) and draws a ring, which this test then
//! does not hold to the pixel check.
//!
//! Run in the windows-helper CI job; never on a developer's own desktop.
#![cfg(windows)]

mod common;

use common::{Helper, hello};
use namzu_native_core::capture::{CaptureRequest, CaptureTarget};
use namzu_native_core::presence::PresenceGlowOnRequest;
use namzu_native_core::protocol::{ReplyBody, Request};
use std::time::Duration;

fn corner_hash(h: &mut Helper, into: &str) -> String {
    let ReplyBody::Capture(shot) = h
        .call(Request::Capture(CaptureRequest {
            target: CaptureTarget::Region {
                x: 0,
                y: 0,
                width: 64,
                height: 64,
            },
            into: Some(into.to_owned()),
            inline: None,
            cursor: None,
            timeout_ms: None,
        }))
        .expect("capture")
    else {
        panic!("capture")
    };
    shot.sha256
}

#[test]
fn the_glow_is_on_every_monitor_and_not_in_a_screenshot() {
    let mut h = Helper::start();
    let hi = hello(&mut h);
    assert!(hi.caps.iter().any(|c| c == "glow"), "missing cap glow");
    let dir = std::env::temp_dir().join(format!("namzu-glow-test-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let into = dir.to_string_lossy().into_owned();

    // Off: a heartbeat and an off with nothing running are answered, not refused.
    h.call(Request::PresenceHeartbeat).expect("heartbeat");
    h.call(Request::PresenceGlowOff).expect("off");

    let before = corner_hash(&mut h, &into);
    let ReplyBody::PresenceGlowOn(on) = h
        .call(Request::PresenceGlowOn(PresenceGlowOnRequest::default()))
        .expect("glow_on")
    else {
        panic!("glow_on")
    };
    assert!(on.monitors >= 1, "a window for each monitor: {on:?}");
    // The glow breathes to full strength after a second; a picture taken then
    // would show it if the windows were not kept out of capture.
    std::thread::sleep(Duration::from_millis(1_000));
    h.call(Request::PresenceHeartbeat).expect("heartbeat");
    if on.excluded {
        assert_eq!(
            corner_hash(&mut h, &into),
            before,
            "the corner of the screen looks the same with the glow on"
        );
    }
    // Waiting for the model changes the strength, not the answer.
    h.call(Request::PresenceGlowOn(PresenceGlowOnRequest { dim: true }))
        .expect("dim");
    h.call(Request::PresenceGlowOff).expect("off");
}
