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

pub fn verify(fs: &dyn Fs, dir: &str) -> Result<(), VerifyError> {
    for relative in REQUIRED_FILES {
        match fs.file_size(&join(dir, relative)) {
            None => return Err(VerifyError::Missing(relative.to_string())),
            Some(0) => return Err(VerifyError::Empty(relative.to_string())),
            Some(_) => {}
        }
    }
    Ok(())
}
