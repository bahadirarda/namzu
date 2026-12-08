//! Whole starts of the launcher over an in-memory install folder and a fake machine: the clock
//! is a number the test moves, so nothing here waits for real time.

use namzu_launcher_core::current::{self, CurrentFile, State};
use namzu_launcher_core::launch::{self, Holder, HolderRole, Host};
use namzu_launcher_core::machine::Policy;
use namzu_launcher_core::manifest;
use namzu_updater_core::fs::{Fs, MemFs};

const INSTALL: &str = "C:/Users/Şahin Çelik/AppData/Local/Programs/Namzu";

#[derive(Default)]
struct FakeHost {
    now: u64,
    running: Vec<String>,
    spawned: Vec<(String, String, Vec<String>)>,
    refuse: Vec<String>,
    waited: Vec<(u32, u64)>,
    idle_waits: Vec<u64>,
    /// What running_versions answers after wait_idle has been called (the helpers have ended).
    running_after_idle: Option<Vec<String>>,
    logs: Vec<String>,
    /// The exit code an attached run answers, and what it was asked to run.
    attached_code: i32,
    attached: Vec<(String, String, Vec<String>)>,
    /// Who the host names when the idle wait ran out.
    holders: Vec<Holder>,
}

impl Host for FakeHost {
    fn now_ms(&self) -> u64 {
        self.now
    }
    fn running_versions(&self, _install: &str) -> Vec<String> {
        self.running.clone()
    }
    fn holders(&self, _install: &str) -> Vec<Holder> {
        self.holders.clone()
    }
    fn wait_exit(&mut self, pid: u32, max_ms: u64) -> bool {
        self.waited.push((pid, max_ms));
        true
    }
    fn wait_idle(&mut self, _install: &str, max_ms: u64) -> bool {
        self.idle_waits.push(max_ms);
        if let Some(after) = self.running_after_idle.take() {
            self.running = after;
        }
        self.running.is_empty()
    }
    fn spawn(&mut self, exe: &str, cwd: &str, args: &[String]) -> Result<(), String> {
        if self.refuse.iter().any(|r| r == exe) {
            return Err("NotFound".to_string());
        }
        self.spawned
            .push((exe.to_string(), cwd.to_string(), args.to_vec()));
        Ok(())
    }
    fn run_attached(&mut self, exe: &str, cwd: &str, args: &[String]) -> Result<i32, String> {
        if self.refuse.iter().any(|r| r == exe) {
            return Err("NotFound".to_string());
        }
        self.attached
            .push((exe.to_string(), cwd.to_string(), args.to_vec()));
        Ok(self.attached_code)
    }
    fn log(&mut self, line: &str) {
        self.logs.push(line.to_string());
    }
}

fn exe(version: &str) -> String {
    format!("{INSTALL}/app-{version}/Namzu-app.exe")
}

/// A version folder: the program, and a manifest with its marker when `ready`.
fn with_version(fs: MemFs, version: &str, ready: bool) -> MemFs {
    let dir = format!("{INSTALL}/app-{version}");
    let fs = fs.file(&exe(version), 1000);
    if ready {
        fs.text(&format!("{dir}/manifest.json"), "{}")
            .text(&format!("{dir}/.ready"), &manifest::digest("{}"))
    } else {
        fs
    }
}

fn with_file(fs: MemFs, file: &CurrentFile) -> MemFs {
    fs.text(&current::file_path(INSTALL), &file.to_json())
}

fn read(fs: &MemFs) -> CurrentFile {
    current::read(fs, INSTALL)
        .expect("a file")
        .expect("readable")
}

fn go(fs: &mut MemFs, host: &mut FakeHost, pass: &[&str]) -> launch::Outcome {
    let pass: Vec<String> = pass.iter().map(|s| s.to_string()).collect();
    launch::run(fs, host, INSTALL, None, &pass, &Policy::default())
}

#[test]
fn a_plain_start_runs_the_current_version_in_the_install_folder() {
    let mut fs = with_version(MemFs::new(), "0.8.46", false);
    fs = with_file(fs, &CurrentFile::new("0.8.46"));
    let mut host = FakeHost::default();
    let out = go(&mut fs, &mut host, &["namzu://open?x=1", "--flag"]);
    assert_eq!(out.code, 0);
    assert_eq!(out.started.as_deref(), Some("0.8.46"));
    assert_eq!(
        host.spawned,
        vec![(
            exe("0.8.46"),
            INSTALL.to_string(),
            vec!["namzu://open?x=1".to_string(), "--flag".to_string()]
        )]
    );
}

