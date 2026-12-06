//! The shared vectors in `conformance/namzu-updater/`: the same files the
//! TypeScript side of the app is held to.

use namzu_updater_core::args::{self, ArgsError};
use namzu_updater_core::fs::{FakeClock, Fs, MemFs};
use namzu_updater_core::message::{self, Failure};
use namzu_updater_core::paths::PathError;
use namzu_updater_core::plan::SwapPlan;
use namzu_updater_core::state::{Phase, State};
use namzu_updater_core::swap;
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

#[test]
fn plan_vectors() {
    let v = load("plan");
    for case in v["cases"].as_array().unwrap() {
        let name = s(&case["name"]);
        let got = SwapPlan::new(s(&case["install"]), s(&case["staged"]), s(&case["version"]));
        if let Some(error) = case.get("error") {
            let want = match s(error) {
                "same" => PathError::Same,
                "nested" => PathError::Nested,
                "cross-volume" => PathError::CrossVolume,
                "not-absolute" => PathError::NotAbsolute(String::new()),
                "bad-version" => PathError::BadVersion(String::new()),
                other => panic!("{name}: unknown error {other}"),
            };
            let err = got.expect_err(name);
            assert_eq!(
                std::mem::discriminant(&err),
                std::mem::discriminant(&want),
                "{name}: {err}"
            );
        } else {
            let plan = got.unwrap_or_else(|e| panic!("{name}: {e}"));
            assert_eq!(plan.old, s(&case["plan"]["old"]), "{name}");
            assert_eq!(plan.failed, s(&case["plan"]["failed"]), "{name}");
            assert_eq!(plan.state_file, s(&case["plan"]["state"]), "{name}");
            let steps: Vec<&str> = plan.steps().iter().map(|st| st.name()).collect();
            let want: Vec<&str> = v["steps"].as_array().unwrap().iter().map(s).collect();
            assert_eq!(steps, want, "{name}");
        }
    }
}

fn argv(v: &Value) -> Vec<String> {
    v.as_array()
        .unwrap()
        .iter()
        .map(|x| s(x).to_string())
        .collect()
}

#[test]
fn args_vectors() {
    let v = load("args");
    for case in v["cases"].as_array().unwrap() {
        let name = s(&case["name"]);
        let line = argv(&case["argv"]);
        let parsed = args::parse(&line).unwrap_or_else(|e| panic!("{name}: {e}"));
        let json = serde_json::to_value(&parsed).unwrap();
        assert_eq!(json, case["command"], "{name}");
        if let args::Command::Update(update) = &parsed {
            assert_eq!(
                args::build_update(update),
                line,
                "{name}: the line the app builds"
            );
        }
    }
    for case in v["refused"].as_array().unwrap() {
        let err = args::parse(&argv(&case["argv"])).expect_err("refused");
        let kind = match err {
            ArgsError::Empty => "empty",
            ArgsError::Missing(_) => "missing",
            ArgsError::Unknown(_) => "unknown",
            ArgsError::NotANumber(_) => "not-a-number",
            ArgsError::UnsupportedProtocol(_) => "unsupported-protocol",
        };
        assert_eq!(kind, s(&case["error"]), "{:?}", case["argv"]);
    }
}

#[test]
fn protocol_vectors() {
    use namzu_updater_core::protocol::{Helper, parse_selftest, speaks};
    let v = load("protocol");
    for case in v["cases"].as_array().unwrap() {
        let name = s(&case["name"]);
        let got = parse_selftest(s(&case["output"]));
        let want = case["helper"].as_object().map(|h| Helper {
            current: h["current"].as_u64().unwrap() as u32,
            min: h["min"].as_u64().unwrap() as u32,
            max: h["max"].as_u64().unwrap() as u32,
        });
        assert_eq!(got, want, "{name}");
        let app = case["app"].as_u64().unwrap() as u32;
        assert_eq!(
            got.is_some_and(|h| speaks(&h, app)),
            case["speaks"] == true,
            "{name}"
        );
    }
}

