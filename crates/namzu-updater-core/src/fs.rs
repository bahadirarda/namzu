//! The file system and the clock, as the swap sees them.

use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FsErrorKind {
    NotFound,
    /// In use, or refused for now: worth another try.
    Busy,
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FsError {
    pub kind: FsErrorKind,
    pub detail: String,
}

impl FsError {
    pub fn new(kind: FsErrorKind, detail: impl Into<String>) -> Self {
        Self {
            kind,
            detail: detail.into(),
        }
    }
}

impl std::fmt::Display for FsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.detail)
    }
}

impl std::error::Error for FsError {}

pub trait Fs {
    fn exists(&self, path: &str) -> bool;
    /// The size of a regular file, `None` when there is no such file.
    fn file_size(&self, path: &str) -> Option<u64>;
    fn rename(&mut self, from: &str, to: &str) -> Result<(), FsError>;
    /// A copy of one file; the target is replaced if it is there.
    fn copy_file(&mut self, from: &str, to: &str) -> Result<(), FsError>;
    fn read_to_string(&self, path: &str) -> Option<String>;
    fn write(&mut self, path: &str, contents: &str) -> Result<(), FsError>;
    fn remove_file(&mut self, path: &str) -> Result<(), FsError>;
    /// Puts a file where another may already be. [`RealFs`] does it in one step (a reader sees
    /// the old file or the new one); the default is a delete and a rename, for a fake.
    fn replace_file(&mut self, from: &str, to: &str) -> Result<(), FsError> {
        if self.exists(to) {
            self.remove_file(to)?;
        }
        self.rename(from, to)
    }
    /// The names (not paths) directly inside a folder.
    fn list_dir(&self, path: &str) -> Vec<String>;
    /// A folder and everything in it.
    fn remove_tree(&mut self, path: &str) -> Result<(), FsError>;
    /// Whether the path is a folder.
    fn is_dir(&self, path: &str) -> bool;
    /// A folder and its parents; nothing happens when it is there.
    fn create_dir_all(&mut self, path: &str) -> Result<(), FsError>;
    /// The SHA-256 of a file, lower-case hex.
    fn sha256_file(&self, path: &str) -> Result<String, FsError>;
}

/// Lower-case hex of a SHA-256 over bytes.
pub fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    hex(&Sha256::digest(bytes))
}

pub fn hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

pub trait Sleeper {
    fn sleep_ms(&mut self, ms: u64);
}

fn classify(error: &std::io::Error) -> FsErrorKind {
    match error.kind() {
        std::io::ErrorKind::NotFound => FsErrorKind::NotFound,
        std::io::ErrorKind::PermissionDenied => FsErrorKind::Busy,
        _ => match error.raw_os_error() {
            // ERROR_SHARING_VIOLATION, ERROR_LOCK_VIOLATION, ERROR_ACCESS_DENIED.
            Some(32) | Some(33) | Some(5) => FsErrorKind::Busy,
            _ => FsErrorKind::Other,
        },
    }
}

fn io_error(error: std::io::Error) -> FsError {
    FsError::new(classify(&error), error.to_string())
}

/// The real file system.
#[derive(Debug, Default)]
pub struct RealFs;

