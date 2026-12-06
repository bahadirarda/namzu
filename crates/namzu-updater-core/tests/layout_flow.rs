//! The stage, the health check, the cleanup and the launcher update over an in-memory tree and a
//! scripted host: what each leaves behind when it works and when it is cut short. No clock: the
//! only waiting is the fake sleeper's counter.

use namzu_updater_core::cleanup;
use namzu_updater_core::fs::{ALWAYS, FakeClock, Fs, MemFs, Sleeper, sha256_hex};
use namzu_updater_core::health::{self, HealthError, HealthHost, SelfCheckRun};
use namzu_updater_core::launcher::{self, LauncherError, LauncherOutcome};
use namzu_updater_core::layout::{self, Current, TrialState};
use namzu_updater_core::manifest::Manifest;
use namzu_updater_core::stage::{
    self, StageError, StageOutcome, StageRequest, UnpackError, UnpackReport, Unpacker,
};

const ROOT: &str = "/p/Namzu";

fn package(version: &str, files: &[(&str, &str)]) -> (Vec<(String, String)>, Manifest) {
    let list: Vec<serde_json::Value> = files
        .iter()
        .map(|(p, t)| {
            serde_json::json!({"path": p, "size": t.len(), "sha256": sha256_hex(t.as_bytes())})
        })
        .collect();
    let manifest =
        Manifest::parse(&serde_json::json!({"version": version, "files": list}).to_string())
            .unwrap();
    let mut tree: Vec<(String, String)> = files
        .iter()
        .map(|(p, t)| (p.to_string(), t.to_string()))
        .collect();
    tree.push((
        "manifest.json".to_string(),
        serde_json::to_string(&manifest).unwrap(),
    ));
    (tree, manifest)
}

/// Writes `tree` under the destination, or fails.
struct Fake {
    tree: Vec<(String, String)>,
    fail: Option<UnpackError>,
    calls: u32,
}

impl Unpacker for Fake {
    fn unpack(
        &mut self,
        fs: &mut dyn Fs,
        _archive: &str,
        dest: &str,
    ) -> Result<UnpackReport, UnpackError> {
        self.calls += 1;
        if let Some(e) = self.fail.clone() {
            // A cut-short unpack leaves a file behind.
            fs.write(&format!("{dest}/half.bin"), "x").unwrap();
            return Err(e);
        }
        for (path, text) in &self.tree {
            fs.write(&format!("{dest}/{path}"), text).unwrap();
        }
        Ok(UnpackReport::default())
    }
}

fn request(version: &str, digest: Option<String>) -> StageRequest {
    StageRequest {
        root: ROOT.to_string(),
        version: version.to_string(),
        archive: "/p/dl/Namzu-0.9.2.zip".to_string(),
        manifest_digest: digest,
    }
}

fn files() -> Vec<(&'static str, &'static str)> {
    vec![
        ("Namzu-app.exe", "exe"),
        ("resources/app.asar", "asar"),
        ("Namzu.exe.new", "launcher-2"),
    ]
}

#[test]
fn a_package_is_unpacked_verified_renamed_and_marked() {
    let (tree, manifest) = package("0.9.2", &files());
    let mut fs = MemFs::new().text("/p/dl/Namzu-0.9.2.zip", "zip");
    let mut unpacker = Fake {
        tree,
        fail: None,
        calls: 0,
    };
    let got = stage::stage(
        &mut fs,
        &mut FakeClock::default(),
        &mut unpacker,
        &request("0.9.2", Some(manifest.digest())),
    )
    .unwrap();
    let dir = format!("{ROOT}/app-0.9.2");
    assert_eq!(
        got,
        StageOutcome::Staged {
            dir: dir.clone(),
            digest: manifest.digest()
        }
    );
    assert_eq!(
        fs.read_to_string(&format!("{dir}/.ready")),
        Some(manifest.digest())
    );
    assert!(fs.exists(&format!("{dir}/resources/app.asar")));
    assert!(!fs.exists(&format!("{ROOT}/staging/0.9.2.partial")));
    // The unpack went into the partial folder first, then one rename gave it its name.
    assert_eq!(
        fs.rename_log,
        vec![(format!("{ROOT}/staging/0.9.2.partial"), dir)]
    );
}

