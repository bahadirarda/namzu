//! The whole update over a scripted Host: the order of the steps, what each
//! failure leaves, and that the old app is started again when the update is not.

use std::collections::BTreeMap;

use namzu_updater_core::args::UpdateArgs;
use namzu_updater_core::fs::{ALWAYS, Fs, MemFs, Sleeper};
use namzu_updater_core::message::{Failure, Phase, ResultFile, ResultKind, result_path};
use namzu_updater_core::run::{Host, Proc, RunOutcome, run};

#[derive(Default)]
struct Script {
    now: u64,
    /// pid -> the time it ends on its own; `u64::MAX` never ends on its own.
    ends_at: BTreeMap<u32, u64>,
    /// pids that survive TerminateProcess.
    unkillable: Vec<u32>,
    helpers: Vec<Proc>,
    launches: Vec<String>,
    launch_fails: bool,
    /// How long the launched app lives; `None` forever.
    new_app_lives_ms: Option<u64>,
    launched_at: u64,
    /// A copy of the new app a person opened by hand; running from the moment the helper launches.
    second_copy: Option<Proc>,
    terminated: Vec<u32>,
    phases: Vec<Phase>,
    log: Vec<String>,
    versions: Vec<String>,
    /// What the uninstall entry says the old copy is.
    installed: Option<String>,
}

impl Sleeper for Script {
    fn sleep_ms(&mut self, ms: u64) {
        self.now += ms;
    }
}

impl Host for Script {
    fn now_ms(&mut self) -> u64 {
        self.now
    }
    fn progress(&mut self, phase: Phase) {
        self.phases.push(phase);
    }
    fn log(&mut self, line: &str) {
        self.log.push(line.to_string());
    }
    fn alive(&mut self, pid: u32) -> bool {
        self.ends_at.get(&pid).is_some_and(|t| self.now < *t)
    }
    fn processes_in(&mut self, _dir: &str) -> Vec<Proc> {
        let now = self.now;
        let ends = self.ends_at.clone();
        let mut found: Vec<Proc> = self
            .helpers
            .iter()
            .filter(|p| ends.get(&p.pid).is_some_and(|t| now < *t))
            .cloned()
            .collect();
        if self.launched_at > 0 {
            found.extend(self.second_copy.clone());
        }
        found
    }
    fn terminate(&mut self, pid: u32) {
        self.terminated.push(pid);
        if !self.unkillable.contains(&pid) {
            self.ends_at.insert(pid, 0);
        }
    }
    fn launch(&mut self, exe: &str, _dir: &str, _args: &[String]) -> Result<u32, String> {
        self.launches.push(exe.to_string());
        if self.launch_fails {
            return Err("refused".to_string());
        }
        self.launched_at = self.now;
        Ok(9000)
    }
    fn launched_alive(&mut self, _pid: u32) -> bool {
        self.new_app_lives_ms
            .is_none_or(|lives| self.now < self.launched_at + lives)
    }
    fn record_version(&mut self, _install: &str, version: &str) {
        self.versions.push(version.to_string());
    }
    fn installed_version(&mut self, _install: &str) -> Option<String> {
        self.installed.clone()
    }
}

const INSTALL: &str = "/p/Namzu";
const STAGED: &str = "/p/Namzu.update-2.0.0";

fn args() -> UpdateArgs {
    UpdateArgs {
        install: INSTALL.into(),
        staged: STAGED.into(),
        version: "2.0.0".into(),
        pid: 100,
        log: "/l/updater.log".into(),
        user_data: "/u".into(),
        protocol: Some(1),
        via: Some("staged-helper".into()),
        relaunch_args: vec![],
    }
}

fn host() -> Script {
    let mut h = Script::default();
    // The app quits one second after the helper starts.
    h.ends_at.insert(100, 1_000);
    h
}

fn tree() -> MemFs {
    MemFs::new().app(INSTALL).app(STAGED)
}

fn result_of(fs: &MemFs) -> Option<ResultFile> {
    fs.read_to_string(&result_path("/u"))
        .and_then(|t| serde_json::from_str(&t).ok())
}

