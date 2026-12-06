//! Unpacks a downloaded package into `staging\<ver>.partial`, checks it against its manifest and
//! only then gives it its final name, `app-<ver>`, with a `.ready` marker.
//!
//! Nothing here runs the new version and nothing renames a folder that is in use: the partial
//! folder and the final name are both new. A helper killed anywhere leaves either a partial folder
//! (removed and redone on the next call) or a final folder without its marker (checked again and
//! marked, or removed and redone).

use crate::fs::{Fs, Sleeper};
use crate::layout::{app_dir, partial_dir, ready_path, rename_patiently, staging_root};
use crate::manifest::{ManifestError, check_dir};
use crate::paths::{self, is_within, join};

/// What the archive format reader (zip, zstd) must do: write the archive's files under `dest`.
/// The reader refuses a name `manifest::safe_relative` refuses. It gets the file system the stage
/// works on; the real reader writes to the real disk and ignores it, a test reader writes into
/// the in-memory tree.
pub trait Unpacker {
    fn unpack(
        &mut self,
        fs: &mut dyn Fs,
        archive: &str,
        dest: &str,
    ) -> Result<UnpackReport, UnpackError>;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct UnpackReport {
    pub files: u64,
    pub bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UnpackError {
    /// The archive is not a format this helper reads.
    Unsupported(String),
    /// An entry names a path outside the folder.
    UnsafeEntry(String),
    /// The archive is cut short or damaged.
    Damaged(String),
    Io(String),
}

impl std::fmt::Display for UnpackError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            UnpackError::Unsupported(w) => write!(f, "{w} is not a format the helper reads"),
            UnpackError::UnsafeEntry(p) => write!(f, "the archive names an unsafe path {p:?}"),
            UnpackError::Damaged(w) => write!(f, "the archive is damaged: {w}"),
            UnpackError::Io(w) => write!(f, "{w}"),
        }
    }
}

impl std::error::Error for UnpackError {}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StageRequest {
    /// The install root (`...\Programs\Namzu`).
    pub root: String,
    pub version: String,
    pub archive: String,
    /// The manifest digest the feed gave, when it gave one.
    pub manifest_digest: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StageOutcome {
    Staged {
        dir: String,
        digest: String,
    },
    /// A whole copy with this digest was already there.
    AlreadyStaged {
        dir: String,
        digest: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StageError {
    BadPaths(String),
    ArchiveMissing(String),
    Unpack(UnpackError),
    Manifest(ManifestError),
    /// The final rename or the marker could not be written.
    Finish(String),
}

impl StageError {
    pub fn code(&self) -> &'static str {
        match self {
            StageError::BadPaths(_) => "bad-paths",
            StageError::ArchiveMissing(_) => "archive-missing",
            StageError::Unpack(_) => "unpack-failed",
            StageError::Manifest(_) => "verify-failed",
            StageError::Finish(_) => "finish-failed",
        }
    }
}

impl std::fmt::Display for StageError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            StageError::BadPaths(w) => write!(f, "{w}"),
            StageError::ArchiveMissing(p) => write!(f, "{p} is missing"),
            StageError::Unpack(e) => write!(f, "{e}"),
            StageError::Manifest(e) => write!(f, "{e}"),
            StageError::Finish(w) => write!(f, "{w}"),
        }
    }
}

impl std::error::Error for StageError {}

fn check_request(req: &StageRequest) -> Result<(), StageError> {
    if !paths::valid_version(&req.version) {
        return Err(StageError::BadPaths(format!(
            "{:?} is not a usable version",
            req.version
        )));
    }
    let root = paths::normalize(&req.root);
    let absolute = root.starts_with('/')
        || (root.len() >= 3 && root.as_bytes()[1] == b':' && root.as_bytes()[2] == b'/');
    if !absolute {
        return Err(StageError::BadPaths(format!("{root} is not absolute")));
    }
    if is_within(&req.root, &req.archive) && !is_within(&staging_root(&req.root), &req.archive) {
        // An archive inside an app folder could be unpacked over itself.
        return Err(StageError::BadPaths(
            "the archive is inside the install folder".to_string(),
        ));
    }
    Ok(())
}

pub fn stage<F: Fs, S: Sleeper, U: Unpacker>(
    fs: &mut F,
    sleeper: &mut S,
    unpacker: &mut U,
    req: &StageRequest,
) -> Result<StageOutcome, StageError> {
    check_request(req)?;
    // The version that runs or is kept for a rollback is never replaced by a stage: a copy that
    // failed its check here would be removed and redone, and that is the app in use.
    if crate::layout::read_current(fs, &req.root).is_some_and(|c| c.keeps(&req.version)) {
        return Err(StageError::BadPaths(format!(
            "{} is the running or the previous version",
            req.version
        )));
    }
    let final_dir = app_dir(&req.root, &req.version);
    let partial = partial_dir(&req.root, &req.version);
    let expected = req.manifest_digest.as_deref();

    // A whole copy from an earlier call.
    if fs.exists(&final_dir) {
        match check_dir(fs, &final_dir, &req.version, expected) {
            Ok(manifest) => {
                let digest = manifest.digest();
                let marker = ready_path(&req.root, &req.version);
                if fs.read_to_string(&marker).as_deref() != Some(digest.as_str()) {
                    fs.write(&marker, &digest)
                        .map_err(|e| StageError::Finish(e.to_string()))?;
                }
                return Ok(StageOutcome::AlreadyStaged {
                    dir: final_dir,
                    digest,
                });
            }
            // Ours and not whole (a killed rename target, a tampered file): do it again.
            Err(_) => {
                fs.remove_tree(&final_dir)
                    .map_err(|e| StageError::Finish(format!("{final_dir}: {e}")))?;
            }
        }
    }

    if !fs.exists(&req.archive) {
        return Err(StageError::ArchiveMissing(req.archive.clone()));
    }
    if fs.exists(&partial) {
        fs.remove_tree(&partial)
            .map_err(|e| StageError::Finish(format!("{partial}: {e}")))?;
    }
    fs.create_dir_all(&partial)
        .map_err(|e| StageError::Finish(e.to_string()))?;

    if let Err(e) = unpacker.unpack(fs, &req.archive, &partial) {
        let _ = fs.remove_tree(&partial);
        return Err(StageError::Unpack(e));
    }
    let manifest = match check_dir(fs, &partial, &req.version, expected) {
        Ok(m) => m,
        Err(e) => {
            let _ = fs.remove_tree(&partial);
            return Err(StageError::Manifest(e));
        }
    };
    let digest = manifest.digest();

    rename_patiently(fs, sleeper, &partial, &final_dir)
        .map_err(|e| StageError::Finish(format!("{partial} to {final_dir}: {e}")))?;
    fs.write(&join(&final_dir, crate::layout::READY_FILE), &digest)
        .map_err(|e| StageError::Finish(e.to_string()))?;
    Ok(StageOutcome::Staged {
        dir: final_dir,
        digest,
    })
}
