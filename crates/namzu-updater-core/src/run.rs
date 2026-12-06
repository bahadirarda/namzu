//! The whole update, in order, over a [`Host`] that stands for Windows: the
//! process list, the clock, starting the app. The Windows binary implements
//! `Host`; the tests implement it with a script.

use crate::args::UpdateArgs;
use crate::fs::{Fs, Sleeper};
use crate::layout;
use crate::message::{Failure, Phase, ResultFile, result_path};
use crate::paths::join;
use crate::plan::SwapPlan;
use crate::swap::{self, SwapOutcome};
use crate::verify::{is_layout, verify};
use crate::wait::{self, POLL_MS, WaitAction};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Proc {
    pub pid: u32,
    pub name: String,
}

pub trait Host: Sleeper {
    fn now_ms(&mut self) -> u64;
    fn progress(&mut self, phase: Phase);
    fn log(&mut self, line: &str);
    /// Whether the process that started the update is still running.
    fn alive(&mut self, pid: u32) -> bool;
    /// Processes running from `dir`, not counting the helper itself.
    fn processes_in(&mut self, dir: &str) -> Vec<Proc>;
    fn terminate(&mut self, pid: u32);
    /// Starts `exe` in `dir`, detached; the pid on success.
    fn launch(&mut self, exe: &str, dir: &str, args: &[String]) -> Result<u32, String>;
    /// Whether a process this helper launched is still running.
    fn launched_alive(&mut self, pid: u32) -> bool;
    /// Writes the new version into the uninstall entry. Best effort.
    fn record_version(&mut self, install: &str, version: &str);
    /// The version the uninstall entry of `install` names, when it can be read. The swap into a
    /// versioned layout needs it to name the folder the old copy moves to.
    fn installed_version(&mut self, _install: &str) -> Option<String> {
        None
    }
}

/// After the new app starts it must stay up this long, or it is rolled back.
pub const LAUNCH_GRACE_MS: u64 = 2_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RunOutcome {
    Updated,
    NotApplied(Failure),
    RolledBack(Failure),
    Manual(Failure),
}

fn exe_of(install: &str) -> String {
    join(install, "Namzu.exe")
}

fn step_log(host: &mut dyn Host, start: u64, what: &str) {
    let t = host.now_ms().saturating_sub(start);
    host.log(&format!("step={what} t={t}ms"));
}

/// Waits for the app, then for anything still running from the install folder.
///
/// The app itself is never ended: it may be in the middle of saving what it holds, and a pid
/// can be recycled by an unrelated program once the app is gone. Only what the process list
/// shows running from the install folder is ended, after the grace period. An app that is
/// still shutting down at the total bound leaves the folder alone.
fn wait_for_exit<H: Host>(host: &mut H, args: &UpdateArgs, start: u64) -> Result<(), Failure> {
    let begun = host.now_ms();
    let mut terminated_at: Option<u64> = None;
    loop {
        let elapsed = host.now_ms().saturating_sub(begun);
        let in_dir = host.processes_in(&args.install);
        let app_alive = host.alive(args.pid);
        let mut live = in_dir.clone();
        if app_alive && !live.iter().any(|p| p.pid == args.pid) {
            live.push(Proc {
                pid: args.pid,
                name: "Namzu".to_string(),
            });
        }
        let mut action = wait::decide(elapsed, live.len(), terminated_at);
        // The app is slow to quit, not stuck: keep waiting until the total bound.
        if app_alive && elapsed < wait::TOTAL_MS && action == WaitAction::GiveUp {
            action = WaitAction::Poll;
        }
        match action {
            WaitAction::Done => {
                step_log(host, start, "wait");
                return Ok(());
            }
            WaitAction::Poll => host.sleep_ms(POLL_MS),
            WaitAction::Terminate => {
                let targets: Vec<&Proc> = in_dir.iter().filter(|p| p.pid != args.pid).collect();
                for p in &targets {
                    host.log(&format!("terminate pid={} name={}", p.pid, p.name));
                    host.terminate(p.pid);
                }
                if !targets.is_empty() {
                    terminated_at = Some(elapsed);
                }
                host.sleep_ms(POLL_MS);
            }
            WaitAction::GiveUp => {
                let name = live.first().map(|p| p.name.clone()).unwrap_or_default();
                step_log(host, start, "wait-failed");
                return Err(Failure::ProcessWontExit(name));
            }
        }
    }
}

/// Starts whatever is in the install folder; used when the update is not applied.
fn relaunch_old<H: Host>(host: &mut H, args: &UpdateArgs) {
    if let Err(e) = host.launch(&exe_of(&args.install), &args.install, &args.relaunch_args) {
        host.log(&format!("relaunch-old failed: {e}"));
    }
}

fn leave_note(fs: &mut dyn Fs, args: &UpdateArgs, failure: &Failure) {
    let mut file: ResultFile = failure.result(&args.version);
    file.via = args.via.clone();
    if let Ok(json) = serde_json::to_string(&file) {
        let _ = fs.write(&result_path(&args.user_data), &json);
    }
}