#[test]
fn a_clean_update() {
    let (mut fs, mut h) = (tree(), host());
    let out = run(&mut fs, &mut h, &args());
    assert_eq!(out, RunOutcome::Updated);
    assert_eq!(
        h.phases,
        [
            Phase::Starting,
            Phase::Closing,
            Phase::Swapping,
            Phase::Checking,
            Phase::Launching
        ]
    );
    assert_eq!(h.launches, ["/p/Namzu/Namzu.exe"]);
    assert_eq!(h.versions, ["2.0.0"]);
    assert!(fs.exists("/p/Namzu.old-2.0.0/Namzu.exe"));
    assert!(result_of(&fs).is_none(), "success leaves no line to show");
    for step in [
        "step=wait",
        "step=swap",
        "step=verify",
        "step=launch",
        "done total=",
    ] {
        assert!(
            h.log.iter().any(|l| l.contains(step)),
            "{step} in {:?}",
            h.log
        );
    }
}

#[test]
fn the_old_copys_uninstaller_goes_with_the_new_copy() {
    let uninstaller = format!("{INSTALL}/Uninstall Namzu.exe");
    let (mut fs, mut h) = (tree().file(&uninstaller, 400_000), host());
    assert!(!fs.exists(&format!("{STAGED}/Uninstall Namzu.exe")));
    let out = run(&mut fs, &mut h, &args());
    assert_eq!(out, RunOutcome::Updated);
    assert!(
        fs.exists(&uninstaller),
        "the uninstaller is in the new install folder"
    );
    assert!(
        h.log
            .iter()
            .any(|l| l.contains("carried Uninstall Namzu.exe"))
    );
}

#[test]
fn an_uninstaller_the_staged_copy_already_has_is_left_alone() {
    let (mut fs, mut h) = (
        tree()
            .file(&format!("{INSTALL}/Uninstall Namzu.exe"), 400_000)
            .file(&format!("{STAGED}/Uninstall Namzu.exe"), 500_000),
        host(),
    );
    run(&mut fs, &mut h, &args());
    assert_eq!(
        fs.file_size(&format!("{INSTALL}/Uninstall Namzu.exe")),
        Some(500_000)
    );
}

#[test]
fn it_waits_for_the_app_and_helpers_to_end() {
    let (mut fs, mut h) = (tree(), host());
    h.helpers.push(Proc {
        pid: 200,
        name: "node.exe".into(),
    });
    h.ends_at.insert(200, 6_000);
    let out = run(&mut fs, &mut h, &args());
    assert_eq!(out, RunOutcome::Updated);
    assert!(h.terminated.is_empty(), "it ended inside the grace period");
    assert!(h.now >= 6_000);
}

#[test]
fn a_straggler_is_ended_after_the_grace_period() {
    let (mut fs, mut h) = (tree(), host());
    h.helpers.push(Proc {
        pid: 200,
        name: "node.exe".into(),
    });
    h.ends_at.insert(200, u64::MAX);
    let out = run(&mut fs, &mut h, &args());
    assert_eq!(out, RunOutcome::Updated);
    assert_eq!(h.terminated, [200]);
}

#[test]
fn a_process_that_will_not_end_leaves_the_folder_alone_and_the_old_app_starts() {
    let (mut fs, mut h) = (tree(), host());
    h.helpers.push(Proc {
        pid: 200,
        name: "node.exe".into(),
    });
    h.ends_at.insert(200, u64::MAX);
    h.unkillable.push(200);
    let out = run(&mut fs, &mut h, &args());
    assert_eq!(
        out,
        RunOutcome::NotApplied(Failure::ProcessWontExit("node.exe".into()))
    );
    assert!(fs.rename_log.is_empty(), "nothing was renamed");
    assert_eq!(
        h.launches,
        ["/p/Namzu/Namzu.exe"],
        "the old app starts again"
    );
    assert!(h.now <= 30_000 + 1_000, "the wait is bounded: {}", h.now);
    assert_eq!(result_of(&fs).unwrap().kind, ResultKind::NotApplied);
}

#[test]
fn an_incomplete_staged_copy_is_not_applied() {
    let mut fs = MemFs::new().app(INSTALL).dir(STAGED);
    let mut h = host();
    let out = run(&mut fs, &mut h, &args());
    assert!(matches!(
        out,
        RunOutcome::NotApplied(Failure::StagedIncomplete(_))
    ));
    assert!(fs.rename_log.is_empty());
    assert_eq!(h.launches.len(), 1);
}