impl Fs for RealFs {
    fn exists(&self, path: &str) -> bool {
        std::path::Path::new(path).exists()
    }
    fn file_size(&self, path: &str) -> Option<u64> {
        std::fs::metadata(path)
            .ok()
            .filter(|m| m.is_file())
            .map(|m| m.len())
    }
    fn rename(&mut self, from: &str, to: &str) -> Result<(), FsError> {
        std::fs::rename(from, to).map_err(io_error)
    }
    fn copy_file(&mut self, from: &str, to: &str) -> Result<(), FsError> {
        std::fs::copy(from, to).map(|_| ()).map_err(io_error)
    }
    fn read_to_string(&self, path: &str) -> Option<String> {
        std::fs::read_to_string(path).ok()
    }
    fn write(&mut self, path: &str, contents: &str) -> Result<(), FsError> {
        if let Some(parent) = std::path::Path::new(path).parent() {
            std::fs::create_dir_all(parent).map_err(io_error)?;
        }
        std::fs::write(path, contents).map_err(io_error)
    }
    fn remove_file(&mut self, path: &str) -> Result<(), FsError> {
        std::fs::remove_file(path).map_err(io_error)
    }
    fn replace_file(&mut self, from: &str, to: &str) -> Result<(), FsError> {
        // `rename` replaces a file on every platform (MoveFileEx with MOVEFILE_REPLACE_EXISTING on Windows).
        std::fs::rename(from, to).map_err(io_error)
    }
    fn list_dir(&self, path: &str) -> Vec<String> {
        match std::fs::read_dir(path) {
            Ok(entries) => entries
                .filter_map(Result::ok)
                .filter_map(|e| e.file_name().into_string().ok())
                .collect(),
            Err(_) => Vec::new(),
        }
    }
    fn remove_tree(&mut self, path: &str) -> Result<(), FsError> {
        std::fs::remove_dir_all(path).map_err(io_error)
    }
    fn is_dir(&self, path: &str) -> bool {
        std::path::Path::new(path).is_dir()
    }
    fn create_dir_all(&mut self, path: &str) -> Result<(), FsError> {
        std::fs::create_dir_all(path).map_err(io_error)
    }
    fn sha256_file(&self, path: &str) -> Result<String, FsError> {
        use sha2::{Digest, Sha256};
        use std::io::Read;
        let mut file = std::fs::File::open(path).map_err(io_error)?;
        let mut hasher = Sha256::new();
        let mut buf = vec![0u8; 256 * 1024];
        loop {
            let n = file.read(&mut buf).map_err(io_error)?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
        }
        Ok(hex(&hasher.finalize()))
    }
}

/// An in-memory tree for tests. Paths use `/`. A folder exists when it was
/// added with [`MemFs::dir`] or holds a file.
#[derive(Debug, Default, Clone)]
pub struct MemFs {
    files: BTreeMap<String, String>,
    sizes: BTreeMap<String, u64>,
    dirs: BTreeSet<String>,
    /// A rename whose source is the key fails busy this many more times.
    busy: BTreeMap<String, u32>,
    /// Every rename that succeeded, in order.
    pub rename_log: Vec<(String, String)>,
    /// Every attempt at renaming, successful or not, in order.
    pub attempts: Vec<(String, String)>,
}

pub const ALWAYS: u32 = u32::MAX;

impl MemFs {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn dir(mut self, path: &str) -> Self {
        self.dirs.insert(path.to_string());
        self
    }

    /// A file with a size and no text.
    pub fn file(mut self, path: &str, size: u64) -> Self {
        self.sizes.insert(path.to_string(), size);
        self
    }

    /// A tree like a Namzu folder: the executable and the archive.
    pub fn app(self, dir: &str) -> Self {
        self.dir(dir)
            .file(&format!("{dir}/Namzu.exe"), 150_000_000)
            .file(&format!("{dir}/resources/app.asar"), 90_000_000)
    }

    pub fn text(mut self, path: &str, contents: &str) -> Self {
        self.files.insert(path.to_string(), contents.to_string());
        self
    }

    pub fn busy(mut self, from: &str, times: u32) -> Self {
        self.busy.insert(from.to_string(), times);
        self
    }

    fn under(path: &str, root: &str) -> bool {
        path == root || path.starts_with(&format!("{root}/"))
    }

    fn is_file(&self, path: &str) -> bool {
        self.files.contains_key(path) || self.sizes.contains_key(path)
    }

    fn all_paths(&self) -> Vec<String> {
        let mut all: BTreeSet<String> = BTreeSet::new();
        all.extend(self.files.keys().cloned());
        all.extend(self.sizes.keys().cloned());
        all.extend(self.dirs.iter().cloned());
        all.into_iter().collect()
    }
}

