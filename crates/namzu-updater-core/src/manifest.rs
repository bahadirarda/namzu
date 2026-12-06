//! The per-file manifest a package ships (`manifest.json` at the top of the app tree) and the
//! check of an unpacked tree against it.
//!
//! The manifest lists every file with its size and SHA-256. Its **digest** is the SHA-256 of the
//! sorted lines `path NUL size NUL sha256 LF`; the feed carries the same digest, so a tree is
//! trusted only when its own manifest matches the feed and every file matches its manifest.
//! `conformance/namzu-updater/manifest.json` holds the cases.

use serde::{Deserialize, Serialize};

use crate::fs::{Fs, sha256_hex};
use crate::layout::{MANIFEST_FILE, READY_FILE};
use crate::paths::join;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ManifestFile {
    /// Relative to the app folder, `/` separated.
    pub path: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Manifest {
    pub version: String,
    pub files: Vec<ManifestFile>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ManifestError {
    Unreadable(String),
    BadPath(String),
    Duplicate(String),
    BadHash(String),
    WrongVersion { expected: String, found: String },
    DigestDiffers { expected: String, found: String },
    Missing(String),
    SizeDiffers(String),
    HashDiffers(String),
    Unlisted(String),
}

impl ManifestError {
    /// A fixed word per kind, for the vectors and the logs.
    pub fn code(&self) -> &'static str {
        match self {
            ManifestError::Unreadable(_) => "unreadable",
            ManifestError::BadPath(_) => "bad-path",
            ManifestError::Duplicate(_) => "duplicate",
            ManifestError::BadHash(_) => "bad-hash",
            ManifestError::WrongVersion { .. } => "wrong-version",
            ManifestError::DigestDiffers { .. } => "digest-differs",
            ManifestError::Missing(_) => "missing",
            ManifestError::SizeDiffers(_) => "size-differs",
            ManifestError::HashDiffers(_) => "hash-differs",
            ManifestError::Unlisted(_) => "unlisted",
        }
    }
}

impl std::fmt::Display for ManifestError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ManifestError::Unreadable(why) => write!(f, "the manifest cannot be read: {why}"),
            ManifestError::BadPath(p) => write!(f, "the manifest names an unsafe path {p:?}"),
            ManifestError::Duplicate(p) => write!(f, "the manifest lists {p} twice"),
            ManifestError::BadHash(p) => write!(f, "the manifest has no usable hash for {p}"),
            ManifestError::WrongVersion { expected, found } => {
                write!(f, "the manifest is for {found}, not {expected}")
            }
            ManifestError::DigestDiffers { expected, found } => {
                write!(
                    f,
                    "the manifest digest is {found}, the feed says {expected}"
                )
            }
            ManifestError::Missing(p) => write!(f, "{p} is missing"),
            ManifestError::SizeDiffers(p) => write!(f, "{p} has the wrong size"),
            ManifestError::HashDiffers(p) => write!(f, "{p} does not match its hash"),
            ManifestError::Unlisted(p) => write!(f, "{p} is not in the manifest"),
        }
    }
}

impl std::error::Error for ManifestError {}

/// A path an archive or a manifest may name: relative, no `..`, no drive, no empty or `.`
/// segment, no NUL. Returned with `/` separators.
pub fn safe_relative(path: &str) -> Option<String> {
    if path.is_empty() || path.contains('\0') {
        return None;
    }
    let unified = path.replace('\\', "/");
    if unified.starts_with('/') || unified.as_bytes().get(1) == Some(&b':') {
        return None;
    }
    let mut kept = Vec::new();
    for segment in unified.split('/') {
        match segment {
            "" | "." | ".." => return None,
            s if s.contains(':') => return None,
            s => kept.push(s),
        }
    }
    Some(kept.join("/"))
}