#[test]
fn refused_paths_are_not_applied() {
    let (mut fs, mut h) = (tree(), host());
    let mut a = args();
    a.staged = "D:/other/Namzu.update-2.0.0".into();
    let out = run(&mut fs, &mut h, &a);
    assert!(matches!(out, RunOutcome::NotApplied(Failure::BadPaths(_))));
}

#[test]
fn a_locked_folder_rolls_back_and_the_old_app_starts() {
    let (mut fs, mut h) = (tree().busy(STAGED, ALWAYS), host());
    let out = run(&mut fs, &mut h, &args());
    assert_eq!(out, RunOutcome::RolledBack(Failure::PutInPlaceFailed));
    assert!(fs.exists("/p/Namzu/Namzu.exe"));
    assert_eq!(h.launches.len(), 1);
    let shown = result_of(&fs).unwrap();
    assert_eq!(shown.kind, ResultKind::RolledBack);
    assert!(shown.message.contains("previous version was restored"));
    assert_eq!(
        shown.via.as_deref(),
        Some("staged-helper"),
        "the line says which helper ran"
    );
}

#[test]
fn the_log_names_the_protocol_and_the_helper_that_ran() {
    let (mut fs, mut h) = (tree(), host());
    let mut a = args();
    a.via = Some("installed-helper".into());
    assert_eq!(run(&mut fs, &mut h, &a), RunOutcome::Updated);
    assert!(
        h.log
            .iter()
            .any(|l| l.contains("protocol=1") && l.contains("via=installed-helper")),
        "{:?}",
        h.log
    );
}

#[test]
fn a_new_app_that_dies_within_the_grace_period_is_rolled_back() {
    let (mut fs, mut h) = (tree(), host());
    h.new_app_lives_ms = Some(500);
    let out = run(&mut fs, &mut h, &args());
    assert_eq!(out, RunOutcome::RolledBack(Failure::NewAppDied));
    assert_eq!(h.launches.len(), 2, "the new app, then the old one");
    assert!(fs.exists("/p/Namzu.failed-2.0.0"));
    assert!(fs.exists("/p/Namzu/Namzu.exe"));
    assert_eq!(result_of(&fs).unwrap().message, Failure::NewAppDied.text());
}

#[test]
fn a_new_app_that_cannot_start_is_rolled_back() {
    let (mut fs, mut h) = (tree(), host());
    h.launch_fails = true;
    let out = run(&mut fs, &mut h, &args());
    // The launch fails for the new copy and again for the old one.
    assert_eq!(out, RunOutcome::RolledBack(Failure::NewAppDied));
}

#[test]
fn the_app_itself_is_never_ended_however_slow_it_is_to_quit() {
    let (mut fs, mut h) = (tree(), host());
    // Still saving at the end of the grace period; gone at 25 s.
    h.ends_at.insert(100, 25_000);
    h.helpers.push(Proc {
        pid: 100,
        name: "Namzu.exe".into(),
    });
    h.helpers.push(Proc {
        pid: 200,
        name: "node.exe".into(),
    });
    h.ends_at.insert(200, u64::MAX);
    let out = run(&mut fs, &mut h, &args());
    assert_eq!(out, RunOutcome::Updated);
    assert_eq!(h.terminated, [200], "only the straggler was ended");
}

#[test]
fn a_new_app_that_steps_aside_for_a_copy_already_running_keeps_the_update() {
    let (mut fs, mut h) = (tree(), host());
    h.new_app_lives_ms = Some(500);
    h.second_copy = Some(Proc {
        pid: 300,
        name: "Namzu.exe".into(),
    });
    let out = run(&mut fs, &mut h, &args());
    assert_eq!(out, RunOutcome::Updated);
    assert_eq!(h.launches.len(), 1, "no rollback, no old app started");
    assert!(!fs.exists("/p/Namzu.failed-2.0.0"));
    assert!(result_of(&fs).is_none());
}