pub fn run<F: Fs, H: Host>(fs: &mut F, host: &mut H, args: &UpdateArgs) -> RunOutcome {
    let start = host.now_ms();
    host.progress(Phase::Starting);
    host.log(&format!(
        "update version={} install={} staged={} protocol={} via={}",
        args.version,
        args.install,
        args.staged,
        args.protocol.unwrap_or(1),
        args.via.as_deref().unwrap_or("unknown")
    ));

    let plan = match SwapPlan::new(&args.install, &args.staged, &args.version) {
        Ok(p) => p,
        Err(e) => {
            let failure = Failure::BadPaths(e.to_string());
            leave_note(fs, args, &failure);
            relaunch_old(host, args);
            return RunOutcome::NotApplied(failure);
        }
    };

    host.progress(Phase::Closing);
    if let Err(failure) = wait_for_exit(host, args, start) {
        leave_note(fs, args, &failure);
        relaunch_old(host, args);
        return RunOutcome::NotApplied(failure);
    }

    // The copy was checked when it was staged; nothing has run it since.
    if let Err(e) = verify(fs, &plan.staged) {
        let failure = Failure::StagedIncomplete(e.to_string());
        leave_note(fs, args, &failure);
        relaunch_old(host, args);
        return RunOutcome::NotApplied(failure);
    }

    carry_uninstaller(fs, host, &plan);
    // A staged folder that is already the new layout: the old copy it replaces is read before the
    // swap, because afterwards the entry is rewritten and the old copy sits under another name.
    let layout = is_layout(fs, &plan.staged);
    let legacy_version = if layout {
        host.installed_version(&args.install)
    } else {
        None
    };
    if layout {
        // The new version's first start must not tidy beside the install folder: the folder the
        // swap moves aside is the copy this helper still has to move into `app-<old version>`, and
        // the launcher deletes such a folder as a leftover whenever `current.json` says `ok`. A
        // trial that has not begun (no start time) makes the first start the first of the trial.
        mark_bridge_trial(
            fs,
            host,
            &plan.staged,
            legacy_version.as_deref(),
            &args.version,
        );
    }

    host.progress(Phase::Swapping);
    let began = host.now_ms();
    let swapped = swap::execute(fs, host, &plan, began, &mut |_| {});
    step_log(host, start, "swap");
    match swapped {
        SwapOutcome::Swapped => {}
        SwapOutcome::NotApplied(failure) => {
            leave_note(fs, args, &failure);
            relaunch_old(host, args);
            return RunOutcome::NotApplied(failure);
        }
        SwapOutcome::RolledBack(failure) => {
            leave_note(fs, args, &failure);
            relaunch_old(host, args);
            return RunOutcome::RolledBack(failure);
        }
        SwapOutcome::Manual(failure) => {
            leave_note(fs, args, &failure);
            return RunOutcome::Manual(failure);
        }
    }

    host.progress(Phase::Checking);
    host.record_version(&args.install, &args.version);
    step_log(host, start, "verify");

    host.progress(Phase::Launching);
    let pid = match host.launch(&exe_of(&args.install), &args.install, &args.relaunch_args) {
        Ok(pid) => pid,
        Err(e) => {
            host.log(&format!("launch failed: {e}"));
            return finish_rollback(fs, host, args, &plan, start);
        }
    };
    let mut waited = 0;
    while waited < LAUNCH_GRACE_MS {
        host.sleep_ms(POLL_MS);
        waited += POLL_MS;
        if layout {
            // The launcher starts the app and ends at once; what has to stay up is the app.
            let app_up = host
                .processes_in(&args.install)
                .into_iter()
                .any(|p| p.name.eq_ignore_ascii_case(crate::layout::APP_EXE));
            if !app_up && !host.launched_alive(pid) {
                host.log("the new app is not running after the launcher ended");
                return finish_rollback(fs, host, args, &plan, start);
            }
            continue;
        }
        if !host.launched_alive(pid) {
            // The app this helper started may have stepped aside for a copy that a person
            // opened a moment earlier (one running app per user). That copy is the new
            // version, so the update stands.
            let other = host
                .processes_in(&args.install)
                .into_iter()
                .any(|p| p.name.eq_ignore_ascii_case("Namzu.exe"));
            if other {
                host.log("the new app stepped aside for a copy that is already running");
                step_log(host, start, "launch");
                return RunOutcome::Updated;
            }
            host.log("the new app exited within the grace period");
            return finish_rollback(fs, host, args, &plan, start);
        }
    }
    if layout {
        keep_legacy_as_previous(fs, host, &plan, legacy_version.as_deref());
    }
    step_log(host, start, "launch");
    let total = host.now_ms().saturating_sub(start);
    host.log(&format!("done total={total}ms"));
    RunOutcome::Updated
}

