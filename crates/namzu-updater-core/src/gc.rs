//! What the swap leaves beside the install folder, and what is safe to delete.

use crate::fs::Fs;
use crate::paths::{file_name, join, normalize, parent};

/// Numeric parts of a version, `1.2.3-beta` as `[1, 2, 3]`; a part with no digits is 0.
fn parts(version: &str) -> Vec<u64> {
    version
        .split(['.', '-', '+'])
        .map(|p| {
            p.chars()
                .take_while(char::is_ascii_digit)
                .collect::<String>()
                .parse()
                .unwrap_or(0)
        })
        .collect()
}

/// True when `a` is not newer than `b`.
pub fn not_newer(a: &str, b: &str) -> bool {
    let (x, y) = (parts(a), parts(b));
    let n = x.len().max(y.len());
    for i in 0..n {
        let (p, q) = (
            x.get(i).copied().unwrap_or(0),
            y.get(i).copied().unwrap_or(0),
        );
        if p != q {
            return p < q;
        }
    }
    true
}

/// The names beside the install folder that are leftovers: replaced copies,
/// failed copies, a half-unpacked stage, and staged copies of versions that are
/// not newer than the running one. Never the install folder itself or a note.
pub fn leftovers(entries: &[String], install_name: &str, current_version: &str) -> Vec<String> {
    let lower = install_name.to_ascii_lowercase();
    entries
        .iter()
        .filter(|name| {
            let n = name.to_ascii_lowercase();
            if n == lower || n.ends_with(".json") {
                return false;
            }
            if n.starts_with(&format!("{lower}.old-"))
                || n.starts_with(&format!("{lower}.failed-"))
                || n == format!("{lower}.staging")
            {
                return true;
            }
            match n.strip_prefix(&format!("{lower}.update-")) {
                Some(v) => not_newer(v, current_version),
                None => false,
            }
        })
        .cloned()
        .collect()
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct GcReport {
    pub removed: Vec<String>,
    /// Left for the next start: something still holds them.
    pub skipped: Vec<String>,
}

/// Removes the leftovers. A swap note that says `swapping` blocks it: recovery
/// goes first. A folder that will not go is skipped, never an error.
pub fn collect(fs: &mut dyn Fs, install: &str, current_version: &str) -> GcReport {
    let mut report = GcReport::default();
    let note = crate::paths::state_file(install);
    if let Some(state) = crate::state::read(fs, &note) {
        if state.phase == crate::state::Phase::Swapping {
            return report;
        }
    }
    let dir = parent(install);
    let name = file_name(install);
    let entries = fs.list_dir(&dir);
    for leftover in leftovers(&entries, &name, current_version) {
        let path = join(&normalize(&dir), &leftover);
        match fs.remove_tree(&path) {
            Ok(()) => report.removed.push(leftover),
            Err(_) => report.skipped.push(leftover),
        }
    }
    report
}