fn is_hex64(text: &str) -> bool {
    text.len() == 64
        && text
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

impl Manifest {
    pub fn parse(text: &str) -> Result<Manifest, ManifestError> {
        let manifest: Manifest =
            serde_json::from_str(text).map_err(|e| ManifestError::Unreadable(e.to_string()))?;
        let mut seen = std::collections::BTreeSet::new();
        for file in &manifest.files {
            if safe_relative(&file.path).as_deref() != Some(file.path.as_str()) {
                return Err(ManifestError::BadPath(file.path.clone()));
            }
            if !is_hex64(&file.sha256) {
                return Err(ManifestError::BadHash(file.path.clone()));
            }
            if !seen.insert(file.path.to_lowercase()) {
                return Err(ManifestError::Duplicate(file.path.clone()));
            }
        }
        Ok(manifest)
    }

    pub fn digest(&self) -> String {
        let mut files: Vec<&ManifestFile> = self.files.iter().collect();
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
}

/// Every file under `dir`, relative and `/` separated.
pub fn list_files(fs: &dyn Fs, dir: &str) -> Vec<String> {
    fn walk(fs: &dyn Fs, base: &str, relative: &str, out: &mut Vec<String>) {
        let here = if relative.is_empty() {
            base.to_string()
        } else {
            join(base, relative)
        };
        let mut names = fs.list_dir(&here);
        names.sort();
        for name in names {
            let rel = if relative.is_empty() {
                name.clone()
            } else {
                format!("{relative}/{name}")
            };
            if fs.is_dir(&join(base, &rel)) {
                walk(fs, base, &rel, out);
            } else {
                out.push(rel);
            }
        }
    }
    let mut out = Vec::new();
    walk(fs, dir, "", &mut out);
    out
}

/// Whether the tree under `dir` is exactly what `manifest` lists (the manifest file itself and
/// the `.ready` marker are the only files it may hold besides).
pub fn verify_tree(fs: &dyn Fs, manifest: &Manifest, dir: &str) -> Result<(), ManifestError> {
    for file in &manifest.files {
        let path = join(dir, &file.path);
        match fs.file_size(&path) {
            None => return Err(ManifestError::Missing(file.path.clone())),
            Some(size) if size != file.size => {
                return Err(ManifestError::SizeDiffers(file.path.clone()));
            }
            Some(_) => {}
        }
        match fs.sha256_file(&path) {
            Ok(hash) if hash == file.sha256 => {}
            _ => return Err(ManifestError::HashDiffers(file.path.clone())),
        }
    }
    let listed: std::collections::BTreeSet<String> = manifest
        .files
        .iter()
        .map(|f| f.path.to_lowercase())
        .collect();
    for found in list_files(fs, dir) {
        let lower = found.to_lowercase();
        if lower == MANIFEST_FILE || lower == READY_FILE || listed.contains(&lower) {
            continue;
        }
        return Err(ManifestError::Unlisted(found));
    }
    Ok(())
}

/// Reads `<dir>/manifest.json`, checks it names `version` and, when the feed gave one, the digest,
/// then checks the tree. Returns the manifest.
pub fn check_dir(
    fs: &dyn Fs,
    dir: &str,
    version: &str,
    expected_digest: Option<&str>,
) -> Result<Manifest, ManifestError> {
    let text = fs
        .read_to_string(&join(dir, MANIFEST_FILE))
        .ok_or_else(|| ManifestError::Unreadable(format!("{MANIFEST_FILE} is missing")))?;
    let manifest = Manifest::parse(&text)?;
    if manifest.version != version {
        return Err(ManifestError::WrongVersion {
            expected: version.to_string(),
            found: manifest.version,
        });
    }
    if let Some(expected) = expected_digest {
        let found = manifest.digest();
        if !found.eq_ignore_ascii_case(expected) {
            return Err(ManifestError::DigestDiffers {
                expected: expected.to_string(),
                found,
            });
        }
    }
    verify_tree(fs, &manifest, dir)?;
    Ok(manifest)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unsafe_names_are_refused() {
        for bad in [
            "", "../x", "a/../x", "/abs", "C:/x", "C:\\x", "a//b", "a/./b", "a\0b", "a:b",
        ] {
            assert!(safe_relative(bad).is_none(), "{bad:?}");
        }
        assert_eq!(safe_relative("a\\b/c").as_deref(), Some("a/b/c"));
        assert_eq!(
            safe_relative("resources/app.asar").as_deref(),
            Some("resources/app.asar")
        );
    }
}
