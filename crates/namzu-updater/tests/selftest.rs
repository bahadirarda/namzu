//! The built executable, run as the packing check and the update smoke run it.

use std::process::Command;

fn exe() -> Command {
    Command::new(env!("CARGO_BIN_EXE_namzu-updater"))
}

#[test]
fn selftest_names_the_protocol() {
    let out = exe().arg("--selftest").output().unwrap();
    assert!(out.status.success());
    assert_eq!(
        String::from_utf8_lossy(&out.stdout).trim(),
        "namzu-updater/1"
    );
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
