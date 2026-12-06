//! The trial and rollback state machine: what `current.json` becomes at a start, and which
//! version that start runs. No file is touched here; [`decide`] takes what the launcher saw and
//! answers, and the vectors in `conformance/namzu-updater/launcher-transitions.json` hold it to
//! the same answers in every language.
//!
//! The rules, in order:
//!
//! 1. **A trial that is still running** is left alone; the start runs the same version (the app
//!    forwards it to the window that is open).
//! 2. **A trial whose app is gone** ended one of two ways. If it lived at least the trial window
//!    (60 s) it ran long enough to count as good. If it ended sooner it is given up on: the
//!    previous version becomes current again, the version is recorded in `failed` and is never
//!    tried again. With no previous version the start runs the failed one anyway, state `failed`.
//! 3. **Two given-up versions in a row** (`failures` reaches [`Policy::crash_limit`]) pause
//!    updating until a version newer than the newest one given up on arrives.
//! 4. **A staged version** (its folder is whole and its `.ready` marker matches) becomes current,
//!    in trial, only when no app of this install is running, so two versions never run side by
//!    side, and only when it is newer than the current one, has not failed and is not at or
//!    below the pause.
//! 5. **A current folder that is gone** falls back to the previous one.

use namzu_updater_core::gc::not_newer;

use crate::current::{CurrentFile, Failure, State};

/// The numbers the rules use.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Policy {
    /// How long a new version must live, without being marked good, to count as good.
    pub trial_window_ms: u64,
    /// Given-up versions in a row that pause updating.
    pub crash_limit: u32,
}

impl Default for Policy {
    fn default() -> Self {
        Policy {
            trial_window_ms: 60_000,
            crash_limit: 2,
        }
    }
}

/// What the launcher saw at this start.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Seen {
    /// Milliseconds since the Unix epoch.
    pub now: u64,
    /// Versions of this install that have a running app.
    pub running: Vec<String>,
    /// Versions whose folder is on disk with the program in it.
    pub present: Vec<String>,
    /// Versions whose folder holds a `.ready` marker that matches its manifest.
    pub ready: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Why {
    /// The current version, nothing changed.
    Normal,
    /// A trial that is still running; the same version is started.
    TrialRunning,
    /// A trial that ended after the window, counted as good.
    TrialAccepted,
    /// A staged version became current, in trial.
    Promoted,
    /// A trial whose app ended normally before it was marked good: the same version runs again,
    /// as a new trial, and nothing is held against it.
    TrialQuit,
    /// A trial that ended early: the previous version is current again.
    RolledBack { version: String },
    /// A trial that ended early and no earlier version exists.
    NoPrevious { version: String },
    /// The current folder is gone: the previous version is current.
    CurrentMissing { version: String },
}

impl Why {
    /// The fixed word the log and the vectors use.
    pub fn word(&self) -> &'static str {
        match self {
            Why::Normal => "normal",
            Why::TrialRunning => "trial-running",
            Why::TrialAccepted => "trial-accepted",
            Why::TrialQuit => "trial-quit",
            Why::Promoted => "promoted",
            Why::RolledBack { .. } => "rolled-back",
            Why::NoPrevious { .. } => "no-previous",
            Why::CurrentMissing { .. } => "current-missing",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Decision {
    pub file: CurrentFile,
    /// The version to start.
    pub start: String,
    pub why: Why,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DecideError {
    /// Neither the current nor the previous folder is on disk.
    NothingToStart,
}

impl std::fmt::Display for DecideError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            DecideError::NothingToStart => write!(f, "no version of the app is on disk"),
        }
    }
}

impl std::error::Error for DecideError {}

fn is_present(seen: &Seen, version: &str) -> bool {
    seen.present.iter().any(|v| v == version)
}

fn is_running(seen: &Seen, version: &str) -> bool {
    seen.running.iter().any(|v| v == version)
}

/// The newest version in `failed`, for the pause.
fn newest_failed(file: &CurrentFile) -> Option<String> {
    let mut newest: Option<&String> = None;
    for f in &file.failed {
        match newest {
            Some(n) if not_newer(&f.version, n) => {}
            _ => newest = Some(&f.version),
        }
    }
    newest.cloned()
}

