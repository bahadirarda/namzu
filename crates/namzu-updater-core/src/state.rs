//! The note written before each rename. If the helper is killed in the middle,
//! the next start reads it and decides what to do.

use serde::{Deserialize, Serialize};

use crate::fs::Fs;
use crate::plan::SwapPlan;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Phase {
    Swapping,
    Done,
    RolledBack,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct State {
    pub phase: Phase,
    pub version: String,
    pub started_at: u64,
    pub install: String,
    pub old_dir: String,
    pub staged_dir: String,
}

impl State {
    pub fn new(plan: &SwapPlan, phase: Phase, started_at: u64) -> State {
        State {
            phase,
            version: plan.version.clone(),
            started_at,
            install: plan.install.clone(),
            old_dir: plan.old.clone(),
            staged_dir: plan.staged.clone(),
        }
    }

    pub fn to_json(&self) -> String {
        serde_json::to_string(self).unwrap_or_default()
    }

    pub fn from_json(text: &str) -> Option<State> {
        serde_json::from_str(text).ok()
    }
}

/// What the next start does about a note it finds.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Recovery {
    /// Nothing to do, the note is only stale.
    Nothing,
    /// The new folder is in place and the old one waits: check it and finish.
    Finish,
    /// The install folder is gone and the old one waits: move it back.
    Restore,
    /// Nothing moved: drop the note.
    Clean,
    /// The folders are in a state no rule covers.
    Manual,
}

/// The table, from what the folders look like.
pub fn decide(state: &State, fs: &dyn Fs) -> Recovery {
    if state.phase != Phase::Swapping {
        return Recovery::Nothing;
    }
    let install = fs.exists(&state.install);
    let old = fs.exists(&state.old_dir);
    let staged = fs.exists(&state.staged_dir);
    match (install, old, staged) {
        (true, true, false) => Recovery::Finish,
        (false, true, _) => Recovery::Restore,
        (true, false, true) => Recovery::Clean,
        (true, false, false) => Recovery::Nothing,
        _ => Recovery::Manual,
    }
}

pub fn read(fs: &dyn Fs, path: &str) -> Option<State> {
    fs.read_to_string(path).and_then(|t| State::from_json(&t))
}
