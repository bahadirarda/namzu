//! `manifest.json`, shipped inside each app folder: every file's path, size and SHA-256.
//!
//! The helper checks the unpacked tree against it before the folder gets its final name. The
//! manifest's own digest (the SHA-256 of its text) is what the feed names and what the `.ready`
//! marker holds, so a folder is trusted only when the marker, the manifest and every file agree.
//! A file that is in the tree and not in the manifest is a failure too: a planted file is
//! as much a change as an altered one.

use serde::{Deserialize, Serialize};

use crate::sha256::sha256_hex;

/// The file's name inside an app folder.
pub const FILE_NAME: &str = "manifest.json";

/// The marker that says the folder is whole and checked; it holds the manifest's digest.
pub const READY_NAME: &str = ".ready";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Entry {
    /// Relative to the app folder, `/` separated.
    pub path: String,
    pub size: u64,
    /// 64 lowercase hex digits.
    pub sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Manifest {
    pub version: String,
    pub files: Vec<Entry>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ManifestError {
    Json(String),
    /// A path that could leave the folder, or that Windows would read as something else.
    BadPath(String),
    DuplicatePath(String),
    BadDigest(String),
    BadVersion(String),
}

impl std::fmt::Display for ManifestError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ManifestError::Json(e) => write!(f, "the manifest is not readable: {e}"),
            ManifestError::BadPath(p) => {
                write!(f, "the manifest names {p:?}, which is not a safe path")
            }
            ManifestError::DuplicatePath(p) => write!(f, "the manifest names {p:?} twice"),
            ManifestError::BadDigest(p) => {
                write!(f, "the manifest's digest for {p:?} is not a SHA-256")
            }
            ManifestError::BadVersion(v) => write!(f, "{v:?} is not a usable version"),
        }
    }
}

impl std::error::Error for ManifestError {}

const DEVICE_NAMES: [&str; 6] = ["con", "prn", "aux", "nul", "conin$", "conout$"];

fn is_device(component: &str) -> bool {
    let stem = component
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_lowercase();
    if DEVICE_NAMES.contains(&stem.as_str()) {
        return true;
    }
    for prefix in ["com", "lpt"] {
        if let Some(n) = stem.strip_prefix(prefix) {
            if n.len() == 1 && n.chars().all(|c| ('1'..='9').contains(&c)) {
                return true;
            }
        }
    }
    false
}

/// True for a relative path of plain components: no `..`, no drive, no stream, no device name,
/// no component Windows would trim.
pub fn safe_path(path: &str) -> bool {
    if path.is_empty() || path.starts_with('/') || path.contains(['\\', ':', '\0']) {
        return false;
    }
    path.split('/').all(|c| {
        !c.is_empty()
            && c != "."
            && c != ".."
            && !c.ends_with('.')
            && !c.ends_with(' ')
            && !c
                .chars()
                .any(|ch| ch.is_control() || matches!(ch, '<' | '>' | '"' | '|' | '?' | '*'))
            && !is_device(c)
    })
}

impl Manifest {
    pub fn parse(text: &str) -> Result<Manifest, ManifestError> {
        let manifest: Manifest =
            serde_json::from_str(text).map_err(|e| ManifestError::Json(e.to_string()))?;
        if !namzu_updater_core::paths::valid_version(&manifest.version) {
            return Err(ManifestError::BadVersion(manifest.version));
        }
        let mut seen = std::collections::BTreeSet::new();
        for entry in &manifest.files {
            if !safe_path(&entry.path) {
                return Err(ManifestError::BadPath(entry.path.clone()));
            }
            if entry.sha256.len() != 64
                || !entry
                    .sha256
                    .chars()
                    .all(|c| c.is_ascii_digit() || ('a'..='f').contains(&c))
            {
                return Err(ManifestError::BadDigest(entry.path.clone()));
            }
            if !seen.insert(entry.path.to_lowercase()) {
                return Err(ManifestError::DuplicatePath(entry.path.clone()));
            }
        }
        Ok(manifest)
    }
}

/// The digest of a manifest's text: what the feed lists and the `.ready` marker holds.
pub fn digest(manifest_text: &str) -> String {
    sha256_hex(manifest_text.as_bytes())
}

/// The digest the feed names and the helper writes into `.ready`: SHA-256 over the lines
/// `path NUL size NUL sha256 LF`, sorted by path. It does not depend on how the JSON is spelled.
pub fn files_digest(manifest: &Manifest) -> String {
    let mut files: Vec<&Entry> = manifest.files.iter().collect();
    files.sort_by(|a, b| a.path.cmp(&b.path));
    let mut text = Vec::new();
    for f in files {
        text.extend_from_slice(f.path.as_bytes());
        text.push(0);
        text.extend_from_slice(f.size.to_string().as_bytes());
        text.push(0);
        text.extend_from_slice(f.sha256.as_bytes());
        text.push(b'\n');
    }
    sha256_hex(&text)
}

