//! The commands of the versioned layout (`--stage`, `--health`, `--prepare`, `--cleanup`,
//! `--update-launcher`) over the real file system. Each prints one line of JSON on standard output:
//! `{"ok":true,...}` and exit 0, or `{"ok":false,"code":"...","message":"..."}` and exit 1.

use std::io::Read;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use namzu_updater_core::args::{HealthArgs, StageArgs};
use namzu_updater_core::fs::{RealFs, Sleeper};
use namzu_updater_core::health::{self, HealthHost, ProtocolRange, SelfCheckRun};
use namzu_updater_core::launcher::{self, LauncherOutcome};
use namzu_updater_core::stage::{self, StageOutcome, StageRequest};
use namzu_updater_core::{cleanup, paths};
use serde_json::{Value, json};
use sha2::{Digest, Sha512};

use crate::RealSleeper;
use crate::unpack::FileUnpacker;

pub type Done = Result<Value, (String, String)>;

fn fail(code: &str, message: impl std::fmt::Display) -> (String, String) {
    (code.to_string(), message.to_string())
}

/// Lower-case hex of the SHA-512 of a file, read in chunks.
pub fn sha512_file(path: &str) -> std::io::Result<String> {
    let mut file = std::fs::File::open(path)?;
    let mut hasher = Sha512::new();
    let mut buf = vec![0u8; 256 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(namzu_updater_core::fs::hex(&hasher.finalize()))
}

pub fn stage(args: &StageArgs) -> Done {
    if let Some(expected) = &args.archive_sha512 {
        match sha512_file(&args.archive) {
            Ok(found) if &found == expected => {}
            Ok(_) => return Err(fail("archive-hash", "the archive does not match its hash")),
            Err(e) => return Err(fail("archive-missing", e)),
        }
    }
    let request = StageRequest {
        root: args.install.clone(),
        version: args.version.clone(),
        archive: args.archive.clone(),
        manifest_digest: args.manifest_digest.clone(),
    };
    match stage::stage(&mut RealFs, &mut RealSleeper, &mut FileUnpacker, &request) {
        Ok(StageOutcome::Staged { dir, digest }) => Ok(
            json!({"ok": true, "command": "stage", "state": "staged", "dir": dir, "digest": digest}),
        ),
        Ok(StageOutcome::AlreadyStaged { dir, digest }) => Ok(
            json!({"ok": true, "command": "stage", "state": "already-staged", "dir": dir, "digest": digest}),
        ),
        Err(e) => Err(fail(e.code(), e)),
    }
}

/// Runs the new app's `--self-check` as a child with a real timer.
pub struct RealHealthHost;

impl Sleeper for RealHealthHost {
    fn sleep_ms(&mut self, ms: u64) {
        std::thread::sleep(Duration::from_millis(ms));
    }
}

impl HealthHost for RealHealthHost {
    fn run_self_check(
        &mut self,
        exe: &str,
        dir: &str,
        scratch: &str,
        timeout_ms: u64,
    ) -> SelfCheckRun {
        let mut command = Command::new(exe);
        command
            .arg("--self-check")
            .arg(format!("--user-data-dir={scratch}"))
            .current_dir(dir)
            .env_remove("ELECTRON_RUN_AS_NODE")
            .env("NAMZU_SELF_CHECK", "1")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // CREATE_NO_WINDOW
            command.creation_flags(0x0800_0000);
        }
        let mut child = match command.spawn() {
            Ok(c) => c,
            Err(e) => return SelfCheckRun::SpawnFailed(e.to_string()),
        };
        let mut pipe = child.stdout.take();
        let reader = std::thread::spawn(move || {
            let mut text = String::new();
            if let Some(p) = pipe.as_mut() {
                let _ = p.take(64 * 1024).read_to_string(&mut text);
            }
            text
        });
        let started = Instant::now();
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break Some(status),
                Ok(None) => {}
                Err(_) => break None,
            }
            if started.elapsed() >= Duration::from_millis(timeout_ms) {
                let _ = child.kill();
                let _ = child.wait();
                let _ = reader.join();
                return SelfCheckRun::TimedOut;
            }
            std::thread::sleep(Duration::from_millis(50));
        };
        let stdout = reader.join().unwrap_or_default();
        match status {
            Some(s) => SelfCheckRun::Exited {
                code: s.code().unwrap_or(-1),
                stdout,
            },
            None => SelfCheckRun::SpawnFailed("could not wait for the app".to_string()),
        }
    }

    fn log(&mut self, line: &str) {
        eprintln!("namzu-updater: {line}");
    }
}

