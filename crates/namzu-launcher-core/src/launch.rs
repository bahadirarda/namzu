//! One start of the launcher, over a [`Host`] (the clock, the process list, the spawn and the log)
//! and an [`Fs`], so the whole run is tested on any platform against an in-memory tree.
//!
//! The order is: wait for the old app if asked, read `current.json` (or rebuild it from the
//! folders), let [`machine::decide`] pick the version, write the file when it changed, start the
//! version, then clean up. The new version is started detached; the launcher never waits for it.

use serde_json::{Value, json};

use namzu_updater_core::fs::Fs;
use namzu_updater_core::paths::{file_name, join, parent};

use crate::args::WAIT_MS;
use crate::cleanup::{self, Base, Listing};
use crate::current::{self, CurrentFile, app_dir, app_exe, version_of_dir};
use crate::machine::{self, Policy, Seen, Why};
use crate::manifest;

/// What the launcher asks of the machine it runs on.
pub trait Host {
    /// Milliseconds since the Unix epoch.
    fn now_ms(&self) -> u64;
    /// The versions that have a running app whose program lives in this install folder.
    fn running_versions(&self, install: &str) -> Vec<String>;
    /// Waits until a process has ended, at most `max_ms`; true when it has (or never existed).
    fn wait_exit(&mut self, pid: u32, max_ms: u64) -> bool;
    /// Waits until no app of this install is running (its helper processes outlive the main
    /// one for a moment), at most `max_ms`; true when none is. A switch to a staged version only
    /// happens with no app running, so a restart waits for the whole app, not for one process.
    fn wait_idle(&mut self, _install: &str, _max_ms: u64) -> bool {
        true
    }
    /// Who keeps the install busy: one entry per running app of this install, by process number and
    /// role (never a command line). Read when the idle wait ran out, for the note the app shows. A host that cannot tell answers nothing.
    fn holders(&self, _install: &str) -> Vec<Holder> {
        Vec::new()
    }
    /// When a holder started (milliseconds since the Unix epoch) and the program it runs: what
    /// tells it from a later process given the same number. `None` when the host cannot tell.
    fn identity(&self, _pid: u32) -> Option<(u64, String)> {
        None
    }
    /// Starts a program detached, with this working folder and these arguments.
    fn spawn(&mut self, exe: &str, cwd: &str, args: &[String]) -> Result<(), String>;
    /// Starts a program attached, waits for it to end and returns its exit code.
    fn run_attached(&mut self, exe: &str, cwd: &str, args: &[String]) -> Result<i32, String>;
    /// Appends one line to the launcher's log.
    fn log(&mut self, line: &str);
}

/// What kind of process keeps a switch from happening.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HolderRole {
    /// Started by the launcher itself and kept attached: the background schedule service.
    Service,
    /// Any other app process of the install.
    App,
}