/// A trial that counts as good: the failures in a row end, and a pause the version is above ends.
fn accept(file: &mut CurrentFile) {
    file.state = State::Ok;
    file.quit_clean = false;
    file.trial_since = None;
    file.failures = 0;
    if file
        .paused
        .as_ref()
        .is_some_and(|p| !not_newer(&file.current, p))
    {
        file.paused = None;
    }
}

/// Gives up on the current version: the previous one becomes current again, and the version is
/// recorded as failed, so it is never tried again. Without a usable previous version the state is
/// `failed` and the same version is started, as the only one there is.
pub fn roll_back(
    file: &CurrentFile,
    reason: &str,
    now: u64,
    previous_present: bool,
    policy: &Policy,
) -> Decision {
    let mut next = file.clone();
    let bad = file.current.clone();
    give_up(&mut next, &bad, reason, now, policy);
    next.trial_since = None;
    next.quit_clean = false;
    match file.previous.as_ref().filter(|_| previous_present) {
        Some(previous) => {
            next.current = previous.clone();
            next.previous = None;
            next.state = State::Ok;
            Decision {
                start: next.current.clone(),
                file: next,
                why: Why::RolledBack { version: bad },
            }
        }
        None => {
            next.state = State::Failed;
            Decision {
                start: next.current.clone(),
                file: next,
                why: Why::NoPrevious { version: bad },
            }
        }
    }
}

fn give_up(file: &mut CurrentFile, version: &str, reason: &str, now: u64, policy: &Policy) {
    if !file.has_failed(version) {
        file.failed.push(Failure {
            version: version.to_string(),
            reason: reason.to_string(),
            at: now,
        });
    }
    file.failures += 1;
    if file.failures >= policy.crash_limit {
        file.paused = newest_failed(file);
    }
}

/// The version a start would switch to, if any: newer than the current one, whole, not failed,
/// above the pause. The newest such version wins.
fn candidate(file: &CurrentFile, seen: &Seen) -> Option<String> {
    let mut best: Option<&String> = None;
    for v in &seen.ready {
        if not_newer(v, &file.current) || file.has_failed(v) || !is_present(seen, v) {
            continue;
        }
        if let Some(p) = &file.paused {
            if not_newer(v, p) {
                continue;
            }
        }
        match best {
            Some(b) if not_newer(v, b) => {}
            _ => best = Some(v),
        }
    }
    best.cloned()
}

pub fn decide(file: &CurrentFile, seen: &Seen, policy: &Policy) -> Result<Decision, DecideError> {
    let mut next = file.clone();

    if file.state == State::Trial {
        if is_running(seen, &file.current) {
            // `quit_clean` stays as it is: an app that reported its quit may still be on its way
            // out, and a start in that moment must not turn its normal quit into a failed start.
            return Ok(Decision {
                start: next.current.clone(),
                file: next,
                why: Why::TrialRunning,
            });
        }
        // A normal quit before the app was marked good is not a failed start: no rollback and no
        // mark against the version, and it is not proof either, so the trial begins again.
        if file.quit_clean && is_present(seen, &file.current) {
            next.quit_clean = false;
            next.trial_since = Some(seen.now);
            return Ok(Decision {
                start: next.current.clone(),
                file: next,
                why: Why::TrialQuit,
            });
        }
        // A trial with no start time was written by something that put the version in place but
        // never ran it (the installer's conversion): this start is its first, so the trial begins
        // now. Reading it as an app that already died would roll back a start that never happened.
        if file.trial_since.is_none() && is_present(seen, &file.current) {
            next.trial_since = Some(seen.now);
            return Ok(Decision {
                start: next.current.clone(),
                file: next,
                why: Why::Promoted,
            });
        }
        let lived = seen
            .now
            .saturating_sub(file.trial_since.unwrap_or(seen.now));
        if lived >= policy.trial_window_ms {
            accept(&mut next);
            return settle(next, seen, Why::TrialAccepted);
        }
        let previous_present = file.previous.as_ref().is_some_and(|p| is_present(seen, p));
        return Ok(roll_back(
            file,
            "exited-early",
            seen.now,
            previous_present,
            policy,
        ));
    }

    settle(next, seen, Why::Normal)
}