fn layout_tree() -> MemFs {
    MemFs::new()
        .app(INSTALL)
        .dir(STAGED)
        .file(&format!("{STAGED}/Namzu.exe"), 200_000)
        .text(
            &format!("{STAGED}/current.json"),
            r#"{"current":"2.0.0","state":"ok"}"#,
        )
        .file(&format!("{STAGED}/app-2.0.0/Namzu-app.exe"), 150_000_000)
        .file(
            &format!("{STAGED}/app-2.0.0/resources/app.asar"),
            90_000_000,
        )
        .file(&format!("{STAGED}/app-2.0.0/.ready"), 64)
}

fn layout_host() -> Script {
    let mut h = host();
    // The launcher ends at once; the app it started is what stays up.
    h.new_app_lives_ms = Some(0);
    h.second_copy = Some(Proc {
        pid: 9001,
        name: "Namzu-app.exe".into(),
    });
    h.installed = Some("1.9.0".into());
    h
}

#[test]
fn a_staged_layout_is_swapped_in_and_the_old_copy_becomes_the_previous_version() {
    let (mut fs, mut h) = (layout_tree(), layout_host());
    let out = run(&mut fs, &mut h, &args());
    assert_eq!(out, RunOutcome::Updated, "{:?}", h.log);
    assert_eq!(
        h.launches,
        ["/p/Namzu/Namzu.exe"],
        "the launcher is started"
    );
    assert!(fs.exists("/p/Namzu/app-1.9.0/Namzu-app.exe"), "{:?}", h.log);
    assert!(!fs.exists("/p/Namzu/app-1.9.0/Namzu.exe"));
    assert!(!fs.exists("/p/Namzu.old-2.0.0"));
    let current = fs.read_to_string("/p/Namzu/current.json").unwrap();
    assert!(current.contains("\"previous\": \"1.9.0\""), "{current}");
    assert!(current.contains("\"current\": \"2.0.0\""), "{current}");
}

#[test]
fn the_first_start_after_the_bridge_is_a_trial_that_rolls_back_to_the_converted_copy() {
    let (mut fs, mut h) = (layout_tree(), layout_host());
    let out = run(&mut fs, &mut h, &args());
    assert_eq!(out, RunOutcome::Updated, "{:?}", h.log);
    let current = fs.read_to_string("/p/Namzu/current.json").unwrap();
    assert!(current.contains("\"state\": \"trial\""), "{current}");
    // No start time yet: the launcher's first start begins the trial.
    assert!(!current.contains("\"trialSince\""), "{current}");
    assert!(current.contains("\"previous\": \"1.9.0\""), "{current}");
}

#[test]
fn a_layout_whose_app_does_not_stay_up_is_rolled_back() {
    let (mut fs, mut h) = (layout_tree(), layout_host());
    h.second_copy = None;
    let out = run(&mut fs, &mut h, &args());
    assert!(matches!(out, RunOutcome::RolledBack(_)), "{out:?}");
    assert!(fs.exists("/p/Namzu/Namzu.exe"));
    assert!(
        fs.exists("/p/Namzu/resources/app.asar"),
        "the old copy is back"
    );
}

#[test]
fn a_layout_with_no_known_old_version_leaves_the_old_copy_beside_the_install() {
    let (mut fs, mut h) = (layout_tree(), layout_host());
    h.installed = None;
    let out = run(&mut fs, &mut h, &args());
    assert_eq!(out, RunOutcome::Updated);
    assert!(fs.exists("/p/Namzu.old-2.0.0/Namzu.exe"));
    let current = fs.read_to_string("/p/Namzu/current.json").unwrap();
    assert!(!current.contains("previous"), "{current}");
}

#[test]
fn a_layout_without_its_ready_marker_is_not_applied() {
    let mut fs = MemFs::new()
        .app(INSTALL)
        .dir(STAGED)
        .file(&format!("{STAGED}/Namzu.exe"), 200_000)
        .text(
            &format!("{STAGED}/current.json"),
            r#"{"current":"2.0.0","state":"ok"}"#,
        )
        .file(&format!("{STAGED}/app-2.0.0/Namzu-app.exe"), 1)
        .file(&format!("{STAGED}/app-2.0.0/resources/app.asar"), 1);
    let mut h = layout_host();
    let out = run(&mut fs, &mut h, &args());
    assert!(
        matches!(out, RunOutcome::NotApplied(Failure::StagedIncomplete(_))),
        "{out:?}"
    );
}