impl HolderRole {
    pub fn word(self) -> &'static str {
        match self {
            HolderRole::Service => "service",
            HolderRole::App => "app",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Holder {
    pub pid: u32,
    pub role: HolderRole,
}

/// A holder, with what `Host::identity` read of it while it was seen.
type SeenHolder = (Holder, Option<(u64, String)>);

/// The note the app reads to say who kept the switch from happening, under the install's `logs`.
pub const BLOCKED_NAME: &str = "update-blocked.json";

fn blocked_path(install: &str) -> String {
    join(&join(install, "logs"), BLOCKED_NAME)
}

/// The note the app writes while it hands over to a new version: the background service of this
/// install waits (starts nothing) until it ends or runs out, so it cannot slip in between the
/// app's own clean-up and the launcher's idle check.
pub const HANDOVER_NAME: &str = "update-handover.json";
/// A note that ends further than this from now is not believed.
const HANDOVER_MAX_MS: u64 = 10 * 60 * 1000;

fn handover_path(install: &str) -> String {
    join(&join(install, "logs"), HANDOVER_NAME)
}

struct Handover {
    until: u64,
    service: bool,
    home: Option<String>,
}

fn read_handover(fs: &dyn Fs, install: &str) -> Option<Handover> {
    let text = fs.read_to_string(&handover_path(install))?;
    let value: Value = serde_json::from_str(&text).ok()?;
    Some(Handover {
        until: value.get("until")?.as_u64()?,
        service: value.get("service").and_then(Value::as_bool) == Some(true),
        home: value
            .get("home")
            .and_then(Value::as_str)
            .filter(|h| !h.is_empty())
            .map(str::to_string),
    })
}

fn handover_fresh(note: &Handover, now: u64) -> bool {
    now < note.until && note.until - now <= HANDOVER_MAX_MS
}

/// After the app started again (switched or not): the note ends, and a background service that
/// was on when the hand-over began is started again beside it.
fn finish_handover(fs: &mut dyn Fs, host: &mut dyn Host, install: &str) {
    let Some(note) = read_handover(fs, install) else {
        return;
    };
    let _ = fs.remove_file(&handover_path(install));
    // A note that ran out (the app was ended mid-update) is only removed: the Windows task has
    // started the service since, and a second one beside it would run every job twice.
    if !note.service || !handover_fresh(&note, host.now_ms()) {
        return;
    }
    let Some(home) = note.home else { return };
    let launcher = join(install, "Namzu.exe");
    let args = vec!["--schedule-daemon".to_string(), "--home".to_string(), home];
    match host.spawn(&launcher, install, &args) {
        Ok(()) => event(host, "service-restarted", json!({})),
        Err(reason) => event(host, "service-restart-failed", json!({ "reason": reason })),
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Outcome {
    /// The process exit code: 0 started, 1 nothing could be started.
    pub code: i32,
    /// The version that was started.
    pub started: Option<String>,
}

fn event(host: &mut dyn Host, name: &str, fields: Value) {
    let mut line = json!({ "t": host.now_ms(), "event": name });
    if let (Some(obj), Some(extra)) = (line.as_object_mut(), fields.as_object()) {
        for (k, v) in extra {
            obj.insert(k.clone(), v.clone());
        }
    }
    host.log(&line.to_string());
}

/// Versions whose folder is on disk with a program in it.
pub fn present_versions(fs: &dyn Fs, install: &str) -> Vec<String> {
    fs.list_dir(install)
        .iter()
        .filter_map(|name| version_of_dir(name))
        .filter(|v| fs.file_size(&app_exe(install, v)).is_some_and(|n| n > 0))
        .map(str::to_string)
        .collect()
}

/// Versions whose `.ready` marker holds the digest of their manifest.
pub fn ready_versions(fs: &dyn Fs, install: &str, present: &[String]) -> Vec<String> {
    present
        .iter()
        .filter(|v| {
            let dir = app_dir(install, v);
            match (
                fs.read_to_string(&join(&dir, manifest::READY_NAME)),
                fs.read_to_string(&join(&dir, manifest::FILE_NAME)),
            ) {
                (Some(ready), Some(text)) => manifest::ready_matches(&ready, &text),
                _ => false,
            }
        })
        .cloned()
        .collect()
}

fn write_file(fs: &mut dyn Fs, host: &mut dyn Host, install: &str, file: &CurrentFile) -> bool {
    let mut file = file.clone();
    file.launcher_version = Some(env!("CARGO_PKG_VERSION").to_string());
    match current::write(fs, install, &file) {
        Ok(()) => true,
        Err(e) => {
            event(
                host,
                "write-failed",
                json!({ "code": format!("{:?}", e.kind) }),
            );
            false
        }
    }
}

/// Starts the app.
pub fn run(
    fs: &mut dyn Fs,
    host: &mut dyn Host,
    install: &str,
    wait_pid: Option<u32>,
    pass: &[String],
    policy: &Policy,
) -> Outcome {
    let mut blocked: Option<Vec<SeenHolder>> = None;
    if let Some(pid) = wait_pid {
        let gone = host.wait_exit(pid, WAIT_MS);
        event(host, "waited", json!({ "pid": pid, "gone": gone }));
        let idle = host.wait_idle(install, WAIT_MS);
        event(host, "idle", json!({ "idle": idle }));
        if !idle {
            // Read now, while they are seen: by the time the note is written a number may have
            // passed to another process.
            blocked = Some(
                host.holders(install)
                    .into_iter()
                    .map(|h| (h, host.identity(h.pid)))
                    .collect(),
            );
        } else {
            // Nothing keeps the switch from happening: an earlier note is out of date.
            let _ = fs.remove_file(&blocked_path(install));
        }
    }

    let present = present_versions(fs, install);
    let ready = ready_versions(fs, install, &present);
    let seen = Seen {
        now: host.now_ms(),
        running: host.running_versions(install),
        present,
        ready,
    };

    let read = current::read(fs, install);
    let (file, rebuilt) = match read {
        Some(Ok(file)) => (file, false),
        other => {
            if let Some(Err(e)) = &other {
                event(host, "current-damaged", json!({ "reason": e.to_string() }));
            }
            match machine::recover(&seen.present) {
                Some(file) => (file, true),
                None => {
                    event(host, "no-app", json!({}));
                    return Outcome {
                        code: 1,
                        started: None,
                    };
                }
            }
        }
    };

    let decision = match machine::decide(&file, &seen, policy) {
        Ok(d) => d,
        Err(e) => {
            event(host, "no-app", json!({ "reason": e.to_string() }));
            return Outcome {
                code: 1,
                started: None,
            };
        }
    };
    event(
        host,
        "decided",
        json!({
            "start": decision.start,
            "why": decision.why.word(),
            "rebuilt": rebuilt,
        }),
    );
    let mut decision = decision;
    if let Some(holders) = &blocked {
        // The wait ran out and the staged version was not switched to: leave the app a note.
        // Nothing is ended here; the app, which owns its own processes, decides what to do.
        let staged = seen.ready.iter().find(|v| **v != file.current).cloned();
        if staged.is_some() && decision.why != Why::Promoted {
            write_blocked(fs, install, host.now_ms(), staged.as_deref(), holders);
        }
    }
    if rebuilt || decision.file != file {
        write_file(fs, host, install, &decision.file);
    }

    let mut args = pass.to_vec();
    let mut result = spawn(host, install, &decision.start, &args);

    // A staged version that cannot be started at all is given up on at once, and the version
    // before it is started in its place.
    if result.is_err() && decision.why == Why::Promoted {
        let previous_present = decision
            .file
            .previous
            .as_ref()
            .is_some_and(|p| seen.present.contains(p));
        let back = machine::roll_back(
            &decision.file,
            "spawn-failed",
            host.now_ms(),
            previous_present,
            policy,
        );
        event(
            host,
            "spawn-rolled-back",
            json!({ "version": decision.start, "start": back.start }),
        );
        write_file(fs, host, install, &back.file);
        decision = back;
        args = pass.to_vec();
        result = spawn(host, install, &decision.start, &args);
    }

    let code = match result {
        Ok(()) => 0,
        Err(reason) => {
            event(
                host,
                "spawn-failed",
                json!({ "version": decision.start, "reason": reason }),
            );
            1
        }
    };

    if code == 0 && decision.why == Why::Promoted {
        let _ = fs.remove_file(&blocked_path(install));
    }
    if code == 0 {
        finish_handover(fs, host, install);
    }
    if code == 0 {
        tidy(fs, host, install, &decision.file, !seen.running.is_empty());
    }
    Outcome {
        code,
        started: (code == 0).then_some(decision.start),
    }
}

fn write_blocked(
    fs: &mut dyn Fs,
    install: &str,
    at: u64,
    staged: Option<&str>,
    holders: &[SeenHolder],
) {
    let list: Vec<Value> = holders
        .iter()
        .map(|(h, identity)| match identity {
            Some((started, image)) => json!({
                "pid": h.pid,
                "role": h.role.word(),
                "started": started,
                "image": image,
            }),
            None => json!({ "pid": h.pid, "role": h.role.word() }),
        })
        .collect();
    let note = json!({ "version": staged, "at": at, "holders": list });
    let _ = fs.create_dir_all(&join(install, "logs"));
    let _ = fs.write(&blocked_path(install), &format!("{note}\n"));
}

fn spawn(host: &mut dyn Host, install: &str, version: &str, args: &[String]) -> Result<(), String> {
    // The working folder is the install folder, never the caller's: a shortcut can start the
    // launcher in a folder something else needs to rename or delete.
    host.spawn(&app_exe(install, version), install, args)
}

/// Removes what [`cleanup::select`] names, by exact name, and skips what cannot be removed.
fn tidy(
    fs: &mut dyn Fs,
    host: &mut dyn Host,
    install: &str,
    file: &CurrentFile,
    app_running: bool,
) {
    let name = file_name(install);
    let beside_dir = parent(install);
    let staging = join(install, "staging");
    let failed_dir = join(install, "failed");
    let note = namzu_updater_core::paths::state_file(install);
    let note_settled = match namzu_updater_core::state::read(fs, &note) {
        Some(s) => s.phase != namzu_updater_core::state::Phase::Swapping,
        None => true,
    };
    let list = Listing {
        install: fs.list_dir(install),
        staging: fs.list_dir(&staging),
        failed_dir: fs.list_dir(&failed_dir),
        beside: fs.list_dir(&beside_dir),
        install_name: name,
        app_running,
        swap_note_settled: note_settled,
    };
    let (mut removed, mut skipped) = (0u32, 0u32);
    for doomed in cleanup::select(file, &list) {
        let dir = match doomed.base {
            Base::Install => install.to_string(),
            Base::Staging => staging.clone(),
            Base::FailedDir => failed_dir.clone(),
            Base::Beside => beside_dir.clone(),
        };
        let path = join(&dir, &doomed.name);
        let done = if doomed.file {
            fs.remove_file(&path)
        } else {
            fs.remove_tree(&path)
        };
        match done {
            Ok(()) => removed += 1,
            Err(_) => skipped += 1,
        }
    }
    if removed + skipped > 0 {
        event(
            host,
            "cleaned",
            json!({ "removed": removed, "skipped": skipped }),
        );
    }
}

/// The app's `--launcher-mark-good`: the trial of this version ends well. Exit 0 when the file
/// now says `ok`, 1 when it does not apply.
pub fn mark_good(fs: &mut dyn Fs, host: &mut dyn Host, install: &str, version: &str) -> i32 {
    let Some(Ok(file)) = current::read(fs, install) else {
        event(
            host,
            "mark-good-ignored",
            json!({ "version": version, "why": "no-file" }),
        );
        return 1;
    };
    match machine::mark_good(&file, version) {
        Some(next) => {
            let ok = write_file(fs, host, install, &next);
            event(host, "marked-good", json!({ "version": version }));
            if ok { 0 } else { 1 }
        }
        None if file.state == current::State::Ok && file.current == version => 0,
        None => {
            event(
                host,
                "mark-good-ignored",
                json!({ "version": version, "why": "not-in-trial" }),
            );
            1
        }
    }
}

/// The app's `--launcher-quit-clean`: the app of this version's trial ended normally before it was
/// marked good. Exit 0 when the file now says so, 1 when it does not apply.
pub fn quit_clean(fs: &mut dyn Fs, host: &mut dyn Host, install: &str, version: &str) -> i32 {
    let Some(Ok(file)) = current::read(fs, install) else {
        event(
            host,
            "quit-clean-ignored",
            json!({ "version": version, "why": "no-file" }),
        );
        return 1;
    };
    match machine::quit_clean(&file, version) {
        Some(next) => {
            let ok = write_file(fs, host, install, &next);
            event(host, "quit-clean", json!({ "version": version }));
            if ok { 0 } else { 1 }
        }
        None => {
            event(
                host,
                "quit-clean-ignored",
                json!({ "version": version, "why": "not-in-trial" }),
            );
            1
        }
    }
}

/// The schedule service's task through the launcher: the version `current.json` names (or, when
/// that folder is gone or the file is unreadable, the newest one on disk) is run attached with
/// `pass`, and its exit code is the result. Nothing is written: no version switch, no trial
/// bookkeeping, no cleanup. A trial version is run as it is; its trial is the window's business.
/// The code is 1 when no app can be started.
pub fn daemon(fs: &mut dyn Fs, host: &mut dyn Host, install: &str, pass: &[String]) -> i32 {
    // An update is being handed over: the service starts nothing now. It is not a failure, and the
    // launcher that finishes the hand-over starts it again when it was on.
    if read_handover(fs, install).is_some_and(|n| handover_fresh(&n, host.now_ms())) {
        event(host, "daemon-held", json!({}));
        return 0;
    }
    let present = present_versions(fs, install);
    let named = match current::read(fs, install) {
        Some(Ok(file)) => Some(file.current),
        _ => None,
    };
    let version = named
        .filter(|v| present.contains(v))
        .or_else(|| machine::recover(&present).map(|f| f.current));
    let Some(version) = version else {
        event(host, "daemon-no-app", json!({}));
        return 1;
    };
    event(host, "daemon-start", json!({ "version": version }));
    match host.run_attached(&app_exe(install, &version), install, pass) {
        Ok(code) => {
            event(
                host,
                "daemon-exit",
                json!({ "version": version, "code": code }),
            );
            code
        }
        Err(reason) => {
            event(
                host,
                "daemon-failed",
                json!({ "version": version, "reason": reason }),
            );
            1
        }
    }
}