#[test]
fn a_staged_version_is_switched_to_and_stays_a_trial_until_marked_good() {
    let mut fs = with_version(MemFs::new(), "0.8.46", false);
    fs = with_version(fs, "0.8.47", true);
    fs = with_file(fs, &CurrentFile::new("0.8.46"));
    let mut host = FakeHost {
        now: 5000,
        ..FakeHost::default()
    };
    let out = go(&mut fs, &mut host, &[]);
    assert_eq!(out.started.as_deref(), Some("0.8.47"));
    let file = read(&fs);
    assert_eq!(file.state, State::Trial);
    assert_eq!(file.previous.as_deref(), Some("0.8.46"));
    assert_eq!(file.trial_since, Some(5000));
    assert!(file.launcher_version.is_some());

    // Nothing is cleaned in a trial: the old version is the way back.
    assert!(fs.exists(&format!("{INSTALL}/app-0.8.46")));

    assert_eq!(launch::mark_good(&mut fs, &mut host, INSTALL, "0.8.47"), 0);
    let file = read(&fs);
    assert_eq!(file.state, State::Ok);
    assert_eq!(file.trial_since, None);
    // Marking it again is not an error, marking a version that is not current is.
    assert_eq!(launch::mark_good(&mut fs, &mut host, INSTALL, "0.8.47"), 0);
    assert_eq!(launch::mark_good(&mut fs, &mut host, INSTALL, "0.8.46"), 1);
}

#[test]
fn a_new_version_that_dies_early_is_rolled_back_at_the_next_start_and_never_retried() {
    let mut fs = with_version(MemFs::new(), "0.8.46", false);
    fs = with_version(fs, "0.8.47", true);
    fs = with_file(fs, &CurrentFile::new("0.8.46"));
    let mut host = FakeHost {
        now: 1000,
        ..FakeHost::default()
    };
    go(&mut fs, &mut host, &[]);
    assert_eq!(host.spawned.last().unwrap().0, exe("0.8.47"));

    // The new app was never running when the next start came, 20 s later.
    host.now = 21_000;
    let out = go(&mut fs, &mut host, &[]);
    assert_eq!(out.started.as_deref(), Some("0.8.46"));
    let file = read(&fs);
    assert_eq!(file.current, "0.8.46");
    assert_eq!(file.state, State::Ok);
    assert_eq!(file.failed.len(), 1);
    assert_eq!(file.failed[0].version, "0.8.47");
    assert_eq!(file.failures, 1);

    // The failed folder is cleaned on the start after, and it is not tried again.
    host.now = 40_000;
    let out = go(&mut fs, &mut host, &[]);
    assert_eq!(out.started.as_deref(), Some("0.8.46"));
    assert!(!fs.exists(&format!("{INSTALL}/app-0.8.47")));
}

#[test]
fn a_new_version_still_running_is_left_alone_and_not_run_twice() {
    let mut fs = with_version(MemFs::new(), "0.8.46", false);
    fs = with_version(fs, "0.8.47", true);
    fs = with_file(fs, &CurrentFile::new("0.8.46"));
    let mut host = FakeHost::default();
    go(&mut fs, &mut host, &[]);
    host.running = vec!["0.8.47".to_string()];
    host.now = 2000;
    let out = go(&mut fs, &mut host, &["namzu://x"]);
    // The second start only forwards its arguments to the app that is open.
    assert_eq!(out.started.as_deref(), Some("0.8.47"));
    assert_eq!(read(&fs).state, State::Trial);
}

#[test]
fn a_new_version_that_cannot_be_started_is_given_up_at_once() {
    let mut fs = with_version(MemFs::new(), "0.8.46", false);
    fs = with_version(fs, "0.8.47", true);
    fs = with_file(fs, &CurrentFile::new("0.8.46"));
    let mut host = FakeHost {
        refuse: vec![exe("0.8.47")],
        now: 7,
        ..FakeHost::default()
    };
    let out = go(&mut fs, &mut host, &["a"]);
    assert_eq!(out.code, 0);
    assert_eq!(out.started.as_deref(), Some("0.8.46"));
    assert_eq!(host.spawned.len(), 1);
    assert_eq!(host.spawned[0].2, vec!["a".to_string()]);
    let file = read(&fs);
    assert_eq!(file.current, "0.8.46");
    assert_eq!(file.failed[0].reason, "spawn-failed");
}

