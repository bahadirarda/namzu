//! The real launcher executable, in a real folder.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, MutexGuard, PoisonError};

const LAUNCHER: &str = env!("CARGO_BIN_EXE_namzu-launcher");

/// The tests of this file run one at a time. A process that one test starts holds, until it has become
/// the new program, every file the others have open for writing; a launcher being copied at that moment
/// would then be refused with "Text file busy" when its own test starts it.
static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());

fn alone() -> MutexGuard<'static, ()> {
    ONE_AT_A_TIME.lock().unwrap_or_else(PoisonError::into_inner)
}

/// A fresh install folder named for the test, with the launcher copied into it.
fn install(test: &str) -> (PathBuf, PathBuf) {
    let dir = std::env::temp_dir().join(format!("namzu-launcher-{test}-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let launcher = dir.join(Path::new(LAUNCHER).file_name().unwrap());
    std::fs::copy(LAUNCHER, &launcher).unwrap();
    (dir, launcher)
}

#[test]
fn selftest_prints_the_protocol_line() {
    let _alone = alone();
    let out = Command::new(LAUNCHER)
        .arg("--launcher-selftest")
        .output()
        .unwrap();
    assert!(out.status.success());
    assert_eq!(
        String::from_utf8_lossy(&out.stdout).trim(),
        "namzu-launcher/1"
    );
}

#[test]
fn an_unknown_launcher_option_is_refused_without_starting_anything() {
    let _alone = alone();
    let out = Command::new(LAUNCHER)
        .arg("--launcher-nope")
        .output()
        .unwrap();
    assert_eq!(out.status.code(), Some(64));
}

#[test]
fn mark_good_ends_a_trial_in_the_file_next_to_the_launcher() {
    let _alone = alone();
    let (dir, launcher) = install("mark-good");
    std::fs::write(
        dir.join("current.json"),
        r#"{"current":"0.8.47","previous":"0.8.46","state":"trial","trialSince":5}"#,
    )
    .unwrap();
    let status = Command::new(&launcher)
        .arg("--launcher-mark-good=0.8.47")
        .status()
        .unwrap();
    assert!(status.success());
    let text = std::fs::read_to_string(dir.join("current.json")).unwrap();
    assert!(text.contains("\"state\": \"ok\""), "{text}");
    assert!(!text.contains("trialSince"), "{text}");
    // No temporary file is left behind.
    assert!(!dir.join("current.json.tmp").exists());
    let _ = std::fs::remove_dir_all(&dir);
}

/// The app is a script that writes where it was started and with what into a named pipe, so the
/// test learns it ran by reading the pipe, not by waiting for a time to pass.
#[cfg(unix)]
#[test]
fn the_app_is_started_in_the_install_folder_with_the_callers_arguments() {
    use std::os::unix::fs::PermissionsExt;

    let _alone = alone();
    let (dir, launcher) = install("start");
    let app_dir = dir.join("app-1.0.0");
    std::fs::create_dir_all(&app_dir).unwrap();
    let app = app_dir.join("Namzu-app.exe");
    std::fs::write(
        &app,
        "#!/bin/sh\nprintf '%s|%s' \"$PWD\" \"$*\" > \"$NAMZU_TEST_PIPE\"\n",
    )
    .unwrap();
    std::fs::set_permissions(&app, std::fs::Permissions::from_mode(0o755)).unwrap();
    std::fs::write(
        dir.join("current.json"),
        r#"{"current":"1.0.0","state":"ok"}"#,
    )
    .unwrap();
    let pipe = dir.join("pipe");
    assert!(
        Command::new("mkfifo")
            .arg(&pipe)
            .status()
            .unwrap()
            .success()
    );

    let other = std::env::temp_dir();
    let status = Command::new(&launcher)
        .args(["namzu://open?x=1", "--flag"])
        .current_dir(&other)
        .env("NAMZU_TEST_PIPE", &pipe)
        .status()
        .unwrap();
    assert!(status.success());
    // Opening the pipe for reading waits until the app opens it for writing; a hang here is a
    // launcher that did not start the app, and the test runner's own limit reports it.
    let said = std::fs::read_to_string(&pipe).unwrap();
    let expected = format!(
        "{}|namzu://open?x=1 --flag",
        dir.canonicalize().unwrap().display()
    );
    assert_eq!(said, expected);
    let _ = std::fs::remove_dir_all(&dir);
}