#[test]
fn a_second_call_finds_the_whole_copy_and_does_not_unpack_again() {
    let (tree, manifest) = package("0.9.2", &files());
    let mut fs = MemFs::new().text("/p/dl/Namzu-0.9.2.zip", "zip");
    let mut unpacker = Fake {
        tree,
        fail: None,
        calls: 0,
    };
    let req = request("0.9.2", Some(manifest.digest()));
    stage::stage(&mut fs, &mut FakeClock::default(), &mut unpacker, &req).unwrap();
    let again = stage::stage(&mut fs, &mut FakeClock::default(), &mut unpacker, &req).unwrap();
    assert!(matches!(again, StageOutcome::AlreadyStaged { .. }));
    assert_eq!(unpacker.calls, 1);
}

#[test]
fn a_final_folder_without_its_marker_is_marked_when_whole() {
    let (tree, manifest) = package("0.9.2", &files());
    let mut fs = MemFs::new().text("/p/dl/Namzu-0.9.2.zip", "zip");
    for (p, t) in &tree {
        fs = fs.text(&format!("{ROOT}/app-0.9.2/{p}"), t);
    }
    let mut unpacker = Fake {
        tree: vec![],
        fail: None,
        calls: 0,
    };
    let got = stage::stage(
        &mut fs,
        &mut FakeClock::default(),
        &mut unpacker,
        &request("0.9.2", None),
    )
    .unwrap();
    assert!(matches!(got, StageOutcome::AlreadyStaged { .. }));
    assert_eq!(unpacker.calls, 0);
    assert_eq!(
        fs.read_to_string(&format!("{ROOT}/app-0.9.2/.ready")),
        Some(manifest.digest())
    );
}

#[test]
fn a_damaged_final_folder_is_replaced_by_a_fresh_unpack() {
    let (tree, manifest) = package("0.9.2", &files());
    let mut fs = MemFs::new()
        .text("/p/dl/Namzu-0.9.2.zip", "zip")
        .text(&format!("{ROOT}/app-0.9.2/Namzu-app.exe"), "tampered");
    let mut unpacker = Fake {
        tree,
        fail: None,
        calls: 0,
    };
    stage::stage(
        &mut fs,
        &mut FakeClock::default(),
        &mut unpacker,
        &request("0.9.2", Some(manifest.digest())),
    )
    .unwrap();
    assert_eq!(unpacker.calls, 1);
    assert_eq!(
        fs.read_to_string(&format!("{ROOT}/app-0.9.2/Namzu-app.exe")),
        Some("exe".to_string())
    );
}

#[test]
fn a_leftover_partial_folder_does_not_end_up_in_the_new_copy() {
    let (tree, manifest) = package("0.9.2", &files());
    let mut fs = MemFs::new()
        .text("/p/dl/Namzu-0.9.2.zip", "zip")
        .text(&format!("{ROOT}/staging/0.9.2.partial/old-junk.bin"), "x");
    let mut unpacker = Fake {
        tree,
        fail: None,
        calls: 0,
    };
    stage::stage(
        &mut fs,
        &mut FakeClock::default(),
        &mut unpacker,
        &request("0.9.2", Some(manifest.digest())),
    )
    .unwrap();
    assert!(!fs.exists(&format!("{ROOT}/app-0.9.2/old-junk.bin")));
}

