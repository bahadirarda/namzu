//! Folder names and the rules a swap refuses to break. Paths are text: `\` and
//! `/` both separate, and the names this module builds keep the caller's style.

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PathError {
    Empty,
    NotAbsolute(String),
    Same,
    Nested,
    CrossVolume,
    BadVersion(String),
}

impl std::fmt::Display for PathError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            PathError::Empty => write!(f, "a path is empty"),
            PathError::NotAbsolute(p) => write!(f, "{p} is not an absolute path"),
            PathError::Same => write!(f, "the staged copy is the install folder"),
            PathError::Nested => write!(f, "one folder is inside the other"),
            PathError::CrossVolume => write!(f, "the folders are on different drives"),
            PathError::BadVersion(v) => write!(f, "{v:?} is not a usable version"),
        }
    }
}

impl std::error::Error for PathError {}

/// `/` for separators, no trailing separator, no `\\?\` prefix.
pub fn normalize(path: &str) -> String {
    let mut p = path.replace('\\', "/");
    if let Some(rest) = p.strip_prefix("//?/") {
        // `\\?\UNC\server\share` keeps its two leading slashes.
        p = match rest.strip_prefix("UNC/") {
            Some(unc) => format!("//{unc}"),
            None => rest.to_string(),
        };
    }
    while p.len() > 1 && p.ends_with('/') && !p.ends_with(":/") {
        p.pop();
    }
    p
}

fn is_absolute(p: &str) -> bool {
    let b = p.as_bytes();
    p.starts_with('/')
        || (b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && b[2] == b'/')
}

/// The drive, or the server and share: what a rename cannot cross.
pub fn volume(normalized: &str) -> String {
    let b = normalized.as_bytes();
    if b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':' {
        return normalized[..2].to_ascii_lowercase();
    }
    if let Some(unc) = normalized.strip_prefix("//") {
        let mut parts = unc.split('/');
        let server = parts.next().unwrap_or("");
        let share = parts.next().unwrap_or("");
        return format!("//{server}/{share}").to_lowercase();
    }
    "/".to_string()
}

/// The form two names are compared in: separators and case folded. The folding is
/// Unicode, not ASCII, because a user folder can carry letters like `Ş` or `İ` and
/// the same folder reaches the helper spelled by the app and by the process list.
pub fn fold(path: &str) -> String {
    normalize(path).to_lowercase()
}

/// True when `candidate` is `dir` or lives under it (case does not matter).
pub fn is_within(dir: &str, candidate: &str) -> bool {
    let d = fold(dir);
    let c = fold(candidate);
    c == d || c.starts_with(&format!("{d}/"))
}

pub fn valid_version(version: &str) -> bool {
    !version.is_empty()
        && !version.contains("..")
        && version
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '+' | '_'))
}

/// Everything a swap needs to hold true about its two folders before it starts.
pub fn check(install: &str, staged: &str, version: &str) -> Result<(), PathError> {
    if install.is_empty() || staged.is_empty() {
        return Err(PathError::Empty);
    }
    let i = normalize(install);
    let s = normalize(staged);
    for p in [&i, &s] {
        if !is_absolute(p) {
            return Err(PathError::NotAbsolute(p.clone()));
        }
    }
    if !valid_version(version) {
        return Err(PathError::BadVersion(version.to_string()));
    }
    if fold(&i) == fold(&s) {
        return Err(PathError::Same);
    }
    if is_within(&i, &s) || is_within(&s, &i) {
        return Err(PathError::Nested);
    }
    if volume(&i) != volume(&s) {
        return Err(PathError::CrossVolume);
    }
    Ok(())
}

/// Where the replaced copy waits until the new one has proved itself.
pub fn old_dir(install: &str, version: &str) -> String {
    format!("{install}.old-{version}")
}

/// Where a copy that failed its check is put aside.
pub fn failed_dir(install: &str, version: &str) -> String {
    format!("{install}.failed-{version}")
}

/// The folder the installer's stage mode fills.
pub fn staged_dir(install: &str, version: &str) -> String {
    format!("{install}.update-{version}")
}

/// The note written before each rename, so a killed helper can be recovered.
pub fn state_file(install: &str) -> String {
    format!("{install}.swap-state.json")
}

/// A file inside a folder, with the folder's own separator.
pub fn join(dir: &str, name: &str) -> String {
    let sep = if dir.contains('\\') && !dir.contains('/') {
        '\\'
    } else {
        '/'
    };
    let trimmed = dir.trim_end_matches(['/', '\\']);
    format!("{trimmed}{sep}{name}")
}

/// The last component.
pub fn file_name(path: &str) -> String {
    let n = normalize(path);
    n.rsplit('/').next().unwrap_or("").to_string()
}

/// Everything before the last component.
pub fn parent(path: &str) -> String {
    let n = normalize(path);
    match n.rfind('/') {
        Some(0) => "/".to_string(),
        Some(i) => n[..i].to_string(),
        None => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_with_turkish_letters_matches_however_its_case_is_spelled() {
        let dir = "C:\\Users\\ŞAHİN ÇELİK\\AppData\\Local\\Programs\\Namzu";
        let image = "c:\\users\\şahi̇n çeli̇k\\appdata\\local\\programs\\namzu\\Namzu.exe";
        assert!(is_within(dir, image));
        assert!(is_within(dir, &format!("{dir}\\resources\\x.exe")));
        assert!(!is_within(
            dir,
            "C:\\Users\\ŞAHİN ÇELİK\\AppData\\Local\\Programs\\Namzu2\\a.exe"
        ));
    }
}
