//! What a copy must hold to count as whole.

use crate::fs::Fs;
use crate::paths::join;

/// Relative to the install folder, `/` separated.
pub const REQUIRED_FILES: [&str; 2] = ["Namzu.exe", "resources/app.asar"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VerifyError {
    Missing(String),
    Empty(String),
}

impl std::fmt::Display for VerifyError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            VerifyError::Missing(p) => write!(f, "{p} is missing"),
            VerifyError::Empty(p) => write!(f, "{p} is empty"),
        }
    }
}

impl std::error::Error for VerifyError {}

/// True when `dir` is a versioned layout root (it has a `current.json`) rather than a whole app folder.
pub fn is_layout(fs: &dyn Fs, dir: &str) -> bool {
    fs.exists(&join(dir, crate::layout::CURRENT_FILE))
}

/// A layout root is whole when its launcher is there and the version `current.json` names has its
/// program, its archive and the `.ready` marker the helper writes once the folder was checked.
fn verify_layout(fs: &dyn Fs, dir: &str) -> Result<(), VerifyError> {
    let missing = |p: &str| VerifyError::Missing(p.to_string());
    match fs.file_size(&join(dir, crate::layout::LAUNCHER_EXE)) {
        None => return Err(missing(crate::layout::LAUNCHER_EXE)),
        Some(0) => return Err(VerifyError::Empty(crate::layout::LAUNCHER_EXE.to_string())),
        Some(_) => {}
    }
    let current = crate::layout::read_current(fs, dir).ok_or_else(|| missing("current.json"))?;
    if !crate::paths::valid_version(&current.current) {
        return Err(missing("current.json"));
    }
    let app = crate::layout::app_dir(dir, &current.current);
    for relative in [
        crate::layout::APP_EXE,
        "resources/app.asar",
        crate::layout::READY_FILE,
    ] {
        match fs.file_size(&join(&app, relative)) {
            None => return Err(missing(&format!("app-{}/{relative}", current.current))),
            Some(0) if relative != crate::layout::READY_FILE => {
                return Err(VerifyError::Empty(format!(
                    "app-{}/{relative}",
                    current.current
                )));
            }
            Some(_) => {}
        }
    }
    Ok(())
}

pub fn verify(fs: &dyn Fs, dir: &str) -> Result<(), VerifyError> {
    if is_layout(fs, dir) {
        return verify_layout(fs, dir);
    }
    for relative in REQUIRED_FILES {
        match fs.file_size(&join(dir, relative)) {
            None => return Err(VerifyError::Missing(relative.to_string())),
            Some(0) => return Err(VerifyError::Empty(relative.to_string())),
            Some(_) => {}
        }
    }
    Ok(())
}
