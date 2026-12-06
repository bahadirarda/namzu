//! The check of a staged version before anything switches to it: run it with `--self-check` on a
//! scratch user-data folder and read what it says.
//!
//! The new app prints, and exits 0:
//!
//! ```text
//! namzu-app/<version>
//! engine-protocol <n>
//! ```
//!
//! A version that does not (wrong output, a non-zero exit, no answer in time) is moved to
//! `failed\<ver>` and recorded in `current.json` so nothing retries it.

use crate::fs::{Fs, Sleeper};
use crate::layout::{
    APP_EXE, FailedVersion, app_dir, failed_root, read_current, ready_path, staging_root,
    write_current,
};
use crate::paths::join;

/// What running the new app's `--self-check` came to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SelfCheckRun {
    Exited { code: i32, stdout: String },
    TimedOut,
    SpawnFailed(String),
}

pub trait HealthHost: Sleeper {
    /// Runs `exe --self-check --user-data-dir=<scratch>` in `dir`, ends it after `timeout_ms`.
    fn run_self_check(
        &mut self,
        exe: &str,
        dir: &str,
        scratch: &str,
        timeout_ms: u64,
    ) -> SelfCheckRun;
    fn log(&mut self, line: &str);
}

/// The default bound: the design's 10 seconds.
pub const TIMEOUT_MS: u64 = 10_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Said {
    pub engine_protocol: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProtocolRange {
    pub min: u32,
    pub max: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HealthError {
    NotStaged(String),
    SpawnFailed(String),
    TimedOut,
    ExitCode(i32),
    Unreadable(String),
    WrongVersion { expected: String, found: String },
    EngineProtocol { found: u32 },
}

impl HealthError {
    pub fn code(&self) -> &'static str {
        match self {
            HealthError::NotStaged(_) => "not-staged",
            HealthError::SpawnFailed(_) => "spawn-failed",
            HealthError::TimedOut => "timed-out",
            HealthError::ExitCode(_) => "exit-code",
            HealthError::Unreadable(_) => "unreadable",
            HealthError::WrongVersion { .. } => "wrong-version",
            HealthError::EngineProtocol { .. } => "engine-protocol",
        }
    }
}

impl std::fmt::Display for HealthError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            HealthError::NotStaged(w) => write!(f, "not staged: {w}"),
            HealthError::SpawnFailed(w) => write!(f, "could not start: {w}"),
            HealthError::TimedOut => write!(f, "no answer in time"),
            HealthError::ExitCode(c) => write!(f, "exited with {c}"),
            HealthError::Unreadable(w) => write!(f, "unreadable answer: {w}"),
            HealthError::WrongVersion { expected, found } => {
                write!(f, "says it is {found}, not {expected}")
            }
            HealthError::EngineProtocol { found } => {
                write!(f, "engine protocol {found} is not accepted")
            }
        }
    }
}

impl std::error::Error for HealthError {}

/// Reads the app's answer.
pub fn parse_answer(text: &str, version: &str) -> Result<Said, HealthError> {
    let mut lines = text.lines().map(str::trim).filter(|l| !l.is_empty());
    let first = lines
        .next()
        .ok_or_else(|| HealthError::Unreadable("empty".to_string()))?;
    let said = first
        .strip_prefix("namzu-app/")
        .ok_or_else(|| HealthError::Unreadable(first.to_string()))?;
    if said != version {
        return Err(HealthError::WrongVersion {
            expected: version.to_string(),
            found: said.to_string(),
        });
    }
    let second = lines
        .next()
        .ok_or_else(|| HealthError::Unreadable("no engine-protocol line".to_string()))?;
    let n = second
        .strip_prefix("engine-protocol ")
        .filter(|d| !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit()))
        .and_then(|d| d.parse().ok())
        .ok_or_else(|| HealthError::Unreadable(second.to_string()))?;
    Ok(Said { engine_protocol: n })
}