#[test]
fn a_failed_unpack_leaves_no_partial_folder_and_no_final_one() {
    let (tree, _) = package("0.9.2", &files());
    let mut fs = MemFs::new().text("/p/dl/Namzu-0.9.2.zip", "zip");
    let mut unpacker = Fake {
        tree,
        fail: Some(UnpackError::Damaged("cut short".to_string())),
        calls: 0,
    };
    let err = stage::stage(
        &mut fs,
        &mut FakeClock::default(),
        &mut unpacker,
        &request("0.9.2", None),
    )
    .unwrap_err();
    assert_eq!(err.code(), "unpack-failed");
    assert!(!fs.exists(&format!("{ROOT}/staging/0.9.2.partial")));
    assert!(!fs.exists(&format!("{ROOT}/app-0.9.2")));
}

#[test]
fn a_tampered_file_or_a_wrong_feed_digest_never_gets_the_final_name() {
    let (mut tree, manifest) = package("0.9.2", &files());
    tree[1].1 = "asaR".to_string();
    let mut fs = MemFs::new().text("/p/dl/Namzu-0.9.2.zip", "zip");
    let mut unpacker = Fake {
        tree,
        fail: None,
        calls: 0,
    };
    let err = stage::stage(
        &mut fs,
        &mut FakeClock::default(),
        &mut unpacker,
        &request("0.9.2", None),
    )
    .unwrap_err();
    assert!(matches!(err, StageError::Manifest(_)));
    assert!(!fs.exists(&format!("{ROOT}/app-0.9.2")));
    assert!(!fs.exists(&format!("{ROOT}/staging/0.9.2.partial")));

    let (tree, _) = package("0.9.2", &files());
    let mut unpacker = Fake {
        tree,
        fail: None,
        calls: 0,
    };
    let err = stage::stage(
        &mut fs,
        &mut FakeClock::default(),
        &mut unpacker,
        &request("0.9.2", Some("0".repeat(64))),
    )
    .unwrap_err();
    assert_eq!(err.code(), "verify-failed");
    assert!(!fs.exists(&format!("{ROOT}/app-0.9.2")));
    let _ = manifest;
}

#[test]
fn a_missing_archive_and_bad_names_are_refused_before_anything_is_written() {
    let mut fs = MemFs::new();
    let mut unpacker = Fake {
        tree: vec![],
        fail: None,
        calls: 0,
    };
    let clock = &mut FakeClock::default();
    assert_eq!(
        stage::stage(&mut fs, clock, &mut unpacker, &request("0.9.2", None))
            .unwrap_err()
            .code(),
        "archive-missing"
    );
    for version in ["", "..", "../x", "1.0/0"] {
        assert_eq!(
            stage::stage(&mut fs, clock, &mut unpacker, &request(version, None))
                .unwrap_err()
                .code(),
            "bad-paths",
            "{version}"
        );
    }
    let mut relative = request("0.9.2", None);
    relative.root = "Namzu".to_string();
    assert_eq!(
        stage::stage(&mut fs, clock, &mut unpacker, &relative)
            .unwrap_err()
            .code(),
        "bad-paths"
    );
    let mut inside = request("0.9.2", None);
    inside.archive = format!("{ROOT}/app-0.9.1/pkg.zip");
    assert_eq!(
        stage::stage(&mut fs, clock, &mut unpacker, &inside)
            .unwrap_err()
            .code(),
        "bad-paths"
    );
    assert!(fs.rename_log.is_empty());
}

#[test]
fn a_scanner_holding_the_partial_folder_only_delays_the_rename() {
    let (tree, manifest) = package("0.9.2", &files());
    let mut fs = MemFs::new()
        .text("/p/dl/Namzu-0.9.2.zip", "zip")
        .busy(&format!("{ROOT}/staging/0.9.2.partial"), 3);
    let mut unpacker = Fake {
        tree,
        fail: None,
        calls: 0,
    };
    let mut clock = FakeClock::default();
    stage::stage(
        &mut fs,
        &mut clock,
        &mut unpacker,
        &request("0.9.2", Some(manifest.digest())),
    )
    .unwrap();
    assert_eq!(clock.slept, vec![250, 250, 250]);
    assert_eq!(fs.attempts.len(), 4);
}

