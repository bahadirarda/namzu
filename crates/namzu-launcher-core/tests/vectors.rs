//! The shared vectors in `conformance/namzu-updater/launcher-*.json`: the same files the
//! TypeScript updater is held to.

use std::collections::BTreeMap;

use namzu_launcher_core::args::{self, Command};
use namzu_launcher_core::cleanup::{self, Base, Listing};
use namzu_launcher_core::current::CurrentFile;
use namzu_launcher_core::machine::{self, Policy, Seen};
use namzu_launcher_core::manifest::{self, Manifest, Tree};
use namzu_launcher_core::sha256::sha256_hex;
use serde_json::Value;

fn load(name: &str) -> Value {
    let path = format!(
        "{}/../../conformance/namzu-updater/{name}.json",
        env!("CARGO_MANIFEST_DIR")
    );
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"));
    serde_json::from_str(&text).unwrap_or_else(|e| panic!("{path}: {e}"))
}

fn s(v: &Value) -> &str {
    v.as_str().expect("a string")
}

fn list<'a>(v: &'a Value, key: &str) -> &'a [Value] {
    v[key]
        .as_array()
        .unwrap_or_else(|| panic!("{key} is a list"))
}

fn strings(v: &Value) -> Vec<String> {
    v.as_array()
        .expect("a list")
        .iter()
        .map(|x| s(x).to_string())
        .collect()
}

fn file(v: &Value) -> CurrentFile {
    CurrentFile::parse(&v.to_string()).unwrap_or_else(|e| panic!("{v}: {e}"))
}

#[test]
fn current_file_vectors() {
    let v = load("launcher-current");
    for case in list(&v, "valid") {
        let name = s(&case["name"]);
        let parsed = file(&case["input"]);
        let written: Value = serde_json::from_str(&parsed.to_json()).unwrap();
        assert_eq!(written, case["canonical"], "{name}");
        assert_eq!(file(&written), parsed, "{name}: reads back as it was");
    }
    for text in list(&v, "invalid") {
        assert!(CurrentFile::parse(s(text)).is_err(), "{text}");
    }
}

#[test]
fn transition_vectors() {
    let v = load("launcher-transitions");
    let policy = Policy {
        trial_window_ms: v["policy"]["trialWindowMs"].as_u64().unwrap(),
        crash_limit: v["policy"]["crashLimit"].as_u64().unwrap() as u32,
    };
    assert_eq!(
        policy,
        Policy::default(),
        "the vectors and the defaults agree"
    );
    for case in list(&v, "transitions") {
        let name = s(&case["name"]);
        let seen = Seen {
            now: case["now"].as_u64().unwrap(),
            running: strings(&case["running"]),
            present: strings(&case["present"]),
            ready: strings(&case["ready"]),
        };
        let got = machine::decide(&file(&case["file"]), &seen, &policy);
        if let Some(error) = case.get("error") {
            assert_eq!(s(error), "nothing-to-start", "{name}");
            assert_eq!(got, Err(machine::DecideError::NothingToStart), "{name}");
            continue;
        }
        let got = got.unwrap_or_else(|e| panic!("{name}: {e}"));
        assert_eq!(got.start, s(&case["start"]), "{name}: start");
        assert_eq!(got.why.word(), s(&case["why"]), "{name}: why");
        assert_eq!(got.file, file(&case["file_after"]), "{name}: file");
    }
    for case in list(&v, "mark_good") {
        let name = s(&case["name"]);
        let got = machine::mark_good(&file(&case["file"]), s(&case["version"]));
        match &case["file_after"] {
            Value::Null => assert!(got.is_none(), "{name}"),
            want => assert_eq!(got, Some(file(want)), "{name}"),
        }
    }
    for case in list(&v, "quit_clean") {
        let name = s(&case["name"]);
        let got = machine::quit_clean(&file(&case["file"]), s(&case["version"]));
        match &case["file_after"] {
            Value::Null => assert!(got.is_none(), "{name}"),
            want => assert_eq!(got, Some(file(want)), "{name}"),
        }
    }
    for case in list(&v, "recover") {
        let name = s(&case["name"]);
        let got = machine::recover(&strings(&case["present"])).map(|f| f.current);
        assert_eq!(got.as_deref(), case["current"].as_str(), "{name}");
    }
}