/// Pure decision over what the run came to.
pub fn judge(
    run: SelfCheckRun,
    version: &str,
    accepted: Option<ProtocolRange>,
) -> Result<Said, HealthError> {
    let stdout = match run {
        SelfCheckRun::SpawnFailed(w) => return Err(HealthError::SpawnFailed(w)),
        SelfCheckRun::TimedOut => return Err(HealthError::TimedOut),
        SelfCheckRun::Exited { code, .. } if code != 0 => return Err(HealthError::ExitCode(code)),
        SelfCheckRun::Exited { stdout, .. } => stdout,
    };
    let said = parse_answer(&stdout, version)?;
    if let Some(range) = accepted {
        if said.engine_protocol < range.min || said.engine_protocol > range.max {
            return Err(HealthError::EngineProtocol {
                found: said.engine_protocol,
            });
        }
    }
    Ok(said)
}

/// Runs the check on `app-<version>`. On a failure the folder goes to `failed\<version>` and
/// `current.json` records it; on success nothing changes.
pub fn check<F: Fs, H: HealthHost>(
    fs: &mut F,
    host: &mut H,
    root: &str,
    version: &str,
    accepted: Option<ProtocolRange>,
    timeout_ms: u64,
) -> Result<Said, HealthError> {
    let dir = app_dir(root, version);
    if fs.read_to_string(&ready_path(root, version)).is_none() {
        return Err(HealthError::NotStaged(format!(
            "{} has no marker",
            crate::paths::file_name(&dir)
        )));
    }
    let exe = join(&dir, APP_EXE);
    if fs.file_size(&exe).is_none() {
        let error = HealthError::NotStaged(format!("{APP_EXE} is missing"));
        put_aside(fs, host, root, version, &error);
        return Err(error);
    }
    let scratch = join(&staging_root(root), &format!("{version}.selfcheck"));
    let _ = fs.remove_tree(&scratch);
    let _ = fs.create_dir_all(&scratch);
    let run = host.run_self_check(&exe, &dir, &scratch, timeout_ms);
    let _ = fs.remove_tree(&scratch);
    match judge(run, version, accepted) {
        Ok(said) => {
            host.log(&format!(
                "health ok version={version} engine-protocol={}",
                said.engine_protocol
            ));
            Ok(said)
        }
        Err(error) => {
            host.log(&format!("health failed version={version}: {error}"));
            put_aside(fs, host, root, version, &error);
            Err(error)
        }
    }
}

/// `app-<version>` to `failed\<version>` (`-2`, `-3` ... when that name is taken), and one line in
/// `current.json`. Never touches the version that is running or the previous one.
fn put_aside<F: Fs, H: HealthHost>(
    fs: &mut F,
    host: &mut H,
    root: &str,
    version: &str,
    error: &HealthError,
) {
    let current = read_current(fs, root);
    if let Some(c) = &current {
        if c.keeps(version) {
            host.log(&format!("health: {version} is kept, not put aside"));
            return;
        }
    }
    let from = app_dir(root, version);
    let failed = failed_root(root);
    let _ = fs.create_dir_all(&failed);
    let mut target = join(&failed, version);
    let mut n = 1;
    while fs.exists(&target) {
        n += 1;
        target = join(&failed, &format!("{version}-{n}"));
    }
    match crate::layout::rename_patiently(fs, host, &from, &target) {
        Ok(()) => host.log(&format!("moved {version} to failed")),
        Err(e) => host.log(&format!("could not move {version} to failed: {e}")),
    }
    if let Some(mut c) = current {
        if !c.has_failed(version) {
            c.failed.push(FailedVersion {
                version: version.to_string(),
                reason: format!("health-check:{}", error.code()),
                at: 0,
            });
            if let Err(e) = write_current(fs, root, &c) {
                host.log(&format!("could not record the failure: {e}"));
            }
        }
    }
}