#[test]
fn a_missing_or_damaged_current_file_is_rebuilt_from_the_folders() {
    for damaged in [None, Some("{ not json")] {
        let mut fs = with_version(MemFs::new(), "0.8.9", false);
        fs = with_version(fs, "0.8.10", false);
        if let Some(text) = damaged {
            fs = fs.text(&current::file_path(INSTALL), text);
        }
        let mut host = FakeHost::default();
        let out = go(&mut fs, &mut host, &[]);
        assert_eq!(out.started.as_deref(), Some("0.8.10"));
        assert_eq!(read(&fs).current, "0.8.10");
    }
}

#[test]
fn nothing_on_disk_is_a_failure_with_a_log_line() {
    let mut fs = MemFs::new().dir(INSTALL);
    let mut host = FakeHost::default();
    let out = go(&mut fs, &mut host, &[]);
    assert_eq!(out.code, 1);
    assert!(host.spawned.is_empty());
    assert!(host.logs.iter().any(|l| l.contains("no-app")));
}

#[test]
fn a_restart_waits_for_the_old_app_first() {
    let mut fs = with_version(MemFs::new(), "0.8.46", false);
    fs = with_file(fs, &CurrentFile::new("0.8.46"));
    let mut host = FakeHost::default();
    launch::run(
        &mut fs,
        &mut host,
        INSTALL,
        Some(4242),
        &[],
        &Policy::default(),
    );
    assert_eq!(host.waited, vec![(4242, 10_000)]);
}

#[test]
fn cleanup_removes_old_versions_and_the_old_helpers_leftovers_after_a_good_start() {
    let beside = "C:/Users/Şahin Çelik/AppData/Local/Programs";
    let mut fs = with_version(MemFs::new(), "0.8.44", false);
    fs = with_version(fs, "0.8.45", false);
    fs = with_version(fs, "0.8.46", false);
    fs = with_version(fs, "0.8.47", false);
    let mut current = CurrentFile::new("0.8.47");
    current.previous = Some("0.8.46".to_string());
    fs = with_file(fs, &current)
        .file(&format!("{INSTALL}/staging/0.8.48.partial/x"), 5)
        .file(&format!("{INSTALL}/failed/app-0.8.40/x"), 5)
        .file(&format!("{INSTALL}/Namzu.exe.old-1"), 5)
        .file(&format!("{beside}/Namzu.old-0.8.40/Namzu.exe"), 5)
        .text(&format!("{beside}/Namzu.swap-state.json"), "{\"phase\":\"done\",\"version\":\"0.8.47\",\"startedAt\":1,\"install\":\"a\",\"oldDir\":\"b\",\"stagedDir\":\"c\"}");
    let mut host = FakeHost::default();
    go(&mut fs, &mut host, &[]);
    for kept in ["0.8.46", "0.8.47"] {
        assert!(fs.exists(&format!("{INSTALL}/app-{kept}")), "{kept}");
    }
    for gone in [
        format!("{INSTALL}/app-0.8.44"),
        format!("{INSTALL}/app-0.8.45"),
        format!("{INSTALL}/staging/0.8.48.partial"),
        format!("{INSTALL}/failed/app-0.8.40"),
        format!("{INSTALL}/Namzu.exe.old-1"),
        format!("{beside}/Namzu.old-0.8.40"),
        format!("{beside}/Namzu.swap-state.json"),
    ] {
        assert!(!fs.exists(&gone), "{gone}");
    }
    assert!(fs.exists(&current::file_path(INSTALL)));
}

#[test]
fn cleanup_waits_while_an_app_runs() {
    let mut fs = with_version(MemFs::new(), "0.8.45", false);
    fs = with_version(fs, "0.8.46", false);
    fs = with_file(fs, &CurrentFile::new("0.8.46"))
        .file(&format!("{INSTALL}/staging/0.8.47.partial/x"), 5);
    let mut host = FakeHost {
        running: vec!["0.8.46".to_string()],
        ..FakeHost::default()
    };
    go(&mut fs, &mut host, &[]);
    assert!(fs.exists(&format!("{INSTALL}/staging/0.8.47.partial")));
    assert!(!fs.exists(&format!("{INSTALL}/app-0.8.45")));
}