/// The part of a start that does not depend on a trial: the current folder must exist, and a
/// staged version may take over.
fn settle(mut next: CurrentFile, seen: &Seen, why: Why) -> Result<Decision, DecideError> {
    if !is_present(seen, &next.current) {
        let gone = next.current.clone();
        return match next.previous.clone().filter(|p| is_present(seen, p)) {
            Some(previous) => {
                if !next.has_failed(&gone) {
                    next.failed.push(Failure {
                        version: gone.clone(),
                        reason: "missing".to_string(),
                        at: seen.now,
                    });
                }
                next.current = previous;
                next.previous = None;
                next.state = State::Ok;
                next.trial_since = None;
                next.quit_clean = false;
                Ok(Decision {
                    start: next.current.clone(),
                    file: next,
                    why: Why::CurrentMissing { version: gone },
                })
            }
            None => Err(DecideError::NothingToStart),
        };
    }
    if seen.running.is_empty() {
        if let Some(version) = candidate(&next, seen) {
            next.previous = Some(next.current.clone());
            next.current = version;
            next.state = State::Trial;
            next.trial_since = Some(seen.now);
            return Ok(Decision {
                start: next.current.clone(),
                file: next,
                why: Why::Promoted,
            });
        }
    }
    Ok(Decision {
        start: next.current.clone(),
        file: next,
        why,
    })
}

/// What `mark-good` does: a trial of exactly this version becomes `ok`. `None` when it does not
/// apply (a different version, or no trial).
pub fn mark_good(file: &CurrentFile, version: &str) -> Option<CurrentFile> {
    if file.state != State::Trial || file.current != version {
        return None;
    }
    let mut next = file.clone();
    accept(&mut next);
    Some(next)
}

/// What `quit-clean` does: the app of a trial of exactly this version ended normally before it was
/// marked good. `None` when it does not apply (a different version, or no trial).
pub fn quit_clean(file: &CurrentFile, version: &str) -> Option<CurrentFile> {
    if file.state != State::Trial || file.current != version {
        return None;
    }
    let mut next = file.clone();
    next.quit_clean = true;
    Some(next)
}

/// A file for when `current.json` is missing or damaged: the newest version on disk, `ok`.
pub fn recover(present: &[String]) -> Option<CurrentFile> {
    let mut best: Option<&String> = None;
    for v in present {
        match best {
            Some(b) if not_newer(v, b) => {}
            _ => best = Some(v),
        }
    }
    best.map(|v| CurrentFile::new(v))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seen(now: u64, running: &[&str], present: &[&str], ready: &[&str]) -> Seen {
        let own = |l: &[&str]| l.iter().map(|s| s.to_string()).collect();
        Seen {
            now,
            running: own(running),
            present: own(present),
            ready: own(ready),
        }
    }

    fn trial(current: &str, previous: Option<&str>, since: u64) -> CurrentFile {
        let mut f = CurrentFile::new(current);
        f.previous = previous.map(str::to_string);
        f.state = State::Trial;
        f.trial_since = Some(since);
        f
    }

    #[test]
    fn a_failed_version_is_not_tried_again_but_a_newer_one_is() {
        let p = Policy::default();
        let mut f = CurrentFile::new("1.0.0");
        f.failed.push(Failure {
            version: "1.1.0".into(),
            reason: "exited-early".into(),
            at: 1,
        });
        let both = seen(10, &[], &["1.0.0", "1.1.0", "1.2.0"], &["1.1.0", "1.2.0"]);
        assert_eq!(decide(&f, &both, &p).unwrap().file.current, "1.2.0");
        let only_old = seen(10, &[], &["1.0.0", "1.1.0"], &["1.1.0"]);
        assert_eq!(decide(&f, &only_old, &p).unwrap().file.current, "1.0.0");
    }

    #[test]
    fn the_second_failure_in_a_row_pauses_updating() {
        let p = Policy::default();
        let mut f = trial("1.2.0", Some("1.0.0"), 100);
        f.failures = 1;
        f.failed.push(Failure {
            version: "1.1.0".into(),
            reason: "exited-early".into(),
            at: 1,
        });
        let d = decide(&f, &seen(200, &[], &["1.0.0", "1.2.0"], &[]), &p).unwrap();
        assert_eq!(d.file.paused.as_deref(), Some("1.2.0"));
        assert_eq!(d.file.failures, 2);
    }

    #[test]
    fn recover_picks_the_newest_folder() {
        let present: Vec<String> = ["0.9.0", "0.10.0", "0.8.1"].map(String::from).to_vec();
        assert_eq!(recover(&present).unwrap().current, "0.10.0");
        assert!(recover(&[]).is_none());
    }
}
