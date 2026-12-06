//! What may be deleted from the install folder and beside it, and nothing else.
//!
//! The answer is a list of single names, each tied to the folder it is in. It never holds a path
//! with a separator, `.` or `..`, and it is built from exact patterns, never from a glob: the
//! launcher deletes only what this module names. The current and the previous version are never
//! named. Cleanup runs at a start after the current version is `ok`, with no app of this install
//! running; the helper skips what is locked and the next start tries again.

use namzu_updater_core::gc;
use namzu_updater_core::paths::valid_version;

use crate::current::{APP_PREFIX, CurrentFile, State};

/// Where a name lives.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Base {
    /// Directly inside the install folder.
    Install,
    /// Inside `staging/` in the install folder.
    Staging,
    /// Inside `failed/` in the install folder.
    FailedDir,
    /// Beside the install folder: the leftovers of the old swap helper.
    Beside,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Doomed {
    pub base: Base,
    pub name: String,
    /// A single file, not a folder.
    pub file: bool,
}

/// What a cleanup looks at.
#[derive(Debug, Clone, Default)]
pub struct Listing {
    /// Names directly inside the install folder.
    pub install: Vec<String>,
    /// Names inside `staging/`.
    pub staging: Vec<String>,
    /// Names inside `failed/`.
    pub failed_dir: Vec<String>,
    /// Names beside the install folder (its parent's entries).
    pub beside: Vec<String>,
    /// The install folder's own name, `Namzu`.
    pub install_name: String,
    /// True while any app of this install runs. Its staging may be in use.
    pub app_running: bool,
    /// True when the old swap helper's note is not `swapping` (or is gone).
    pub swap_note_settled: bool,
}

/// A name that is safe to join to a folder: one component, not `.` or `..`.
pub fn is_single_name(name: &str) -> bool {
    !name.is_empty() && name != "." && name != ".." && !name.contains(['/', '\\', ':', '\0'])
}

fn same(a: &str, b: &str) -> bool {
    a.to_lowercase() == b.to_lowercase()
}

/// The names to delete. Nothing at all unless the current version is `ok`.
pub fn select(file: &CurrentFile, list: &Listing) -> Vec<Doomed> {
    let mut out = Vec::new();
    if file.state != State::Ok {
        return out;
    }
    let keep = |version: &str| {
        same(version, &file.current) || file.previous.as_deref().is_some_and(|p| same(version, p))
    };

    for name in &list.install {
        if !is_single_name(name) {
            continue;
        }
        if let Some(version) = name.strip_prefix(APP_PREFIX) {
            // A folder for a version newer than the current one that has not failed is a staged
            // update waiting for its restart: it is the next current, never a leftover.
            let waiting = !gc::not_newer(version, &file.current) && !file.has_failed(version);
            if valid_version(version) && !keep(version) && !waiting {
                out.push(Doomed {
                    base: Base::Install,
                    name: name.clone(),
                    file: false,
                });
            }
            continue;
        }
        // The launcher's own earlier file, renamed aside by a launcher update.
        if name.starts_with("Namzu.exe.old-") {
            out.push(Doomed {
                base: Base::Install,
                name: name.clone(),
                file: true,
            });
        }
    }

    if !list.app_running {
        for name in &list.staging {
            if is_single_name(name) {
                out.push(Doomed {
                    base: Base::Staging,
                    name: name.clone(),
                    file: false,
                });
            }
        }
    }
    for name in &list.failed_dir {
        if is_single_name(name) {
            out.push(Doomed {
                base: Base::FailedDir,
                name: name.clone(),
                file: false,
            });
        }
    }

    if !list.install_name.is_empty() && is_single_name(&list.install_name) {
        for name in gc::leftovers(&list.beside, &list.install_name, &file.current) {
            if is_single_name(&name) {
                out.push(Doomed {
                    base: Base::Beside,
                    name,
                    file: false,
                });
            }
        }
        let note = format!("{}.swap-state.json", list.install_name);
        if list.swap_note_settled && list.beside.iter().any(|n| same(n, &note)) {
            out.push(Doomed {
                base: Base::Beside,
                name: note,
                file: true,
            });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_with_a_separator_is_never_single() {
        for bad in ["", ".", "..", "a/b", "a\\b", "C:x", "a\0"] {
            assert!(!is_single_name(bad), "{bad:?}");
        }
        assert!(is_single_name("app-1.0.0"));
    }
}