impl Fs for MemFs {
    fn exists(&self, path: &str) -> bool {
        self.dirs.contains(path)
            || self.files.contains_key(path)
            || self.sizes.contains_key(path)
            || self
                .all_paths()
                .iter()
                .any(|p| p.starts_with(&format!("{path}/")))
    }
    fn file_size(&self, path: &str) -> Option<u64> {
        self.sizes
            .get(path)
            .copied()
            .or_else(|| self.files.get(path).map(|t| t.len() as u64))
    }
    fn rename(&mut self, from: &str, to: &str) -> Result<(), FsError> {
        self.attempts.push((from.to_string(), to.to_string()));
        if let Some(left) = self.busy.get_mut(from) {
            if *left > 0 {
                if *left != ALWAYS {
                    *left -= 1;
                }
                return Err(FsError::new(FsErrorKind::Busy, "in use"));
            }
        }
        if !self.exists(from) {
            return Err(FsError::new(FsErrorKind::NotFound, "no such folder"));
        }
        // A file replaces a file, as a rename does on Windows; a folder never replaces anything.
        let both_files = self.is_file(from) && self.is_file(to);
        if self.exists(to) && !both_files {
            return Err(FsError::new(FsErrorKind::Other, "target exists"));
        }
        if both_files {
            self.files.remove(to);
            self.sizes.remove(to);
        }
        let moved: Vec<String> = self
            .all_paths()
            .into_iter()
            .filter(|p| Self::under(p, from))
            .collect();
        for path in moved {
            let target = format!("{to}{}", &path[from.len()..]);
            if let Some(v) = self.files.remove(&path) {
                self.files.insert(target.clone(), v);
            }
            if let Some(v) = self.sizes.remove(&path) {
                self.sizes.insert(target.clone(), v);
            }
            if self.dirs.remove(&path) {
                self.dirs.insert(target);
            }
        }
        self.rename_log.push((from.to_string(), to.to_string()));
        Ok(())
    }
    fn copy_file(&mut self, from: &str, to: &str) -> Result<(), FsError> {
        let mut found = false;
        if let Some(v) = self.files.get(from).cloned() {
            self.files.insert(to.to_string(), v);
            found = true;
        }
        if let Some(v) = self.sizes.get(from).copied() {
            self.sizes.insert(to.to_string(), v);
            found = true;
        }
        if found {
            Ok(())
        } else {
            Err(FsError::new(FsErrorKind::NotFound, "no such file"))
        }
    }
    fn read_to_string(&self, path: &str) -> Option<String> {
        self.files.get(path).cloned()
    }
    fn write(&mut self, path: &str, contents: &str) -> Result<(), FsError> {
        self.files.insert(path.to_string(), contents.to_string());
        Ok(())
    }
    fn remove_file(&mut self, path: &str) -> Result<(), FsError> {
        let a = self.files.remove(path).is_some();
        let b = self.sizes.remove(path).is_some();
        if a || b {
            Ok(())
        } else {
            Err(FsError::new(FsErrorKind::NotFound, "no such file"))
        }
    }
    fn list_dir(&self, path: &str) -> Vec<String> {
        let prefix = format!("{path}/");
        let mut names: BTreeSet<String> = BTreeSet::new();
        for p in self.all_paths() {
            if let Some(rest) = p.strip_prefix(&prefix) {
                if let Some(name) = rest.split('/').next() {
                    names.insert(name.to_string());
                }
            }
        }
        names.into_iter().collect()
    }
    fn is_dir(&self, path: &str) -> bool {
        !self.is_file(path) && self.exists(path)
    }
    fn create_dir_all(&mut self, path: &str) -> Result<(), FsError> {
        self.dirs.insert(path.to_string());
        Ok(())
    }
    fn sha256_file(&self, path: &str) -> Result<String, FsError> {
        match self.files.get(path) {
            Some(text) => Ok(sha256_hex(text.as_bytes())),
            None => Err(FsError::new(FsErrorKind::NotFound, "no such file")),
        }
    }
    fn remove_tree(&mut self, path: &str) -> Result<(), FsError> {
        let gone: Vec<String> = self
            .all_paths()
            .into_iter()
            .filter(|p| Self::under(p, path))
            .collect();
        for p in gone {
            self.files.remove(&p);
            self.sizes.remove(&p);
            self.dirs.remove(&p);
        }
        Ok(())
    }
}

/// A clock that only counts what it was told to wait.
#[derive(Debug, Default)]
pub struct FakeClock {
    pub now: u64,
    pub slept: Vec<u64>,
}

impl Sleeper for FakeClock {
    fn sleep_ms(&mut self, ms: u64) {
        self.now += ms;
        self.slept.push(ms);
    }
}
