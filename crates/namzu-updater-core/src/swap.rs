//! Running a plan against a file system: the renames with their retries, the
//! checks, the rollback, and what a next start does about a cut-short swap.

use crate::fs::{Fs, FsError, FsErrorKind, Sleeper};
use crate::message::{self, Failure, ResultFile};
use crate::plan::{Rollback, Step, SwapPlan, decide_rollback};
use crate::state::{self, Phase, Recovery, State};
use crate::verify::verify;

/// A folder with files under a scanner or a preview can refuse a rename for a
/// moment. Twenty tries a quarter of a second apart, then the swap is undone.
pub const RENAME_ATTEMPTS: u32 = 20;
pub const RENAME_DELAY_MS: u64 = 250;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SwapOutcome {
    /// The new folder is in place and whole.
    Swapped,
    /// The first rename failed: nothing moved.
    NotApplied(Failure),
    /// A step failed after something moved; everything was put back.
    RolledBack(Failure),
    /// A step failed and the folders could not be put back.
    Manual(Failure),
}

fn rename_with_retries(
    fs: &mut dyn Fs,
    sleeper: &mut dyn Sleeper,
    from: &str,
    to: &str,
) -> Result<(), FsError> {
    let mut last = FsError::new(FsErrorKind::Other, "no attempt was made");
    for attempt in 0..RENAME_ATTEMPTS {
        match fs.rename(from, to) {
            Ok(()) => return Ok(()),
            Err(e) if e.kind == FsErrorKind::NotFound => return Err(e),
            Err(e) => last = e,
        }
        if attempt + 1 < RENAME_ATTEMPTS {
            sleeper.sleep_ms(RENAME_DELAY_MS);
        }
    }
    Err(last)
}

fn write_state(fs: &mut dyn Fs, plan: &SwapPlan, phase: Phase, started_at: u64) {
    // The note is a safety net; failing to write it never stops the swap.
    let _ = fs.write(
        &plan.state_file,
        &State::new(plan, phase, started_at).to_json(),
    );
}

/// Undoes what a failed `step` left, by the table in [`decide_rollback`].
pub fn roll_back(
    fs: &mut dyn Fs,
    sleeper: &mut dyn Sleeper,
    plan: &SwapPlan,
    failed: Step,
) -> Result<(), FsError> {
    match decide_rollback(failed) {
        Rollback::NothingToUndo => Ok(()),
        Rollback::RenameBack => rename_with_retries(fs, sleeper, &plan.old, &plan.install),
        Rollback::DiscardNewThenRenameBack => {
            rename_with_retries(fs, sleeper, &plan.install, &plan.failed)?;
            rename_with_retries(fs, sleeper, &plan.old, &plan.install)
        }
    }
}

fn undone(
    fs: &mut dyn Fs,
    sleeper: &mut dyn Sleeper,
    plan: &SwapPlan,
    failed: Step,
    cause: Failure,
    started_at: u64,
) -> SwapOutcome {
    match roll_back(fs, sleeper, plan, failed) {
        Ok(()) => {
            write_state(fs, plan, Phase::RolledBack, started_at);
            SwapOutcome::RolledBack(cause)
        }
        Err(e) => SwapOutcome::Manual(Failure::ManualRequired(format!(
            "{} ({}), then the rollback failed: {}",
            cause.detail(),
            failed.name(),
            e
        ))),
    }
}

/// The two renames, with the note written before them and a check after.
/// `on_step` is told what is about to run, for the progress window and the log.
pub fn execute(
    fs: &mut dyn Fs,
    sleeper: &mut dyn Sleeper,
    plan: &SwapPlan,
    started_at: u64,
    on_step: &mut dyn FnMut(Step),
) -> SwapOutcome {
    // A copy put aside by an earlier attempt at this same version would make the put-aside
    // of a failed copy collide with it, and the rollback would then fail.
    if fs.exists(&plan.failed) {
        let _ = fs.remove_tree(&plan.failed);
    }
    write_state(fs, plan, Phase::Swapping, started_at);

    on_step(Step::MoveAside);
    if rename_with_retries(fs, sleeper, &plan.install, &plan.old).is_err() {
        write_state(fs, plan, Phase::RolledBack, started_at);
        return SwapOutcome::NotApplied(Failure::MoveAsideFailed);
    }

    on_step(Step::PutInPlace);
    if rename_with_retries(fs, sleeper, &plan.staged, &plan.install).is_err() {
        return undone(
            fs,
            sleeper,
            plan,
            Step::PutInPlace,
            Failure::PutInPlaceFailed,
            started_at,
        );
    }

    on_step(Step::Verify);
    if let Err(e) = verify(fs, &plan.install) {
        return undone(
            fs,
            sleeper,
            plan,
            Step::Verify,
            Failure::VerifyFailed(e.to_string()),
            started_at,
        );
    }

    write_state(fs, plan, Phase::Done, started_at);
    SwapOutcome::Swapped
}

/// The new app started and stopped at once: put the old folder back.
pub fn roll_back_after_launch(
    fs: &mut dyn Fs,
    sleeper: &mut dyn Sleeper,
    plan: &SwapPlan,
    started_at: u64,
) -> SwapOutcome {
    undone(
        fs,
        sleeper,
        plan,
        Step::Launch,
        Failure::NewAppDied,
        started_at,
    )
}

/// What a start finds and does about a note left by a helper that was killed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Recovered {
    pub recovery: Recovery,
    /// The line for the next start, when there is one to say.
    pub result: Option<ResultFile>,
}

/// Reads the note beside `install`, acts on the table in [`state::decide`] and
/// leaves the note as `Done` or `RolledBack` so it is not acted on twice.
pub fn recover(fs: &mut dyn Fs, sleeper: &mut dyn Sleeper, install: &str) -> Recovered {
    let note = crate::paths::state_file(install);
    let Some(state) = state::read(fs, &note) else {
        return Recovered {
            recovery: Recovery::Nothing,
            result: None,
        };
    };
    let recovery = state::decide(&state, fs);
    let Ok(plan) = SwapPlan::new(&state.install, &state.staged_dir, &state.version) else {
        return Recovered {
            recovery: Recovery::Manual,
            result: None,
        };
    };
    let settle = |fs: &mut dyn Fs, phase: Phase| {
        let _ = fs.write(
            &plan.state_file,
            &State {
                phase,
                ..state.clone()
            }
            .to_json(),
        );
    };
    match recovery {
        Recovery::Nothing | Recovery::Manual => Recovered {
            recovery,
            result: None,
        },
        Recovery::Clean => {
            settle(fs, Phase::RolledBack);
            Recovered {
                recovery,
                result: None,
            }
        }
        Recovery::Finish => {
            if verify(fs, &plan.install).is_ok() {
                settle(fs, Phase::Done);
                Recovered {
                    recovery,
                    result: Some(message::finished(&state.version)),
                }
            } else if roll_back(fs, sleeper, &plan, Step::Verify).is_ok() {
                settle(fs, Phase::RolledBack);
                Recovered {
                    recovery: Recovery::Restore,
                    result: Some(message::restored(&state.version)),
                }
            } else {
                Recovered {
                    recovery: Recovery::Manual,
                    result: None,
                }
            }
        }
        Recovery::Restore => {
            if roll_back(fs, sleeper, &plan, Step::PutInPlace).is_ok() {
                settle(fs, Phase::RolledBack);
                Recovered {
                    recovery,
                    result: Some(message::restored(&state.version)),
                }
            } else {
                Recovered {
                    recovery: Recovery::Manual,
                    result: None,
                }
            }
        }
    }
}
