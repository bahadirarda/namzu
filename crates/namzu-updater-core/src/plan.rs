//! The order of a swap and what undoes each part of it.

use crate::paths::{self, PathError};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    /// `install` -> `install.old-<version>`.
    MoveAside,
    /// `staged` -> `install`.
    PutInPlace,
    /// Both required files are in the new folder.
    Verify,
    /// The new app starts and stays up.
    Launch,
}

impl Step {
    pub fn name(self) -> &'static str {
        match self {
            Step::MoveAside => "move-aside",
            Step::PutInPlace => "put-in-place",
            Step::Verify => "verify",
            Step::Launch => "launch",
        }
    }
}

/// What to do about a step that failed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Rollback {
    /// Nothing had moved.
    NothingToUndo,
    /// Only the old folder moved: move it back.
    RenameBack,
    /// The new folder is in place: put it aside, then move the old one back.
    DiscardNewThenRenameBack,
}

pub fn decide_rollback(failed: Step) -> Rollback {
    match failed {
        Step::MoveAside => Rollback::NothingToUndo,
        Step::PutInPlace => Rollback::RenameBack,
        Step::Verify | Step::Launch => Rollback::DiscardNewThenRenameBack,
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SwapPlan {
    pub install: String,
    pub staged: String,
    pub old: String,
    pub failed: String,
    pub version: String,
    pub state_file: String,
}

impl SwapPlan {
    pub fn new(install: &str, staged: &str, version: &str) -> Result<SwapPlan, PathError> {
        paths::check(install, staged, version)?;
        Ok(SwapPlan {
            install: install.to_string(),
            staged: staged.to_string(),
            old: paths::old_dir(install, version),
            failed: paths::failed_dir(install, version),
            version: version.to_string(),
            state_file: paths::state_file(install),
        })
    }

    /// The renames and checks in the order they run.
    pub fn steps(&self) -> [Step; 4] {
        [
            Step::MoveAside,
            Step::PutInPlace,
            Step::Verify,
            Step::Launch,
        ]
    }

    /// `(from, to)` of a rename step.
    pub fn rename_of(&self, step: Step) -> Option<(&str, &str)> {
        match step {
            Step::MoveAside => Some((&self.install, &self.old)),
            Step::PutInPlace => Some((&self.staged, &self.install)),
            Step::Verify | Step::Launch => None,
        }
    }
}
