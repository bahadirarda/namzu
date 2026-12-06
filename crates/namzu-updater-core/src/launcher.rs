//! The launcher replacing itself.
//!
//! A package may carry `Namzu.exe.new` at the top of its app folder. Once that version is marked
//! good, the helper puts it in place of `Namzu.exe`: Windows lets a running executable be renamed,
//! so the old file moves to `Namzu.exe.old-<n>`, the new one takes the original name, and the old
//! one is removed by the cleanup of a later start (while it still runs, the removal is skipped).
//!
//! Order, so a kill between two steps loses nothing: copy the new file next to the launcher as
//! `Namzu.exe.next`; rename the launcher aside; rename `.next` into place; write
//! `launcherVersion`. [`repair`] finishes or undoes a run that was cut short.

use crate::fs::{Fs, FsError, Sleeper};
use crate::layout::{
    LAUNCHER_EXE, LAUNCHER_NEW, TrialState, app_dir, read_current, rename_patiently, write_current,
};
use crate::paths::join;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LauncherOutcome {
    /// The package carries no new launcher.
    Nothing,
    /// `current.json` already says this launcher version.
    UpToDate,
    Replaced {
        moved_to: String,
    },
    /// A cut-short run was finished or undone.
    Repaired(&'static str),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LauncherError {
    /// The version is not the running, good one.
    NotGood(String),
    NoPointer,
    Empty,
    Failed(String),
}

impl std::fmt::Display for LauncherError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            LauncherError::NotGood(w) => write!(f, "not done: {w}"),
            LauncherError::NoPointer => write!(f, "there is no current.json"),
            LauncherError::Empty => write!(f, "the new launcher is empty"),
            LauncherError::Failed(w) => write!(f, "{w}"),
        }
    }
}

impl std::error::Error for LauncherError {}

fn failed(e: FsError) -> LauncherError {
    LauncherError::Failed(e.to_string())
}

fn old_name(fs: &dyn Fs, root: &str) -> String {
    let mut n = 1;
    loop {
        let candidate = join(root, &format!("{LAUNCHER_EXE}.old-{n}"));
        if !fs.exists(&candidate) {
            return candidate;
        }
        n += 1;
    }
}

/// Finishes or undoes a run that was killed between its renames.
pub fn repair(fs: &mut dyn Fs, sleeper: &mut dyn Sleeper, root: &str) -> Option<&'static str> {
    let launcher = join(root, LAUNCHER_EXE);
    if fs.exists(&launcher) {
        return None;
    }
    let next = join(root, &format!("{LAUNCHER_EXE}.next"));
    if fs.exists(&next) && rename_patiently(fs, sleeper, &next, &launcher).is_ok() {
        return Some("finished");
    }
    let mut n = 1;
    let mut newest = None;
    loop {
        let candidate = join(root, &format!("{LAUNCHER_EXE}.old-{n}"));
        if !fs.exists(&candidate) {
            break;
        }
        newest = Some(candidate);
        n += 1;
    }
    if let Some(old) = newest {
        if rename_patiently(fs, sleeper, &old, &launcher).is_ok() {
            return Some("restored");
        }
    }
    None
}

pub fn update(
    fs: &mut dyn Fs,
    sleeper: &mut dyn Sleeper,
    root: &str,
    version: &str,
    launcher_version: &str,
) -> Result<LauncherOutcome, LauncherError> {
    if let Some(done) = repair(fs, sleeper, root) {
        return Ok(LauncherOutcome::Repaired(done));
    }
    let mut current = read_current(fs, root).ok_or(LauncherError::NoPointer)?;
    if current.current != version || current.state != TrialState::Ok {
        return Err(LauncherError::NotGood(format!(
            "{version} is not the running version marked good"
        )));
    }
    let new = join(&app_dir(root, version), LAUNCHER_NEW);
    match fs.file_size(&new) {
        None => return Ok(LauncherOutcome::Nothing),
        Some(0) => return Err(LauncherError::Empty),
        Some(_) => {}
    }
    if current.launcher_version.as_deref() == Some(launcher_version) {
        return Ok(LauncherOutcome::UpToDate);
    }
    let launcher = join(root, LAUNCHER_EXE);
    let next = join(root, &format!("{LAUNCHER_EXE}.next"));
    fs.copy_file(&new, &next).map_err(failed)?;
    let aside = old_name(fs, root);
    if fs.exists(&launcher) {
        if let Err(e) = rename_patiently(fs, sleeper, &launcher, &aside) {
            let _ = fs.remove_file(&next);
            return Err(failed(e));
        }
    }
    if let Err(e) = rename_patiently(fs, sleeper, &next, &launcher) {
        // Put the old launcher back; a root without one cannot start.
        let _ = rename_patiently(fs, sleeper, &aside, &launcher);
        let _ = fs.remove_file(&next);
        return Err(failed(e));
    }
    current.launcher_version = Some(launcher_version.to_string());
    write_current(fs, root, &current).map_err(failed)?;
    Ok(LauncherOutcome::Replaced { moved_to: aside })
}