fn failure(case: &Value) -> Failure {
    match s(&case["failure"]) {
        "staged-incomplete" => Failure::StagedIncomplete("x".into()),
        "bad-paths" => Failure::BadPaths("x".into()),
        "process-wont-exit" => Failure::ProcessWontExit(s(&case["name"]).to_string()),
        "move-aside-failed" => Failure::MoveAsideFailed,
        "put-in-place-failed" => Failure::PutInPlaceFailed,
        "verify-failed" => Failure::VerifyFailed("x".into()),
        "new-app-died" => Failure::NewAppDied,
        "manual-required" => Failure::ManualRequired("x".into()),
        other => panic!("unknown failure {other}"),
    }
}

#[test]
fn result_vectors() {
    let v = load("result");
    for case in v["failures"].as_array().unwrap() {
        let file = failure(case).result("0.9.1");
        let json = serde_json::to_value(&file).unwrap();
        assert_eq!(json["kind"], case["kind"], "{}", case["failure"]);
        assert_eq!(json["message"], case["message"], "{}", case["failure"]);
        assert_eq!(json["version"], "0.9.1");
    }
    for case in v["recovered"].as_array().unwrap() {
        let file = match s(&case["which"]) {
            "restored" => message::restored("0.9.1"),
            _ => message::finished("0.9.1"),
        };
        let json = serde_json::to_value(&file).unwrap();
        assert_eq!(json["kind"], case["kind"]);
        assert_eq!(json["message"], case["message"]);
    }
    // What the helper writes is what the app reads back.
    for case in v["files"].as_array().unwrap() {
        let parsed: Option<message::ResultFile> = serde_json::from_str(s(&case["text"])).ok();
        let shown = parsed.map(|f| serde_json::to_value(f).unwrap());
        match (&case["shown"], shown) {
            (Value::Null, None) => {}
            (want, Some(got)) => assert_eq!(want, &got, "{}", case["name"]),
            (want, got) => panic!("{}: wanted {want}, got {got:?}", case["name"]),
        }
    }
}

#[test]
fn recover_vectors() {
    let v = load("recover");
    for case in v["cases"].as_array().unwrap() {
        let name = s(&case["name"]);
        let st = &case["state"];
        let state = State {
            phase: serde_json::from_value(st["phase"].clone()).unwrap(),
            version: s(&st["version"]).to_string(),
            started_at: 1,
            install: s(&st["install"]).to_string(),
            old_dir: s(&st["oldDir"]).to_string(),
            staged_dir: s(&st["stagedDir"]).to_string(),
        };
        let mut fs = MemFs::new();
        for dir in case["fs"]["apps"].as_array().unwrap() {
            fs = fs.app(s(dir));
        }
        for dir in case["fs"]["bare"].as_array().unwrap() {
            fs = fs.dir(s(dir));
        }
        for dir in case["fs"]["broken"].as_array().unwrap() {
            fs = fs
                .dir(s(dir))
                .file(&format!("{}/Namzu.exe", s(dir)), 0)
                .file(&format!("{}/resources/app.asar", s(dir)), 5);
        }
        let note = format!("{}.swap-state.json", state.install);
        fs = fs.text(&note, &state.to_json());
        let mut clock = FakeClock::default();
        let got = swap::recover(&mut fs, &mut clock, &state.install);
        let want = &case["expect"];
        let recovery = serde_json::to_value(got.recovery).unwrap();
        assert_eq!(recovery, want["recovery"], "{name}");
        let kind = got
            .result
            .as_ref()
            .map(|r| serde_json::to_value(r.kind).unwrap())
            .unwrap_or(Value::Null);
        assert_eq!(kind, want["result"], "{name}");
        let renames: Vec<Value> = fs
            .rename_log
            .iter()
            .map(|(a, b)| Value::from(vec![a.as_str(), b.as_str()]))
            .collect();
        assert_eq!(Value::from(renames), want["renames"], "{name}");
        let after = swap_phase(&fs, &note);
        assert_eq!(after, s(&want["phaseAfter"]), "{name}");
    }
}

fn swap_phase(fs: &MemFs, note: &str) -> String {
    let state: State = State::from_json(&fs.read_to_string(note).unwrap()).unwrap();
    match state.phase {
        Phase::Swapping => "swapping",
        Phase::Done => "done",
        Phase::RolledBack => "rolled-back",
    }
    .to_string()
}
