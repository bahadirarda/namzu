//! `current.json`: the one small file that says which app folder runs.
//!
//! The launcher is its only writer (the app asks it through `--launcher-mark-good`), and writes it
//! as a temporary file renamed over the old one, so a reader sees the old file or the new one,
//! never half of either. A reader ignores a field it does not know and a writer keeps it, so an
//! older launcher can run beside a newer app.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use namzu_updater_core::fs::Fs;
use namzu_updater_core::paths::{join, valid_version};

/// The file's name inside the install folder.
pub const FILE_NAME: &str = "current.json";

/// The prefix of a version's folder: `app-0.8.47`.
pub const APP_PREFIX: &str = "app-";

/// The program inside a version's folder.
pub const APP_EXE: &str = "Namzu-app.exe";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    /// The current version has been marked good.
    Ok,
    /// The current version was switched to and has not been marked good yet.
    Trial,
    /// A start failed and there was no earlier version to go back to.
    Failed,
}

/// A version that was given up on, and why.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Failure {
    pub version: String,
    /// A short fixed word: `exited-early`, `missing`, `self-check`.
    pub reason: String,
    /// Milliseconds since the Unix epoch. Absent when the helper wrote the entry.
    #[serde(default)]
    pub at: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CurrentFile {
    pub current: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub previous: Option<String>,
    pub state: State,
    /// When the trial began, in milliseconds since the Unix epoch.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trial_since: Option<u64>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub failed: Vec<Failure>,
    /// Starts of a new version in a row that were given up on.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub failures: u32,
    /// After a crash loop: only a version newer than this one is tried.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub paused: Option<String>,
    /// The launcher that last wrote the file.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub launcher_version: Option<String>,
    /// The app of a version in trial ended normally before it was marked good (the person closed
    /// the window, or the exit code was 0). That is not a failed start: the next start runs the
    /// same version again, as a new trial.
    #[serde(default, skip_serializing_if = "is_false")]
    pub quit_clean: bool,
    /// Fields of a newer writer, kept as they were.
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

fn is_zero(n: &u32) -> bool {
    *n == 0
}

fn is_false(b: &bool) -> bool {
    !*b
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ParseError {
    Json(String),
    BadVersion(String),
    /// `current` and `previous` are the same version.
    SameVersion,
}

impl std::fmt::Display for ParseError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ParseError::Json(e) => write!(f, "{FILE_NAME} is not readable: {e}"),
            ParseError::BadVersion(v) => write!(f, "{v:?} is not a usable version"),
            ParseError::SameVersion => write!(f, "current and previous are the same version"),
        }
    }
}

impl std::error::Error for ParseError {}

impl CurrentFile {
    pub fn new(current: &str) -> CurrentFile {
        CurrentFile {
            current: current.to_string(),
            previous: None,
            state: State::Ok,
            trial_since: None,
            failed: Vec::new(),
            failures: 0,
            paused: None,
            launcher_version: None,
            quit_clean: false,
            extra: Map::new(),
        }
    }

    /// Reads the file. A version that could name a folder outside the install folder is refused,
    /// so a damaged or planted file cannot point the launcher elsewhere.
    pub fn parse(text: &str) -> Result<CurrentFile, ParseError> {
        let file: CurrentFile =
            serde_json::from_str(text).map_err(|e| ParseError::Json(e.to_string()))?;
        let versions = std::iter::once(&file.current)
            .chain(file.previous.as_ref())
            .chain(file.paused.as_ref())
            .chain(file.failed.iter().map(|f| &f.version));
        for v in versions {
            if !valid_version(v) {
                return Err(ParseError::BadVersion(v.clone()));
            }
        }
        if file.previous.as_deref() == Some(file.current.as_str()) {
            return Err(ParseError::SameVersion);
        }
        Ok(file)
    }

    pub fn to_json(&self) -> String {
        let mut text = serde_json::to_string_pretty(self).unwrap_or_default();
        text.push('\n');
        text
    }

    pub fn has_failed(&self, version: &str) -> bool {
        self.failed.iter().any(|f| f.version == version)
    }
}

/// `<install>/app-<version>`.
pub fn app_dir(install: &str, version: &str) -> String {
    join(install, &format!("{APP_PREFIX}{version}"))
}

/// `<install>/app-<version>/Namzu-app.exe`.
pub fn app_exe(install: &str, version: &str) -> String {
    join(&app_dir(install, version), APP_EXE)
}

pub fn file_path(install: &str) -> String {
    join(install, FILE_NAME)
}

/// The version a folder name stands for, when it is `app-<valid version>`.
pub fn version_of_dir(name: &str) -> Option<&str> {
    name.strip_prefix(APP_PREFIX).filter(|v| valid_version(v))
}

/// Reads the file from the install folder. `None` when it is missing; `Some(Err)` when damaged.
pub fn read(fs: &dyn Fs, install: &str) -> Option<Result<CurrentFile, ParseError>> {
    fs.read_to_string(&file_path(install))
        .map(|t| CurrentFile::parse(&t))
}

/// Writes the file as a temporary file renamed over the old one.
pub fn write(
    fs: &mut dyn Fs,
    install: &str,
    file: &CurrentFile,
) -> Result<(), namzu_updater_core::fs::FsError> {
    let path = file_path(install);
    let temp = format!("{path}.tmp");
    fs.write(&temp, &file.to_json())?;
    fs.replace_file(&temp, &path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_newer_writers_fields_survive_a_rewrite() {
        let text = r#"{"current":"1.0.0","state":"ok","futureThing":{"a":[1,2]}}"#;
        let file = CurrentFile::parse(text).unwrap();
        let again = CurrentFile::parse(&file.to_json()).unwrap();
        assert_eq!(again.extra["futureThing"]["a"][1], 2);
    }

    #[test]
    fn a_version_that_climbs_out_of_the_folder_is_refused() {
        for bad in ["..", "../x", "a/b", "a\\b", "", "1 2"] {
            let text = format!(
                r#"{{"current":"{}","state":"ok"}}"#,
                bad.replace('\\', "\\\\")
            );
            assert!(CurrentFile::parse(&text).is_err(), "{bad:?}");
        }
    }
}
