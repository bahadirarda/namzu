//! What the install root may lose once the running version has proved itself, chosen by exact
//! name and never by a pattern that reaches outside the root.
//!
//! Kept: `current.json`, the launcher, the helper, `logs`, and exactly the two versions
//! `current.json` names. Removed: every other `app-<ver>`, what an unfinished stage left in
//! `staging` (a stage for a version newer than the running one stays: it may be the next update),
//! everything in `failed`, a launcher the self-update replaced, and what the old swap layout left
//! beside the root. Nothing is removed while the state is not `ok`. A name that will not go
//! (something still holds it) is skipped and tried at the next start.
//! `conformance/namzu-updater/cleanup.json` holds the cases.

use crate::fs::Fs;
use crate::gc;
use crate::layout::{
    APP_PREFIX, CURRENT_FILE, Current, FAILED_DIR, LAUNCHER_EXE, STAGING_DIR, TrialState, app_dir,
    failed_root, read_current, staging_root,
};
use crate::paths::{file_name, join, normalize, parent, state_file};

/// What is on disk, by name.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Listing {
    /// The last component of the root (`Namzu`), for the names the old layout left beside it.
    pub root_name: String,
    pub root: Vec<String>,
    pub staging: Vec<String>,
    pub failed: Vec<String>,
    /// The names beside the root, in the root's parent folder.
    pub beside: Vec<String>,
}

/// Where a name to remove lives.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Place {
    Root(String),
    Staging(String),
    Failed(String),
    Beside(String),
}

impl Place {
    /// The text the vectors use: `app-1.0.0`, `staging/1.0.0.partial`, `failed/1.0.0`,
    /// `../Namzu.old-1.0.0`.
    pub fn label(&self) -> String {
        match self {
            Place::Root(n) => n.clone(),
            Place::Staging(n) => format!("{STAGING_DIR}/{n}"),
            Place::Failed(n) => format!("{FAILED_DIR}/{n}"),
            Place::Beside(n) => format!("../{n}"),
        }
    }

    pub fn path(&self, root: &str) -> String {
        match self {
            Place::Root(n) => join(root, n),
            Place::Staging(n) => join(&staging_root(root), n),
            Place::Failed(n) => join(&failed_root(root), n),
            Place::Beside(n) => join(&normalize(&parent(root)), n),
        }
    }
}

fn plain_name(name: &str) -> bool {
    !name.is_empty() && name != "." && name != ".." && !name.contains(['/', '\\', ':', '\0'])
}

/// The version a staging entry is for: the text before `.partial`, `.zip`, `.zst`, `.tar` or
/// `.selfcheck`.
fn staging_version(name: &str) -> &str {
    let mut end = name.len();
    for suffix in [
        ".partial",
        ".zip",
        ".zst",
        ".tar",
        ".selfcheck",
        ".download",
    ] {
        if let Some(i) = name.find(suffix) {
            end = end.min(i);
        }
    }
    &name[..end]
}

pub fn plan(listing: &Listing, current: &Current, legacy_blocked: bool) -> Vec<Place> {
    let mut out = Vec::new();
    if current.state != TrialState::Ok {
        return out;
    }
    let keep = [
        format!("{APP_PREFIX}{}", current.current).to_lowercase(),
        current
            .previous
            .as_ref()
            .map(|p| format!("{APP_PREFIX}{p}").to_lowercase())
            .unwrap_or_default(),
    ];
    let launcher = LAUNCHER_EXE.to_lowercase();
    for name in listing.root.iter().filter(|n| plain_name(n)) {
        let lower = name.to_lowercase();
        // A folder for a newer version that has not failed is a staged update waiting for its
        // restart, not a leftover.
        let waiting = lower
            .strip_prefix(APP_PREFIX)
            .is_some_and(|v| !gc::not_newer(v, &current.current) && !current.has_failed(v));
        let stale_app = lower.starts_with(APP_PREFIX) && !keep.contains(&lower) && !waiting;
        let old_launcher = lower.starts_with(&format!("{launcher}.old-"))
            || lower == format!("{launcher}.next")
            || lower == format!("{CURRENT_FILE}.tmp");
        if stale_app || old_launcher {
            out.push(Place::Root(name.clone()));
        }
    }
    for name in listing.staging.iter().filter(|n| plain_name(n)) {
        let version = staging_version(name);
        if version.is_empty() || gc::not_newer(version, &current.current) {
            out.push(Place::Staging(name.clone()));
        }
    }
    for name in listing.failed.iter().filter(|n| plain_name(n)) {
        out.push(Place::Failed(name.clone()));
    }
    if !legacy_blocked && !listing.root_name.is_empty() {
        let left = gc::leftovers(&listing.beside, &listing.root_name, &current.current);
        let old_prefix = format!("{}.old-", listing.root_name.to_lowercase());
        for name in left.into_iter().filter(|n| plain_name(n)) {
            // The folder the swap moved aside is the previous version until the launcher has
            // moved it into `app-<previous>`.
            if let (Some(previous), Some(v)) = (
                current.previous.as_deref(),
                name.to_lowercase().strip_prefix(&old_prefix),
            ) {
                if v == previous.to_lowercase()
                    && !listing
                        .root
                        .iter()
                        .any(|r| r.eq_ignore_ascii_case(&format!("{APP_PREFIX}{previous}")))
                {
                    continue;
                }
            }
            out.push(Place::Beside(name));
        }
        let note = format!("{}.swap-state.json", listing.root_name);
        if let Some(found) = listing
            .beside
            .iter()
            .find(|n| n.eq_ignore_ascii_case(&note))
        {
            out.push(Place::Beside(found.clone()));
        }
    }
    out
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct CleanupReport {
    pub removed: Vec<String>,
    pub skipped: Vec<String>,
    /// Why nothing was done, when nothing was.
    pub declined: Option<String>,
}

pub fn list(fs: &dyn Fs, root: &str) -> Listing {
    Listing {
        root_name: file_name(root),
        root: fs.list_dir(root),
        staging: fs.list_dir(&staging_root(root)),
        failed: fs.list_dir(&failed_root(root)),
        beside: fs.list_dir(&normalize(&parent(root))),
    }
}

pub fn run(fs: &mut dyn Fs, root: &str) -> CleanupReport {
    let mut report = CleanupReport::default();
    let Some(current) = read_current(fs, root) else {
        report.declined = Some("no current.json".to_string());
        return report;
    };
    if current.state != TrialState::Ok {
        report.declined = Some("the running version is not marked good".to_string());
        return report;
    }
    // Both folders the layout keeps must be there before anything else goes: a missing current
    // means the pointer is wrong and the leftovers may be all that is left.
    if !fs.exists(&app_dir(root, &current.current)) {
        report.declined = Some("the current version's folder is missing".to_string());
        return report;
    }
    let swapping = crate::state::read(fs, &state_file(root))
        .is_some_and(|s| s.phase == crate::state::Phase::Swapping);
    let listing = list(fs, root);
    for place in plan(&listing, &current, swapping) {
        let path = place.path(root);
        let result = if fs.is_dir(&path) {
            fs.remove_tree(&path)
        } else {
            fs.remove_file(&path)
        };
        match result {
            Ok(()) => report.removed.push(place.label()),
            Err(_) => report.skipped.push(place.label()),
        }
    }
    report
}
