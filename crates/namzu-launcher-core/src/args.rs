//! The launcher's command line. Its own flags all start `--launcher-`; everything else is the
//! app's and is passed through untouched and in order, including a `namzu://` link.

use namzu_updater_core::paths::valid_version;

/// The first line `--launcher-selftest` prints.
pub const PROTOCOL: &str = "namzu-launcher/1";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Command {
    /// Start the app. With `wait_pid`, wait first (at most [`WAIT_MS`]) for that process to end.
    Run {
        wait_pid: Option<u32>,
        pass: Vec<String>,
    },
    /// The app says its window is shown and its engine is ready.
    MarkGood {
        version: String,
    },
    /// The app of a version in trial ended normally before it was marked good.
    QuitClean {
        version: String,
    },
    /// The schedule service's task: run the CURRENT version's app attached with these arguments
    /// (they include `--schedule-daemon`), wait for it and exit with its code. No version switch,
    /// no trial, no cleanup.
    Daemon {
        pass: Vec<String>,
    },
    Selftest,
}

/// The app's own switch that makes the launcher a pass-through for the schedule daemon.
pub const SCHEDULE_DAEMON_FLAG: &str = "--schedule-daemon";

/// How long a restart waits for the old app to end.
pub const WAIT_MS: u64 = 10_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ArgsError {
    /// A `--launcher-` flag this launcher does not know, or one with a bad value.
    Bad(String),
}

impl std::fmt::Display for ArgsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ArgsError::Bad(a) => write!(f, "{a:?} is not a launcher option"),
        }
    }
}

impl std::error::Error for ArgsError {}

pub fn parse(argv: &[String]) -> Result<Command, ArgsError> {
    let mut wait_pid = None;
    let mut mark_good = None;
    let mut quit_clean = None;
    let mut selftest = false;
    let mut pass = Vec::new();
    for arg in argv {
        if !arg.starts_with("--launcher-") {
            pass.push(arg.clone());
        } else if let Some(v) = arg.strip_prefix("--launcher-wait-pid=") {
            match v.parse::<u32>() {
                Ok(n) if n > 0 => wait_pid = Some(n),
                _ => return Err(ArgsError::Bad(arg.clone())),
            }
        } else if let Some(v) = arg.strip_prefix("--launcher-mark-good=") {
            if !valid_version(v) {
                return Err(ArgsError::Bad(arg.clone()));
            }
            mark_good = Some(v.to_string());
        } else if let Some(v) = arg.strip_prefix("--launcher-quit-clean=") {
            if !valid_version(v) {
                return Err(ArgsError::Bad(arg.clone()));
            }
            quit_clean = Some(v.to_string());
        } else if arg == "--launcher-selftest" {
            selftest = true;
        } else {
            return Err(ArgsError::Bad(arg.clone()));
        }
    }
    if selftest {
        return Ok(Command::Selftest);
    }
    if let Some(version) = mark_good {
        return Ok(Command::MarkGood { version });
    }
    if let Some(version) = quit_clean {
        return Ok(Command::QuitClean { version });
    }
    if pass.iter().any(|a| a == SCHEDULE_DAEMON_FLAG) {
        return Ok(Command::Daemon { pass });
    }
    Ok(Command::Run { wait_pid, pass })
}