/// True when the marker holds this manifest's digest: the files digest (what the helper writes
/// once it has checked the folder) or the digest of the manifest's text.
pub fn ready_matches(ready_text: &str, manifest_text: &str) -> bool {
    let marker = ready_text.trim();
    marker == digest(manifest_text)
        || Manifest::parse(manifest_text).is_ok_and(|m| files_digest(&m) == marker)
}

/// The files of an unpacked folder, as the helper reads them.
pub trait Tree {
    /// Every file, relative, `/` separated.
    fn files(&self) -> Vec<String>;
    fn size(&self, path: &str) -> Option<u64>;
    /// The SHA-256 of a file, read in pieces; `Err` when it cannot be read.
    fn sha256(&self, path: &str) -> Result<String, String>;
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Problem {
    Missing(String),
    SizeDiffers(String),
    HashDiffers(String),
    Unreadable(String),
    /// In the folder, not in the manifest.
    Unexpected(String),
}

impl Problem {
    /// A fixed word and the path, never a message from the system.
    pub fn code(&self) -> String {
        match self {
            Problem::Missing(p) => format!("missing {p}"),
            Problem::SizeDiffers(p) => format!("size {p}"),
            Problem::HashDiffers(p) => format!("hash {p}"),
            Problem::Unreadable(p) => format!("unreadable {p}"),
            Problem::Unexpected(p) => format!("unexpected {p}"),
        }
    }
}

/// Every difference between the folder and the manifest; empty means the folder is whole.
/// A file's hash is read only when its size already agrees.
pub fn verify(manifest: &Manifest, tree: &dyn Tree) -> Vec<Problem> {
    let mut problems = Vec::new();
    let mut named = std::collections::BTreeSet::new();
    for entry in &manifest.files {
        named.insert(entry.path.to_lowercase());
        match tree.size(&entry.path) {
            None => problems.push(Problem::Missing(entry.path.clone())),
            Some(size) if size != entry.size => {
                problems.push(Problem::SizeDiffers(entry.path.clone()))
            }
            Some(_) => match tree.sha256(&entry.path) {
                Ok(h) if h == entry.sha256 => {}
                Ok(_) => problems.push(Problem::HashDiffers(entry.path.clone())),
                Err(_) => problems.push(Problem::Unreadable(entry.path.clone())),
            },
        }
    }
    for path in tree.files() {
        let lower = path.to_lowercase();
        if lower == FILE_NAME || lower == READY_NAME || named.contains(&lower) {
            continue;
        }
        problems.push(Problem::Unexpected(path));
    }
    problems
}

/// A [`Tree`] over a real folder.
pub struct DiskTree {
    root: std::path::PathBuf,
}

impl DiskTree {
    pub fn new(root: impl Into<std::path::PathBuf>) -> DiskTree {
        DiskTree { root: root.into() }
    }

    fn walk(&self, dir: &std::path::Path, prefix: &str, out: &mut Vec<String>) {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        for entry in entries.filter_map(Result::ok) {
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            let relative = if prefix.is_empty() {
                name.clone()
            } else {
                format!("{prefix}/{name}")
            };
            // A link is not followed: it would let a file outside the folder pass as inside it.
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_dir() {
                self.walk(&entry.path(), &relative, out);
            } else {
                out.push(relative);
            }
        }
    }

    fn path(&self, relative: &str) -> std::path::PathBuf {
        self.root.join(relative)
    }
}

impl Tree for DiskTree {
    fn files(&self) -> Vec<String> {
        let mut out = Vec::new();
        self.walk(&self.root, "", &mut out);
        out.sort();
        out
    }

    fn size(&self, path: &str) -> Option<u64> {
        let meta = std::fs::symlink_metadata(self.path(path)).ok()?;
        meta.is_file().then_some(meta.len())
    }

    fn sha256(&self, path: &str) -> Result<String, String> {
        use std::io::Read;
        let mut file = std::fs::File::open(self.path(path)).map_err(|e| e.kind().to_string())?;
        let mut hash = crate::sha256::Sha256::new();
        let mut buf = vec![0u8; 1 << 16];
        loop {
            let n = file.read(&mut buf).map_err(|e| e.kind().to_string())?;
            if n == 0 {
                break;
            }
            hash.update(&buf[..n]);
        }
        Ok(hash.finish_hex())
    }
}

#[cfg(test)]
mod ready_tests {
    use super::*;

    #[test]
    fn the_marker_the_helper_writes_is_accepted() {
        let text = r#"{"version":"1.0.0","files":[{"path":"b.txt","size":2,"sha256":"2222222222222222222222222222222222222222222222222222222222222222"},{"path":"a.txt","size":1,"sha256":"1111111111111111111111111111111111111111111111111111111111111111"}]}"#;
        let manifest = Manifest::parse(text).unwrap();
        let marker = files_digest(&manifest);
        assert!(ready_matches(&format!("{marker}\n"), text));
        assert!(ready_matches(&digest(text), text));
        assert!(!ready_matches(&"0".repeat(64), text));
    }
}
