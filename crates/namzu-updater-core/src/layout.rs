//! The versioned install layout and `current.json`.
//!
//! ```text
//! <root>\Namzu.exe              the stable launcher
//! <root>\namzu-updater.exe      this helper
//! <root>\current.json           which version runs, which is kept, the trial state
//! <root>\app-<ver>\             one version of the app (a `.ready` marker when it is whole)
//! <root>\staging\<ver>.partial\ where a version is unpacked, never run from
//! <root>\failed\<ver>\          a version that failed its health check
//! ```
//!
//! This module is the shared model of that layout. The launcher crate and this helper both read
//! and write `current.json` through it, so a field one adds is carried through by the other
//! (`extra` keeps what a reader does not know).

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::fs::{Fs, FsError, FsErrorKind, Sleeper};
use crate::paths::join;

pub const CURRENT_FILE: &str = "current.json";
pub const APP_PREFIX: &str = "app-";
pub const STAGING_DIR: &str = "staging";
pub const FAILED_DIR: &str = "failed";
pub const READY_FILE: &str = ".ready";
pub const MANIFEST_FILE: &str = "manifest.json";
/// The stable launcher, and the file a package ships to replace it.
pub const LAUNCHER_EXE: &str = "Namzu.exe";
pub const LAUNCHER_NEW: &str = "Namzu.exe.new";
/// The Electron executable inside an app folder.
pub const APP_EXE: &str = "Namzu-app.exe";

pub fn app_dir(root: &str, version: &str) -> String {
    join(root, &format!("{APP_PREFIX}{version}"))
}

pub fn staging_root(root: &str) -> String {
    join(root, STAGING_DIR)
}

pub fn partial_dir(root: &str, version: &str) -> String {
    join(&staging_root(root), &format!("{version}.partial"))
}

pub fn failed_root(root: &str) -> String {
    join(root, FAILED_DIR)
}

pub fn ready_path(root: &str, version: &str) -> String {
    join(&app_dir(root, version), READY_FILE)
}

pub fn current_path(root: &str) -> String {
    join(root, CURRENT_FILE)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TrialState {
    /// The running version has proved itself.
    Ok,
    /// Switched to, not yet marked good.
    Trial,
    /// The last switch was rolled back.
    Failed,
}

/// A version that was put aside and why.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FailedVersion {
    pub version: String,
    #[serde(default)]
    pub reason: String,
    /// Milliseconds since the Unix epoch; the launcher writes it, the helper keeps it.
    #[serde(default)]
    pub at: u64,
}

/// `current.json`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Current {
    pub current: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub previous: Option<String>,
    pub state: TrialState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trial_since: Option<u64>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub failed: Vec<FailedVersion>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub launcher_version: Option<String>,
    /// Fields this reader does not know, written back as they were.
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl Current {
    pub fn from_json(text: &str) -> Option<Current> {
        serde_json::from_str(text).ok()
    }

    pub fn to_json(&self) -> String {
        serde_json::to_string_pretty(self).unwrap_or_default()
    }

    /// Whether `version` is one of the two the layout keeps.
    pub fn keeps(&self, version: &str) -> bool {
        self.current == version || self.previous.as_deref() == Some(version)
    }

    pub fn has_failed(&self, version: &str) -> bool {
        self.failed.iter().any(|f| f.version == version)
    }
}

pub fn read_current(fs: &dyn Fs, root: &str) -> Option<Current> {
    fs.read_to_string(&current_path(root))
        .and_then(|t| Current::from_json(&t))
}

/// Replaces `current.json` through a temporary file in the same folder, so a reader sees the old
/// file or the new one, never half of one.
pub fn write_current(fs: &mut dyn Fs, root: &str, current: &Current) -> Result<(), FsError> {
    let target = current_path(root);
    let temp = format!("{target}.tmp");
    fs.write(&temp, &current.to_json())?;
    fs.rename(&temp, &target)
}

/// A rename that tries again while something (a scanner, an indexer) still holds a name.
pub fn rename_patiently(
    fs: &mut dyn Fs,
    sleeper: &mut dyn Sleeper,
    from: &str,
    to: &str,
) -> Result<(), FsError> {
    rename_patiently_for(fs, sleeper, from, to, 8)
}

/// [`rename_patiently`] with its own number of tries, a quarter of a second apart.
pub fn rename_patiently_for(
    fs: &mut dyn Fs,
    sleeper: &mut dyn Sleeper,
    from: &str,
    to: &str,
    tries: u32,
) -> Result<(), FsError> {
    const WAIT_MS: u64 = 250;
    let mut last = None;
    for attempt in 0..tries {
        match fs.rename(from, to) {
            Ok(()) => return Ok(()),
            Err(e) if e.kind == FsErrorKind::Busy && attempt + 1 < tries => {
                sleeper.sleep_ms(WAIT_MS);
                last = Some(e);
            }
            Err(e) => return Err(e),
        }
    }
    Err(last.unwrap_or_else(|| FsError::new(FsErrorKind::Other, "rename failed")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fs::MemFs;

    #[test]
    fn unknown_fields_survive_a_round_trip() {
        let text = r#"{"current":"1.2.0","previous":"1.1.0","state":"trial","trialSince":5,
            "futureField":{"a":1}}"#;
        let c = Current::from_json(text).unwrap();
        assert_eq!(c.state, TrialState::Trial);
        let back: Value = serde_json::from_str(&c.to_json()).unwrap();
        assert_eq!(back["futureField"]["a"], 1);
        assert_eq!(back["trialSince"], 5);
    }

    #[test]
    fn the_pointer_is_replaced_whole() {
        let mut fs = MemFs::new().text("/r/current.json", "old");
        let c = Current::from_json(r#"{"current":"2.0.0","state":"ok"}"#).unwrap();
        write_current(&mut fs, "/r", &c).unwrap();
        assert_eq!(read_current(&fs, "/r").unwrap().current, "2.0.0");
        assert!(!fs.exists("/r/current.json.tmp"));
    }
}