pub fn health(args: &HealthArgs) -> Done {
    let accepted = args
        .engine_protocol
        .map(|(min, max)| ProtocolRange { min, max });
    let timeout = args.timeout_ms.unwrap_or(health::TIMEOUT_MS);
    match health::check(
        &mut RealFs,
        &mut RealHealthHost,
        &args.install,
        &args.version,
        accepted,
        timeout,
    ) {
        Ok(said) => Ok(json!({
            "ok": true, "command": "health", "version": args.version,
            "engineProtocol": said.engine_protocol,
        })),
        Err(e) => Err(fail(e.code(), e)),
    }
}

pub fn cleanup(install: &str) -> Done {
    if !paths::normalize(install).contains('/') {
        return Err(fail("bad-paths", "the install folder is not a path"));
    }
    let report = cleanup::run(&mut RealFs, install);
    Ok(json!({
        "ok": true, "command": "cleanup",
        "removed": report.removed, "skipped": report.skipped, "declined": report.declined,
    }))
}

pub fn update_launcher(install: &str, version: &str, launcher_version: &str) -> Done {
    match launcher::update(
        &mut RealFs,
        &mut RealSleeper,
        install,
        version,
        launcher_version,
    ) {
        Ok(outcome) => {
            let (state, extra) = match outcome {
                LauncherOutcome::Nothing => ("nothing", Value::Null),
                LauncherOutcome::UpToDate => ("up-to-date", Value::Null),
                LauncherOutcome::Replaced { moved_to } => ("replaced", json!(moved_to)),
                LauncherOutcome::Repaired(how) => ("repaired", json!(how)),
            };
            Ok(json!({"ok": true, "command": "update-launcher", "state": state, "detail": extra}))
        }
        Err(e) => Err(fail("launcher-failed", e)),
    }
}

/// Prints a command's answer and returns its exit code.
pub fn report(done: Done) -> std::process::ExitCode {
    match done {
        Ok(value) => {
            println!("{value}");
            std::process::ExitCode::SUCCESS
        }
        Err((code, message)) => {
            println!("{}", json!({"ok": false, "code": code, "message": message}));
            std::process::ExitCode::from(1)
        }
    }
}

/// Stage, then check what was staged. A version that is not whole is never run.
pub fn prepare(stage_args: &StageArgs, health_args: &HealthArgs) -> Done {
    let staged = stage(stage_args)?;
    let checked = health(health_args)?;
    Ok(json!({
        "ok": true, "command": "prepare", "dir": staged["dir"], "digest": staged["digest"],
        "stage": staged["state"], "engineProtocol": checked["engineProtocol"],
    }))
}

/// Lowers this process's priority so unpacking does not compete with the app the person is using.
pub fn be_quiet() {
    #[cfg(windows)]
    crate::win::below_normal();
}

/// Sets `DisplayVersion` of the uninstall entry whose uninstaller lives in `install`.
#[cfg(windows)]
pub fn record_version(install: &str, version: &str) -> Done {
    if !paths::valid_version(version) {
        return Err(fail("bad-version", "the version cannot name a folder"));
    }
    if crate::win::record_version(install, version) {
        Ok(json!({"ok": true, "command": "record-version"}))
    } else {
        Err(fail("no-entry", "no uninstall entry names this install"))
    }
}

#[cfg(not(windows))]
pub fn record_version(_install: &str, _version: &str) -> Done {
    Err(fail(
        "windows-only",
        "the uninstall entry exists on Windows only",
    ))
}