/// The installer writes the uninstaller after it swaps, so a staged copy has none: the entry
/// in the registry points into the install folder, and without the file the new copy could not
/// be removed from Settings. The old copy's uninstaller (the file that goes by "Uninstall
/// *.exe" in the folder's top level) is copied into the staged folder before the swap.
/// Best effort: a copy that cannot be made is said in the log and does not stop the update.
fn carry_uninstaller<F: Fs, H: Host>(fs: &mut F, host: &mut H, plan: &SwapPlan) {
    for name in fs.list_dir(&plan.install) {
        let lower = name.to_ascii_lowercase();
        if !(lower.starts_with("uninstall") && lower.ends_with(".exe")) {
            continue;
        }
        let target = join(&plan.staged, &name);
        if fs.exists(&target) {
            continue;
        }
        match fs.copy_file(&join(&plan.install, &name), &target) {
            Ok(()) => host.log(&format!("carried {name} into the staged copy")),
            Err(e) => host.log(&format!("could not carry {name}: {e}")),
        }
    }
}

/// Before the swap, the staged folder's `current.json` is made the bridge's: the old copy is its
/// previous version and the new version's first start begins a trial (rolling back to the copy the
/// person had, not a state the launcher takes as good). The launcher tidies only while the state is
/// `ok`, so the folder the swap moves aside is safe until [`keep_legacy_as_previous`] has moved it.
fn mark_bridge_trial<F: Fs, H: Host>(
    fs: &mut F,
    host: &mut H,
    staged: &str,
    old_version: Option<&str>,
    new_version: &str,
) {
    let Some(old_version) =
        old_version.filter(|v| crate::paths::valid_version(v) && *v != new_version)
    else {
        return;
    };
    let Some(mut current) = layout::read_current(fs, staged) else {
        return;
    };
    current.previous = Some(old_version.to_string());
    current.state = layout::TrialState::Trial;
    current.trial_since = None;
    if let Err(e) = layout::write_current(fs, staged, &current) {
        host.log(&format!("current.json of the staged copy not updated: {e}"));
    }
}

/// The installed `current.json` stops naming a previous version that never reached the layout, so
/// nothing waits for a folder that is not coming and the leftover is tidied at a later start.
fn forget_previous<F: Fs, H: Host>(fs: &mut F, host: &mut H, install: &str) {
    if let Some(mut current) = layout::read_current(fs, install) {
        current.previous = None;
        if let Err(e) = layout::write_current(fs, install, &current) {
            host.log(&format!("current.json not updated: {e}"));
        }
    }
}

/// After a swap into a versioned layout the old copy sits beside the install folder as
/// `<install>.old-<new version>`. It moves into the new folder as `app-<old version>` with its
/// program renamed to what the launcher starts (`current.json` already names it as the previous
/// version, see [`mark_bridge_trial`]), so a start that fails goes back to the app the person had.
/// Best effort: when it cannot be done the old copy stays where it is and the update stands
/// without a previous version.
fn keep_legacy_as_previous<F: Fs, H: Host>(
    fs: &mut F,
    host: &mut H,
    plan: &SwapPlan,
    old_version: Option<&str>,
) {
    let Some(old_version) = old_version.filter(|v| crate::paths::valid_version(v)) else {
        host.log("legacy copy stays as it is: its version is not known");
        return;
    };
    if old_version == plan.version {
        return;
    }
    let target = layout::app_dir(&plan.install, old_version);
    if fs.exists(&target) || !fs.exists(&plan.old) {
        forget_previous(fs, host, &plan.install);
        return;
    }
    // The new app has just started beside it; a scanner or a process of the old app that is still
    // letting go can hold the folder for a few seconds.
    if let Err(e) = layout::rename_patiently_for(fs, host, &plan.old, &target, 60) {
        host.log(&format!("legacy copy not moved into the layout: {e}"));
        forget_previous(fs, host, &plan.install);
        return;
    }
    let old_exe = join(&target, layout::LAUNCHER_EXE);
    let new_exe = join(&target, layout::APP_EXE);
    if fs.exists(&old_exe) && !fs.exists(&new_exe) {
        if let Err(e) = fs.rename(&old_exe, &new_exe) {
            host.log(&format!("legacy program not renamed: {e}"));
            forget_previous(fs, host, &plan.install);
            return;
        }
    }
    host.log(&format!("legacy copy kept as app-{old_version}"));
}

fn finish_rollback<F: Fs, H: Host>(
    fs: &mut F,
    host: &mut H,
    args: &UpdateArgs,
    plan: &SwapPlan,
    start: u64,
) -> RunOutcome {
    let began = host.now_ms();
    match swap::roll_back_after_launch(fs, host, plan, began) {
        SwapOutcome::RolledBack(failure) => {
            leave_note(fs, args, &failure);
            relaunch_old(host, args);
            step_log(host, start, "rollback");
            RunOutcome::RolledBack(failure)
        }
        SwapOutcome::Manual(failure) => {
            leave_note(fs, args, &failure);
            RunOutcome::Manual(failure)
        }
        other => {
            let failure = Failure::ManualRequired(format!("unexpected {other:?}"));
            leave_note(fs, args, &failure);
            RunOutcome::Manual(failure)
        }
    }
}