#[test]
fn cleanup_vectors() {
    let v = load("launcher-cleanup");
    for case in list(&v, "cases") {
        let name = s(&case["name"]);
        let l = &case["listing"];
        let listing = Listing {
            install: strings(&l["install"]),
            staging: strings(&l["staging"]),
            failed_dir: strings(&l["failedDir"]),
            beside: strings(&l["beside"]),
            install_name: s(&l["installName"]).to_string(),
            app_running: l["appRunning"].as_bool().unwrap(),
            swap_note_settled: l["swapNoteSettled"].as_bool().unwrap(),
        };
        let got: Vec<(String, String, bool)> = cleanup::select(&file(&case["file"]), &listing)
            .into_iter()
            .map(|d| {
                let base = match d.base {
                    Base::Install => "install",
                    Base::Staging => "staging",
                    Base::FailedDir => "failedDir",
                    Base::Beside => "beside",
                };
                (base.to_string(), d.name, d.file)
            })
            .collect();
        let want: Vec<(String, String, bool)> = list(case, "doomed")
            .iter()
            .map(|d| {
                (
                    s(&d["base"]).to_string(),
                    s(&d["name"]).to_string(),
                    d["file"].as_bool().unwrap(),
                )
            })
            .collect();
        assert_eq!(got, want, "{name}");
        for (_, n, _) in &got {
            assert!(cleanup::is_single_name(n), "{name}: {n}");
        }
    }
}

#[test]
fn args_vectors() {
    let v = load("launcher-args");
    for case in list(&v, "cases") {
        let argv = strings(&case["argv"]);
        let got = args::parse(&argv);
        if case.get("error").is_some() {
            assert!(got.is_err(), "{argv:?}");
            continue;
        }
        let want = &case["command"];
        let got = got.unwrap_or_else(|e| panic!("{argv:?}: {e}"));
        match (got, want) {
            (Command::Selftest, Value::String(w)) => assert_eq!(w, "selftest"),
            (Command::MarkGood { version }, w) => assert_eq!(version, s(&w["markGood"])),
            (Command::QuitClean { version }, w) => assert_eq!(version, s(&w["quitClean"])),
            (Command::Daemon { pass }, w) => assert_eq!(pass, strings(&w["daemon"]["pass"])),
            (Command::Run { wait_pid, pass }, w) => {
                assert_eq!(
                    wait_pid.map(u64::from),
                    w["run"]["waitPid"].as_u64(),
                    "{argv:?}"
                );
                assert_eq!(pass, strings(&w["run"]["pass"]), "{argv:?}");
            }
            (other, w) => panic!("{argv:?}: {other:?} against {w}"),
        }
    }
}

/// A folder in memory. Names are found without regard to case, as on a Windows disk.
struct MemTree(BTreeMap<String, Vec<u8>>);

impl MemTree {
    fn get(&self, path: &str) -> Option<&Vec<u8>> {
        self.0
            .iter()
            .find(|(k, _)| k.to_lowercase() == path.to_lowercase())
            .map(|(_, v)| v)
    }
}

impl Tree for MemTree {
    fn files(&self) -> Vec<String> {
        self.0.keys().cloned().collect()
    }
    fn size(&self, path: &str) -> Option<u64> {
        self.get(path).map(|b| b.len() as u64)
    }
    fn sha256(&self, path: &str) -> Result<String, String> {
        self.get(path)
            .map(|b| sha256_hex(b))
            .ok_or_else(|| "gone".to_string())
    }
}

#[test]
fn manifest_vectors() {
    let v = load("launcher-manifest");
    for case in list(&v, "digests") {
        assert_eq!(sha256_hex(s(&case["text"]).as_bytes()), s(&case["sha256"]));
        assert_eq!(manifest::digest(s(&case["text"])), s(&case["sha256"]));
    }
    for m in list(&v, "parse_ok") {
        Manifest::parse(&m.to_string()).unwrap_or_else(|e| panic!("{m}: {e}"));
    }
    for text in list(&v, "parse_bad") {
        assert!(Manifest::parse(s(text)).is_err(), "{text}");
    }
    for case in list(&v, "verify") {
        let name = s(&case["name"]);
        let m = Manifest::parse(&case["manifest"].to_string()).unwrap();
        let tree = MemTree(
            case["tree"]
                .as_object()
                .unwrap()
                .iter()
                .map(|(k, t)| (k.clone(), s(t).as_bytes().to_vec()))
                .collect(),
        );
        let got: Vec<String> = manifest::verify(&m, &tree)
            .iter()
            .map(|p| p.code())
            .collect();
        assert_eq!(got, strings(&case["problems"]), "{name}");
    }
    for case in list(&v, "ready") {
        assert_eq!(
            manifest::ready_matches(s(&case["ready"]), s(&case["manifest"])),
            case["matches"].as_bool().unwrap(),
            "{case}"
        );
    }
}