#[test]
fn a_real_folder_is_read_through_its_manifest() {
    use namzu_launcher_core::manifest::{DiskTree, Manifest, Problem, verify};

    let dir = std::env::temp_dir().join(format!("namzu-launcher-tree-{}", std::process::id()));
    std::fs::create_dir_all(dir.join("resources")).unwrap();
    std::fs::write(dir.join("Namzu-app.exe"), "program").unwrap();
    std::fs::write(dir.join("resources").join("app.asar"), "archive").unwrap();
    let entry = |p: &str, t: &str| {
        format!(
            r#"{{"path":"{p}","size":{},"sha256":"{}"}}"#,
            t.len(),
            namzu_launcher_core::sha256::sha256_hex(t.as_bytes())
        )
    };
    let text = format!(
        r#"{{"version":"1.0.0","files":[{},{}]}}"#,
        entry("Namzu-app.exe", "program"),
        entry("resources/app.asar", "archive")
    );
    let manifest = Manifest::parse(&text).unwrap();
    let tree = DiskTree::new(&dir);
    assert_eq!(verify(&manifest, &tree), vec![]);

    std::fs::write(dir.join("resources").join("app.asar"), "archivd").unwrap();
    std::fs::write(dir.join("planted.dll"), "x").unwrap();
    assert_eq!(
        verify(&manifest, &tree),
        vec![
            Problem::HashDiffers("resources/app.asar".into()),
            Problem::Unexpected("planted.dll".into())
        ]
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_restart_waits_for_the_whole_app_before_it_switches() {
    let mut fs = with_version(MemFs::new(), "0.8.46", false);
    fs = with_version(fs, "0.8.47", true);
    fs = with_file(fs, &CurrentFile::new("0.8.46"));
    // The main process is gone, but a helper process of the old app still runs until the wait ends.
    let mut host = FakeHost {
        now: 5000,
        running: vec!["0.8.46".to_string()],
        running_after_idle: Some(Vec::new()),
        ..FakeHost::default()
    };
    let out = launch::run(
        &mut fs,
        &mut host,
        INSTALL,
        Some(77),
        &[],
        &Policy::default(),
    );
    assert_eq!(host.idle_waits.len(), 1);
    assert_eq!(out.started.as_deref(), Some("0.8.47"));
    assert_eq!(read(&fs).state, State::Trial);
}

#[test]
fn a_start_beside_a_running_app_keeps_a_staged_version_for_the_restart() {
    let mut fs = with_version(MemFs::new(), "0.8.46", false);
    fs = with_version(fs, "0.8.47", true);
    fs = with_file(fs, &CurrentFile::new("0.8.46"));
    let mut host = FakeHost {
        running: vec!["0.8.46".to_string()],
        ..FakeHost::default()
    };
    let out = go(&mut fs, &mut host, &["namzu://x"]);
    assert_eq!(out.started.as_deref(), Some("0.8.46"));
    assert!(fs.exists(&format!("{INSTALL}/app-0.8.47/.ready")));
}

fn trial_file(current: &str, previous: &str, since: u64) -> CurrentFile {
    let mut f = CurrentFile::new(current);
    f.previous = Some(previous.to_string());
    f.state = State::Trial;
    f.trial_since = Some(since);
    f
}

#[test]
fn a_normal_quit_before_ready_is_not_a_failed_start() {
    let mut fs = with_version(MemFs::new(), "0.8.46", false);
    fs = with_version(fs, "0.8.47", true);
    fs = with_file(fs, &trial_file("0.8.47", "0.8.46", 1000));
    let mut host = FakeHost {
        now: 3000,
        ..FakeHost::default()
    };
    // The app tells the launcher it ended normally 2 s into its trial.
    assert_eq!(launch::quit_clean(&mut fs, &mut host, INSTALL, "0.8.47"), 0);
    assert!(read(&fs).quit_clean);
    // The next start, seconds later, runs the same version again: no rollback, nothing failed.
    host.now = 9000;
    let out = go(&mut fs, &mut host, &[]);
    assert_eq!(out.started.as_deref(), Some("0.8.47"));
    let file = read(&fs);
    assert_eq!(file.current, "0.8.47");
    assert_eq!(file.state, State::Trial);
    assert_eq!(file.previous.as_deref(), Some("0.8.46"));
    assert_eq!(file.trial_since, Some(9000), "the trial begins again");
    assert!(!file.quit_clean);
    assert!(file.failed.is_empty());
    assert_eq!(file.failures, 0);
}

#[test]
fn a_crash_before_ready_still_rolls_back_and_a_quit_report_for_another_version_is_ignored() {
    let mut fs = with_version(MemFs::new(), "0.8.46", false);
    fs = with_version(fs, "0.8.47", true);
    fs = with_file(fs, &trial_file("0.8.47", "0.8.46", 1000));
    let mut host = FakeHost {
        now: 3000,
        ..FakeHost::default()
    };
    assert_eq!(launch::quit_clean(&mut fs, &mut host, INSTALL, "0.8.46"), 1);
    assert!(!read(&fs).quit_clean);
    // No report at all (a crash): the early end is held against the version.
    let out = go(&mut fs, &mut host, &[]);
    assert_eq!(out.started.as_deref(), Some("0.8.46"));
    assert_eq!(read(&fs).failed.len(), 1);
}

#[test]
fn the_schedule_daemon_runs_the_current_version_attached_without_touching_anything() {
    let mut fs = with_version(MemFs::new(), "0.8.46", false);
    fs = with_version(fs, "0.8.47", true);
    fs = with_file(fs, &CurrentFile::new("0.8.46"));
    let before = fs.read_to_string(&current::file_path(INSTALL));
    let mut host = FakeHost {
        now: 5000,
        attached_code: 75,
        ..FakeHost::default()
    };
    let pass: Vec<String> = ["--schedule-daemon", "--home", "C:/Users/a/.namzu"]
        .map(String::from)
        .to_vec();
    let code = launch::daemon(&mut fs, &mut host, INSTALL, &pass);
    assert_eq!(code, 75, "the daemon's own exit code");
    assert_eq!(
        host.attached,
        vec![(exe("0.8.46"), INSTALL.to_string(), pass)],
        "the CURRENT version, not the staged one"
    );
    assert!(host.spawned.is_empty());
    assert_eq!(
        fs.read_to_string(&current::file_path(INSTALL)),
        before,
        "no version switch and no trial bookkeeping"
    );
    assert!(fs.exists(&format!("{INSTALL}/app-0.8.47")), "no cleanup");
}

#[test]
fn the_schedule_daemon_follows_the_current_file_after_an_update_and_survives_a_gone_folder() {
    let mut fs = with_version(MemFs::new(), "0.8.47", true);
    fs = with_file(fs, &CurrentFile::new("0.8.47"));
    let mut host = FakeHost::default();
    assert_eq!(launch::daemon(&mut fs, &mut host, INSTALL, &[]), 0);
    assert_eq!(host.attached[0].0, exe("0.8.47"));

    // current.json names a folder that is gone: the newest one on disk runs instead.
    let mut fs = with_version(MemFs::new(), "0.8.48", true);
    fs = with_file(fs, &CurrentFile::new("0.8.46"));
    let mut host = FakeHost::default();
    assert_eq!(launch::daemon(&mut fs, &mut host, INSTALL, &[]), 0);
    assert_eq!(host.attached[0].0, exe("0.8.48"));

    // Nothing on disk: exit 1.
    let mut fs = MemFs::new();
    let mut host = FakeHost::default();
    assert_eq!(launch::daemon(&mut fs, &mut host, INSTALL, &[]), 1);
}

#[test]
fn the_first_start_of_a_converted_install_runs_the_new_version_and_a_later_early_end_rolls_back() {
    let mut fs = with_version(MemFs::new(), "0.8.46", false);
    fs = with_version(fs, "0.8.47", true);
    // What the installer's conversion writes: a trial with no start time, never run yet.
    let mut file = CurrentFile::new("0.8.47");
    file.previous = Some("0.8.46".to_string());
    file.state = State::Trial;
    fs = with_file(fs, &file);
    let mut host = FakeHost {
        now: 5000,
        ..FakeHost::default()
    };
    let out = go(&mut fs, &mut host, &[]);
    assert_eq!(out.started.as_deref(), Some("0.8.47"));
    let after = read(&fs);
    assert_eq!(after.current, "0.8.47");
    assert_eq!(after.trial_since, Some(5000));
    assert!(after.failed.is_empty());
    // It then ends early without a report: now it is held against the version.
    host.now = 9000;
    let out = go(&mut fs, &mut host, &[]);
    assert_eq!(out.started.as_deref(), Some("0.8.46"));
    assert_eq!(read(&fs).failed.len(), 1);
}

const BLOCKED: &str = "C:/Users/Şahin Çelik/AppData/Local/Programs/Namzu/logs/update-blocked.json";

#[test]
fn a_switch_that_is_refused_leaves_a_note_naming_who_held_it_and_ends_nothing() {
    let mut fs = with_version(MemFs::new(), "0.8.46", false);
    fs = with_version(fs, "0.8.47", true);
    fs = with_file(fs, &CurrentFile::new("0.8.46"));
    // An app of the old version never goes away.
    let mut host = FakeHost {
        now: 9000,
        running: vec!["0.8.46".to_string()],
        holders: vec![
            Holder {
                pid: 7264,
                role: HolderRole::Service,
            },
            Holder {
                pid: 30092,
                role: HolderRole::App,
            },
        ],
        ..FakeHost::default()
    };
    let out = launch::run(
        &mut fs,
        &mut host,
        INSTALL,
        Some(77),
        &[],
        &Policy::default(),
    );
    assert_eq!(out.started.as_deref(), Some("0.8.46"));
    assert_eq!(read(&fs).current, "0.8.46");
    let note: serde_json::Value =
        serde_json::from_str(&fs.read_to_string(BLOCKED).unwrap()).unwrap();
    assert_eq!(note["version"], "0.8.47");
    assert_eq!(note["at"], 9000);
    assert_eq!(note["holders"][0]["pid"], 7264);
    assert_eq!(note["holders"][0]["role"], "service");
    assert_eq!(note["holders"][1]["role"], "app");
    // Only a process number and a role: nothing else about the process is copied.
    assert_eq!(note["holders"][0].as_object().unwrap().len(), 2);
}

#[test]
fn a_later_start_that_finds_the_install_idle_removes_the_note_and_switches() {
    let mut fs = with_version(MemFs::new(), "0.8.46", false);
    fs = with_version(fs, "0.8.47", true);
    fs = with_file(fs, &CurrentFile::new("0.8.46"));
    fs.write(BLOCKED, "{}\n").unwrap();
    let mut host = FakeHost::default();
    let out = launch::run(
        &mut fs,
        &mut host,
        INSTALL,
        Some(77),
        &[],
        &Policy::default(),
    );
    assert_eq!(out.started.as_deref(), Some("0.8.47"));
    assert!(!fs.exists(BLOCKED));
}

#[test]
fn a_start_with_nothing_to_switch_to_writes_no_note() {
    let mut fs = with_version(MemFs::new(), "0.8.46", false);
    fs = with_file(fs, &CurrentFile::new("0.8.46"));
    let mut host = FakeHost {
        running: vec!["0.8.46".to_string()],
        ..FakeHost::default()
    };
    launch::run(
        &mut fs,
        &mut host,
        INSTALL,
        Some(77),
        &[],
        &Policy::default(),
    );
    assert!(!fs.exists(BLOCKED));
}

const HANDOVER: &str =
    "C:/Users/Şahin Çelik/AppData/Local/Programs/Namzu/logs/update-handover.json";
const LAUNCHER: &str = "C:/Users/Şahin Çelik/AppData/Local/Programs/Namzu/Namzu.exe";

fn marker(until: u64, service: bool) -> String {
    format!(
        "{{\"at\":1000,\"until\":{until},\"service\":{service},\"home\":\"C:/Users/a/.namzu\"}}\n"
    )
}

#[test]
fn the_schedule_daemon_does_not_start_while_an_update_hand_over_is_in_progress() {
    let mut fs = with_version(MemFs::new(), "0.8.46", false);
    fs = with_file(fs, &CurrentFile::new("0.8.46"));
    fs.write(HANDOVER, &marker(120_000, true)).unwrap();
    let mut host = FakeHost {
        now: 5000,
        ..FakeHost::default()
    };
    let pass: Vec<String> = ["--schedule-daemon", "--home", "C:/Users/a/.namzu"]
        .map(String::from)
        .to_vec();
    assert_eq!(launch::daemon(&mut fs, &mut host, INSTALL, &pass), 0);
    assert!(
        host.attached.is_empty(),
        "nothing is started beside the switch"
    );
    assert!(host.logs.iter().any(|l| l.contains("daemon-held")));
}

#[test]
fn a_hand_over_note_that_ran_out_no_longer_holds_the_service_back() {
    let mut fs = with_version(MemFs::new(), "0.8.46", false);
    fs = with_file(fs, &CurrentFile::new("0.8.46"));
    fs.write(HANDOVER, &marker(120_000, true)).unwrap();
    let mut host = FakeHost {
        now: 120_001,
        ..FakeHost::default()
    };
    assert_eq!(launch::daemon(&mut fs, &mut host, INSTALL, &[]), 0);
    assert_eq!(host.attached.len(), 1);
}

#[test]
fn a_note_with_a_far_future_end_is_not_believed() {
    let mut fs = with_version(MemFs::new(), "0.8.46", false);
    fs = with_file(fs, &CurrentFile::new("0.8.46"));
    fs.write(HANDOVER, &marker(9_999_999_999, true)).unwrap();
    let mut host = FakeHost {
        now: 5000,
        ..FakeHost::default()
    };
    assert_eq!(launch::daemon(&mut fs, &mut host, INSTALL, &[]), 0);
    assert_eq!(
        host.attached.len(),
        1,
        "a bound beyond ten minutes is ignored"
    );
}

#[test]
fn after_a_switch_the_service_that_was_on_is_started_again_and_the_note_is_gone() {
    let mut fs = with_version(MemFs::new(), "0.8.46", false);
    fs = with_version(fs, "0.8.47", true);
    fs = with_file(fs, &CurrentFile::new("0.8.46"));
    fs.write(HANDOVER, &marker(120_000, true)).unwrap();
    let mut host = FakeHost {
        now: 5000,
        ..FakeHost::default()
    };
    let out = launch::run(
        &mut fs,
        &mut host,
        INSTALL,
        Some(77),
        &[],
        &Policy::default(),
    );
    assert_eq!(out.started.as_deref(), Some("0.8.47"));
    assert!(!fs.exists(HANDOVER));
    assert_eq!(
        host.spawned[1],
        (
            LAUNCHER.to_string(),
            INSTALL.to_string(),
            ["--schedule-daemon", "--home", "C:/Users/a/.namzu"]
                .map(String::from)
                .to_vec()
        )
    );
}

#[test]
fn a_service_that_was_off_stays_off_and_the_note_is_still_cleared() {
    let mut fs = with_version(MemFs::new(), "0.8.46", false);
    fs = with_file(fs, &CurrentFile::new("0.8.46"));
    fs.write(HANDOVER, &marker(120_000, false)).unwrap();
    let mut host = FakeHost {
        now: 5000,
        ..FakeHost::default()
    };
    launch::run(
        &mut fs,
        &mut host,
        INSTALL,
        Some(77),
        &[],
        &Policy::default(),
    );
    assert_eq!(host.spawned.len(), 1);
    assert!(!fs.exists(HANDOVER));
}

#[test]
fn a_refused_switch_still_starts_the_service_again() {
    let mut fs = with_version(MemFs::new(), "0.8.46", false);
    fs = with_version(fs, "0.8.47", true);
    fs = with_file(fs, &CurrentFile::new("0.8.46"));
    fs.write(HANDOVER, &marker(120_000, true)).unwrap();
    let mut host = FakeHost {
        now: 5000,
        running: vec!["0.8.46".to_string()],
        ..FakeHost::default()
    };
    let out = launch::run(
        &mut fs,
        &mut host,
        INSTALL,
        Some(77),
        &[],
        &Policy::default(),
    );
    assert_eq!(out.started.as_deref(), Some("0.8.46"));
    assert_eq!(host.spawned.len(), 2, "the app and the service");
    assert!(!fs.exists(HANDOVER));
}

#[test]
fn a_note_that_ran_out_removes_itself_without_starting_a_second_service() {
    // A crash mid-update leaves the note; by the time the app is started again the Windows task
    // may have started the service, so only a note still standing starts it again.
    let mut fs = with_version(MemFs::new(), "0.8.46", false);
    fs = with_file(fs, &CurrentFile::new("0.8.46"));
    fs.write(HANDOVER, &marker(120_000, true)).unwrap();
    let mut host = FakeHost {
        now: 900_000,
        ..FakeHost::default()
    };
    let out = launch::run(&mut fs, &mut host, INSTALL, None, &[], &Policy::default());
    assert_eq!(out.started.as_deref(), Some("0.8.46"));
    assert_eq!(host.spawned.len(), 1, "the app only");
    assert!(!fs.exists(HANDOVER));
}