#[test]
fn a_scanner_that_never_lets_go_leaves_the_partial_folder_and_no_final_one() {
    let (tree, manifest) = package("0.9.2", &files());
    let mut fs = MemFs::new()
        .text("/p/dl/Namzu-0.9.2.zip", "zip")
        .busy(&format!("{ROOT}/staging/0.9.2.partial"), ALWAYS);
    let mut unpacker = Fake {
        tree,
        fail: None,
        calls: 0,
    };
    let err = stage::stage(
        &mut fs,
        &mut FakeClock::default(),
        &mut unpacker,
        &request("0.9.2", Some(manifest.digest())),
    )
    .unwrap_err();
    assert_eq!(err.code(), "finish-failed");
    assert!(!fs.exists(&format!("{ROOT}/app-0.9.2")));
}

// ---- health ---------------------------------------------------------------------------------

struct Host {
    run: SelfCheckRun,
    asked: Vec<(String, String, u64)>,
    log: Vec<String>,
    slept: Vec<u64>,
}

impl Host {
    fn answering(run: SelfCheckRun) -> Host {
        Host {
            run,
            asked: vec![],
            log: vec![],
            slept: vec![],
        }
    }
}

impl Sleeper for Host {
    fn sleep_ms(&mut self, ms: u64) {
        self.slept.push(ms);
    }
}

impl HealthHost for Host {
    fn run_self_check(
        &mut self,
        exe: &str,
        _dir: &str,
        scratch: &str,
        timeout_ms: u64,
    ) -> SelfCheckRun {
        self.asked
            .push((exe.to_string(), scratch.to_string(), timeout_ms));
        self.run.clone()
    }
    fn log(&mut self, line: &str) {
        self.log.push(line.to_string());
    }
}

