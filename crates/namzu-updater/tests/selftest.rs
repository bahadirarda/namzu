//! The built executable, run as the packing check and the update smoke run it.

use std::process::Command;

fn exe() -> Command {
    Command::new(env!("CARGO_BIN_EXE_namzu-updater"))
}

#[test]
fn selftest_names_the_protocol() {
    let out = exe().arg("--selftest").output().unwrap();
    assert!(out.status.success());
    let text = String::from_utf8_lossy(&out.stdout).to_string();
    // The first line is the packing check's text; the second is the range this helper accepts.
    let first = format!("namzu-updater/{}", namzu_updater_core::protocol::CURRENT);
    assert_eq!(text.lines().next(), Some(first.as_str()));
    let said = namzu_updater_core::protocol::parse_selftest(&text).unwrap();
    assert_eq!(said.current, namzu_updater_core::protocol::CURRENT);
    assert_eq!(said.min, 1);
}

#[test]
fn a_line_with_a_protocol_it_does_not_speak_exits_65() {
    let line = [
        "--install",
        "/p/Namzu",
        "--staged",
        "/p/Namzu.update-1.0.0",
        "--version",
        "1.0.0",
        "--pid",
        "1",
        "--log",
        "/l",
        "--user-data",
        "/u",
        "--protocol",
        "99",
    ];
    let out = exe().args(line).output().unwrap();
    assert_eq!(out.status.code(), Some(65));
    assert!(out.stdout.is_empty(), "it must not say ready");
}

#[test]
fn a_line_without_a_protocol_is_protocol_1() {
    // Parsed, and then refused only because the update itself runs on Windows.
    let line = [
        "--install",
        "/p/Namzu",
        "--staged",
        "/p/Namzu.update-1.0.0",
        "--version",
        "1.0.0",
        "--pid",
        "1",
        "--log",
        "/l",
        "--user-data",
        "/u",
    ];
    let out = exe().args(line).output().unwrap();
    assert_ne!(out.status.code(), Some(64));
    assert_ne!(out.status.code(), Some(65));
}

#[test]
fn a_bad_command_line_exits_64() {
    let out = exe().arg("--bogus").output().unwrap();
    assert_eq!(out.status.code(), Some(64));
    let out = exe().output().unwrap();
    assert_eq!(out.status.code(), Some(64));
}

#[test]
fn the_sweep_with_nothing_to_sweep_says_so() {
    // A folder that does not exist has no neighbours: nothing is read or removed.
    let out = exe()
        .args(["--gc", "/namzu-no-such-parent/Namzu", "--version", "1.0.0"])
        .output()
        .unwrap();
    assert!(out.status.success());
    assert_eq!(
        String::from_utf8_lossy(&out.stdout).trim(),
        "removed 0 skipped 0"
    );
}

#[test]
fn recovery_with_no_note_does_nothing() {
    let out = exe()
        .args(["--recover", "/namzu-no-such-parent/Namzu"])
        .output()
        .unwrap();
    assert!(out.status.success());
    assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), "Nothing");
}