fn pointer(state: &str) -> String {
    format!(r#"{{"current":"0.9.1","previous":"0.9.0","state":"{state}"}}"#)
}

fn staged_tree() -> MemFs {
    MemFs::new()
        .text(&format!("{ROOT}/current.json"), &pointer("ok"))
        .text(&format!("{ROOT}/app-0.9.1/Namzu-app.exe"), "old")
        .text(&format!("{ROOT}/app-0.9.2/Namzu-app.exe"), "new")
        .text(&format!("{ROOT}/app-0.9.2/.ready"), "digest")
}

#[test]
fn a_healthy_version_is_left_alone_and_the_scratch_folder_is_removed() {
    let mut fs = staged_tree();
    let mut host = Host::answering(SelfCheckRun::Exited {
        code: 0,
        stdout: "namzu-app/0.9.2\nengine-protocol 3\n".to_string(),
    });
    let said = health::check(&mut fs, &mut host, ROOT, "0.9.2", None, 10_000).unwrap();
    assert_eq!(said.engine_protocol, 3);
    assert_eq!(host.asked.len(), 1);
    assert_eq!(host.asked[0].0, format!("{ROOT}/app-0.9.2/Namzu-app.exe"));
    assert_eq!(host.asked[0].1, format!("{ROOT}/staging/0.9.2.selfcheck"));
    assert_eq!(host.asked[0].2, 10_000);
    assert!(!fs.exists(&format!("{ROOT}/staging/0.9.2.selfcheck")));
    assert!(fs.exists(&format!("{ROOT}/app-0.9.2")));
    assert!(layout::read_current(&fs, ROOT).unwrap().failed.is_empty());
}

#[test]
fn a_version_that_fails_goes_to_failed_and_is_recorded_once() {
    for run in [
        SelfCheckRun::TimedOut,
        SelfCheckRun::Exited {
            code: 3,
            stdout: String::new(),
        },
        SelfCheckRun::Exited {
            code: 0,
            stdout: "namzu-app/0.9.9\nengine-protocol 3\n".to_string(),
        },
    ] {
        let mut fs = staged_tree();
        let mut host = Host::answering(run);
        let err = health::check(&mut fs, &mut host, ROOT, "0.9.2", None, 10_000).unwrap_err();
        assert!(!fs.exists(&format!("{ROOT}/app-0.9.2")), "{err}");
        assert!(fs.exists(&format!("{ROOT}/failed/0.9.2/Namzu-app.exe")));
        let pointer = layout::read_current(&fs, ROOT).unwrap();
        assert_eq!(pointer.current, "0.9.1");
        assert_eq!(pointer.state, TrialState::Ok);
        assert_eq!(pointer.failed.len(), 1);
        assert_eq!(pointer.failed[0].version, "0.9.2");
        assert!(pointer.failed[0].reason.starts_with("health-check:"));
    }
}

#[test]
fn a_second_failure_of_the_same_version_takes_a_new_failed_name_and_one_record() {
    let mut fs = staged_tree().text(&format!("{ROOT}/failed/0.9.2/old.bin"), "x");
    let mut host = Host::answering(SelfCheckRun::TimedOut);
    health::check(&mut fs, &mut host, ROOT, "0.9.2", None, 10_000).unwrap_err();
    assert!(fs.exists(&format!("{ROOT}/failed/0.9.2-2/Namzu-app.exe")));
    assert!(fs.exists(&format!("{ROOT}/failed/0.9.2/old.bin")));
}

#[test]
fn the_running_and_the_previous_version_are_never_put_aside() {
    for version in ["0.9.1", "0.9.0"] {
        let mut fs = staged_tree()
            .text(&format!("{ROOT}/app-0.9.0/Namzu-app.exe"), "older")
            .text(&format!("{ROOT}/app-{version}/.ready"), "d");
        let mut host = Host::answering(SelfCheckRun::TimedOut);
        let err = health::check(&mut fs, &mut host, ROOT, version, None, 10_000).unwrap_err();
        assert_eq!(err, HealthError::TimedOut);
        assert!(fs.exists(&format!("{ROOT}/app-{version}/Namzu-app.exe")));
        assert!(layout::read_current(&fs, ROOT).unwrap().failed.is_empty());
    }
}

#[test]
fn a_folder_without_a_marker_is_not_run_at_all() {
    let mut fs = MemFs::new()
        .text(&format!("{ROOT}/current.json"), &pointer("ok"))
        .text(&format!("{ROOT}/app-0.9.2/Namzu-app.exe"), "new");
    let mut host = Host::answering(SelfCheckRun::TimedOut);
    let err = health::check(&mut fs, &mut host, ROOT, "0.9.2", None, 10_000).unwrap_err();
    assert!(matches!(err, HealthError::NotStaged(_)));
    assert!(host.asked.is_empty());
    assert!(fs.exists(&format!("{ROOT}/app-0.9.2")));
}

#[test]
fn a_version_without_its_executable_fails_without_a_run() {
    let mut fs = MemFs::new()
        .text(&format!("{ROOT}/current.json"), &pointer("ok"))
        .text(&format!("{ROOT}/app-0.9.2/.ready"), "d");
    let mut host = Host::answering(SelfCheckRun::TimedOut);
    health::check(&mut fs, &mut host, ROOT, "0.9.2", None, 10_000).unwrap_err();
    assert!(host.asked.is_empty());
    assert!(!fs.exists(&format!("{ROOT}/app-0.9.2")));
}

// ---- cleanup --------------------------------------------------------------------------------

fn installed(state: &str) -> MemFs {
    MemFs::new()
        .text(&format!("{ROOT}/current.json"), &pointer(state))
        .text(&format!("{ROOT}/Namzu.exe"), "launcher")
        .text(&format!("{ROOT}/namzu-updater.exe"), "helper")
        .text(&format!("{ROOT}/app-0.9.1/Namzu-app.exe"), "a")
        .text(&format!("{ROOT}/app-0.9.0/Namzu-app.exe"), "b")
        .text(&format!("{ROOT}/app-0.8.0/Namzu-app.exe"), "c")
        .text(&format!("{ROOT}/failed/0.9.5/x.bin"), "x")
        .text(&format!("{ROOT}/staging/0.9.0.partial/x.bin"), "x")
        .text(&format!("{ROOT}/staging/0.9.3.partial/x.bin"), "x")
        .text(&format!("{ROOT}/logs/launcher.ndjson"), "{}")
        .text("/p/Namzu.old-0.8.0/Namzu.exe", "legacy")
        .text("/p/Namzu.swap-state.json", "{}")
}

#[test]
fn cleanup_removes_only_what_the_layout_does_not_keep() {
    let mut fs = installed("ok");
    let report = cleanup::run(&mut fs, ROOT);
    let mut removed = report.removed.clone();
    removed.sort();
    assert_eq!(
        removed,
        vec![
            "../Namzu.old-0.8.0",
            "../Namzu.swap-state.json",
            "app-0.8.0",
            "failed/0.9.5",
            "staging/0.9.0.partial",
        ]
    );
    for kept in [
        "current.json",
        "Namzu.exe",
        "namzu-updater.exe",
        "app-0.9.1/Namzu-app.exe",
        "app-0.9.0/Namzu-app.exe",
        "logs/launcher.ndjson",
        "staging/0.9.3.partial/x.bin",
    ] {
        assert!(fs.exists(&format!("{ROOT}/{kept}")), "{kept}");
    }
    assert!(report.skipped.is_empty());
    // A second run finds nothing to do.
    assert!(cleanup::run(&mut fs, ROOT).removed.is_empty());
}

#[test]
fn cleanup_declines_until_the_version_is_marked_good() {
    for state in ["trial", "failed"] {
        let mut fs = installed(state);
        let report = cleanup::run(&mut fs, ROOT);
        assert!(report.removed.is_empty(), "{state}");
        assert!(report.declined.is_some(), "{state}");
        assert!(fs.exists(&format!("{ROOT}/app-0.8.0/Namzu-app.exe")));
    }
}

#[test]
fn cleanup_declines_without_a_pointer_or_when_the_current_folder_is_gone() {
    let mut fs = MemFs::new().text(&format!("{ROOT}/app-0.8.0/x"), "x");
    assert!(cleanup::run(&mut fs, ROOT).declined.is_some());
    let mut fs = MemFs::new()
        .text(&format!("{ROOT}/current.json"), &pointer("ok"))
        .text(&format!("{ROOT}/app-0.8.0/x"), "x");
    let report = cleanup::run(&mut fs, ROOT);
    assert!(report.declined.is_some());
    assert!(fs.exists(&format!("{ROOT}/app-0.8.0/x")));
}

#[test]
fn cleanup_leaves_the_old_layout_alone_while_a_swap_is_in_progress() {
    let note = r#"{"phase":"swapping","version":"0.9.1","startedAt":1,"install":"/p/Namzu","oldDir":"/p/Namzu.old-0.9.1","stagedDir":"/p/Namzu.update-0.9.1"}"#;
    let mut fs = installed("ok").text("/p/Namzu.swap-state.json", note);
    let report = cleanup::run(&mut fs, ROOT);
    assert!(fs.exists("/p/Namzu.old-0.8.0/Namzu.exe"));
    assert!(fs.exists("/p/Namzu.swap-state.json"));
    assert!(report.removed.contains(&"app-0.8.0".to_string()));
}

// ---- the launcher replacing itself ----------------------------------------------------------

fn with_launcher(state: &str, version: &str) -> MemFs {
    let pointer = format!(r#"{{"current":"{version}","previous":"0.9.0","state":"{state}"}}"#);
    MemFs::new()
        .text(&format!("{ROOT}/current.json"), &pointer)
        .text(&format!("{ROOT}/Namzu.exe"), "launcher-1")
        .text(&format!("{ROOT}/app-{version}/Namzu.exe.new"), "launcher-2")
}

#[test]
fn the_launcher_is_replaced_and_the_old_one_kept_aside() {
    let mut fs = with_launcher("ok", "0.9.2");
    let got = launcher::update(&mut fs, &mut FakeClock::default(), ROOT, "0.9.2", "2").unwrap();
    assert_eq!(
        got,
        LauncherOutcome::Replaced {
            moved_to: format!("{ROOT}/Namzu.exe.old-1")
        }
    );
    assert_eq!(
        fs.read_to_string(&format!("{ROOT}/Namzu.exe")),
        Some("launcher-2".to_string())
    );
    assert_eq!(
        fs.read_to_string(&format!("{ROOT}/Namzu.exe.old-1")),
        Some("launcher-1".to_string())
    );
    // The package stays whole: its copy is not moved.
    assert!(fs.exists(&format!("{ROOT}/app-0.9.2/Namzu.exe.new")));
    assert!(!fs.exists(&format!("{ROOT}/Namzu.exe.next")));
    let pointer = layout::read_current(&fs, ROOT).unwrap();
    assert_eq!(pointer.launcher_version.as_deref(), Some("2"));
    // The same call again does nothing.
    assert_eq!(
        launcher::update(&mut fs, &mut FakeClock::default(), ROOT, "0.9.2", "2").unwrap(),
        LauncherOutcome::UpToDate
    );
}

#[test]
fn a_second_replacement_takes_the_next_aside_name() {
    let mut fs = with_launcher("ok", "0.9.2").text(&format!("{ROOT}/Namzu.exe.old-1"), "older");
    launcher::update(&mut fs, &mut FakeClock::default(), ROOT, "0.9.2", "3").unwrap();
    assert!(fs.exists(&format!("{ROOT}/Namzu.exe.old-2")));
    assert_eq!(
        fs.read_to_string(&format!("{ROOT}/Namzu.exe.old-1")),
        Some("older".to_string())
    );
}

#[test]
fn the_launcher_waits_for_the_version_to_be_good() {
    for (state, version) in [("trial", "0.9.2"), ("ok", "0.9.1")] {
        let mut fs = with_launcher(state, "0.9.2");
        let err =
            launcher::update(&mut fs, &mut FakeClock::default(), ROOT, version, "2").unwrap_err();
        assert!(
            matches!(err, LauncherError::NotGood(_)),
            "{state} {version}"
        );
        assert_eq!(
            fs.read_to_string(&format!("{ROOT}/Namzu.exe")),
            Some("launcher-1".to_string())
        );
    }
}

#[test]
fn a_package_without_a_new_launcher_changes_nothing() {
    let mut fs = MemFs::new()
        .text(
            &format!("{ROOT}/current.json"),
            r#"{"current":"0.9.2","state":"ok"}"#,
        )
        .text(&format!("{ROOT}/Namzu.exe"), "launcher-1");
    assert_eq!(
        launcher::update(&mut fs, &mut FakeClock::default(), ROOT, "0.9.2", "2").unwrap(),
        LauncherOutcome::Nothing
    );
}

#[test]
fn an_empty_new_launcher_is_refused() {
    let mut fs = with_launcher("ok", "0.9.2").text(&format!("{ROOT}/app-0.9.2/Namzu.exe.new"), "");
    assert_eq!(
        launcher::update(&mut fs, &mut FakeClock::default(), ROOT, "0.9.2", "2").unwrap_err(),
        LauncherError::Empty
    );
}

#[test]
fn a_launcher_that_cannot_be_renamed_aside_changes_nothing() {
    let mut fs = with_launcher("ok", "0.9.2").busy(&format!("{ROOT}/Namzu.exe"), ALWAYS);
    launcher::update(&mut fs, &mut FakeClock::default(), ROOT, "0.9.2", "2").unwrap_err();
    assert_eq!(
        fs.read_to_string(&format!("{ROOT}/Namzu.exe")),
        Some("launcher-1".to_string())
    );
    assert!(!fs.exists(&format!("{ROOT}/Namzu.exe.next")));
    assert_eq!(
        layout::read_current(&fs, ROOT).unwrap().launcher_version,
        None
    );
}

#[test]
fn a_run_killed_after_the_first_rename_is_finished_by_the_next_call() {
    // The launcher is aside and the new one is next to it, not yet in place.
    let mut fs = with_launcher("ok", "0.9.2");
    fs.rename(
        &format!("{ROOT}/Namzu.exe"),
        &format!("{ROOT}/Namzu.exe.old-1"),
    )
    .unwrap();
    fs.copy_file(
        &format!("{ROOT}/app-0.9.2/Namzu.exe.new"),
        &format!("{ROOT}/Namzu.exe.next"),
    )
    .unwrap();
    let got = launcher::update(&mut fs, &mut FakeClock::default(), ROOT, "0.9.2", "2").unwrap();
    assert_eq!(got, LauncherOutcome::Repaired("finished"));
    assert_eq!(
        fs.read_to_string(&format!("{ROOT}/Namzu.exe")),
        Some("launcher-2".to_string())
    );
}

#[test]
fn a_run_killed_before_the_copy_is_undone_by_the_next_call() {
    let mut fs = with_launcher("ok", "0.9.2");
    fs.rename(
        &format!("{ROOT}/Namzu.exe"),
        &format!("{ROOT}/Namzu.exe.old-1"),
    )
    .unwrap();
    let got = launcher::update(&mut fs, &mut FakeClock::default(), ROOT, "0.9.2", "2").unwrap();
    assert_eq!(got, LauncherOutcome::Repaired("restored"));
    assert_eq!(
        fs.read_to_string(&format!("{ROOT}/Namzu.exe")),
        Some("launcher-1".to_string())
    );
}

#[test]
fn a_pointer_written_by_the_launcher_keeps_what_the_helper_does_not_know() {
    let mut fs = MemFs::new()
        .text(
            &format!("{ROOT}/current.json"),
            r#"{"current":"0.9.2","state":"ok","launcherCrashes":2}"#,
        )
        .text(&format!("{ROOT}/Namzu.exe"), "launcher-1")
        .text(&format!("{ROOT}/app-0.9.2/Namzu.exe.new"), "launcher-2");
    launcher::update(&mut fs, &mut FakeClock::default(), ROOT, "0.9.2", "2").unwrap();
    let back = fs.read_to_string(&format!("{ROOT}/current.json")).unwrap();
    let value: serde_json::Value = serde_json::from_str(&back).unwrap();
    assert_eq!(value["launcherCrashes"], 2);
    assert_eq!(value["launcherVersion"], "2");
    let _: Current = Current::from_json(&back).unwrap();
}

#[test]
fn the_running_or_previous_version_is_never_staged_over() {
    let (tree, _) = package("0.9.1", &files());
    let current = Current {
        current: "0.9.2".to_string(),
        previous: Some("0.9.1".to_string()),
        state: TrialState::Ok,
        trial_since: None,
        failed: Vec::new(),
        launcher_version: None,
        extra: Default::default(),
    };
    let mut fs = MemFs::new().text("/p/dl/Namzu-0.9.2.zip", "zip");
    layout::write_current(&mut fs, ROOT, &current).unwrap();
    let mut unpacker = Fake {
        tree,
        fail: None,
        calls: 0,
    };
    for version in ["0.9.2", "0.9.1"] {
        let err = stage::stage(
            &mut fs,
            &mut FakeClock::default(),
            &mut unpacker,
            &request(version, None),
        )
        .unwrap_err();
        assert!(matches!(err, StageError::BadPaths(_)), "{version}");
    }
    assert_eq!(unpacker.calls, 0);
}
