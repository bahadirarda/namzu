//! The vectors of the versioned layout in `conformance/namzu-updater/`: `layout`, `manifest`,
//! `cleanup` and `health`. Written by hand (the digest in them is computed by an independent
//! implementation), read here and by the Desktop updater's own tests.

use namzu_updater_core::cleanup::{self, Listing};
use namzu_updater_core::fs::MemFs;
use namzu_updater_core::health::{self, ProtocolRange, SelfCheckRun};
use namzu_updater_core::layout::{self, Current};
use namzu_updater_core::manifest::{self, Manifest};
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
fn layout_names() {
    for case in load("layout")["names"].as_array().unwrap() {
        let (root, version) = (s(&case["root"]), s(&case["version"]));
        assert_eq!(layout::app_dir(root, version), s(&case["appDir"]));
        assert_eq!(layout::partial_dir(root, version), s(&case["partialDir"]));
        assert_eq!(layout::ready_path(root, version), s(&case["ready"]));
        assert_eq!(layout::failed_root(root), s(&case["failedRoot"]));
        assert_eq!(layout::current_path(root), s(&case["current"]));
    }
}

#[test]
fn current_json_shapes() {
    for case in load("layout")["current"].as_array().unwrap() {
        let name = s(&case["name"]);
        let text = case["text"].to_string();
        let got = Current::from_json(&text);
        if !case["ok"].as_bool().unwrap() {
            assert!(got.is_none(), "{name}");
            continue;
        }
        let current = got.unwrap_or_else(|| panic!("{name}: not read"));
        for (v, want) in case["keeps"].as_object().unwrap() {
            assert_eq!(
                current.keeps(v),
                want.as_bool().unwrap(),
                "{name} keeps {v}"
            );
        }
        for (v, want) in case["hasFailed"].as_object().unwrap() {
            assert_eq!(
                current.has_failed(v),
                want.as_bool().unwrap(),
                "{name} failed {v}"
            );
        }
        let back: Value = serde_json::from_str(&current.to_json()).unwrap();
        for key in case
            .get("extra")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            assert_eq!(
                back[s(key)],
                case["text"][s(key)],
                "{name}: {} kept",
                s(key)
            );
        }
        assert_eq!(back["current"], case["text"]["current"], "{name}");
    }
}

#[test]
fn safe_relative_vectors() {
    for case in load("manifest")["safeRelative"].as_array().unwrap() {
        let path = s(&case["path"]);
        let want = case["ok"].as_str();
        assert_eq!(manifest::safe_relative(path).as_deref(), want, "{path:?}");
    }
}

fn manifest_text(case: &Value) -> String {
    match case.get("text") {
        Some(t) => s(t).to_string(),
        None => case["manifest"].to_string(),
    }
}

#[test]
fn manifest_parse_vectors() {
    for case in load("manifest")["parse"].as_array().unwrap() {
        let name = s(&case["name"]);
        let got = Manifest::parse(&manifest_text(case));
        match case["error"].as_str() {
            Some(code) => assert_eq!(got.unwrap_err().code(), code, "{name}"),
            None => {
                let parsed = got.unwrap_or_else(|e| panic!("{name}: {e}"));
                assert_eq!(parsed.digest(), s(&case["digest"]), "{name}");
            }
        }
    }
}

#[test]
fn manifest_tree_vectors() {
    for case in load("manifest")["trees"].as_array().unwrap() {
        let name = s(&case["name"]);
        let version = s(&case["version"]);
        let mut fs = MemFs::new().dir("/r/tree");
        for (path, text) in case["tree"].as_object().unwrap() {
            fs = fs.text(&format!("/r/tree/{path}"), s(text));
        }
        fs = fs.text("/r/tree/manifest.json", &case["manifest"].to_string());
        let expected = match s(&case["expectedDigest"]) {
            "none" => None,
            "right" => Some(s(&case["digest"]).to_string()),
            _ => Some("0".repeat(64)),
        };
        let got = manifest::check_dir(&fs, "/r/tree", version, expected.as_deref());
        match case["error"].as_str() {
            Some(code) => assert_eq!(got.unwrap_err().code(), code, "{name}"),
            None => assert_eq!(
                got.unwrap_or_else(|e| panic!("{name}: {e}")).digest(),
                s(&case["digest"]),
                "{name}"
            ),
        }
    }
}

fn strings(v: &Value) -> Vec<String> {
    v.as_array()
        .unwrap()
        .iter()
        .map(|x| s(x).to_string())
        .collect()
}

#[test]
fn cleanup_vectors() {
    for case in load("cleanup")["cases"].as_array().unwrap() {
        let name = s(&case["name"]);
        let current = Current::from_json(&case["current"].to_string()).unwrap();
        let l = &case["listing"];
        let listing = Listing {
            root_name: s(&l["rootName"]).to_string(),
            root: strings(&l["root"]),
            staging: strings(&l["staging"]),
            failed: strings(&l["failed"]),
            beside: strings(&l["beside"]),
        };
        let mut got: Vec<String> = cleanup::plan(&listing, &current, false)
            .iter()
            .map(|p| p.label())
            .collect();
        let mut want = strings(&case["delete"]);
        got.sort();
        want.sort();
        assert_eq!(got, want, "{name}");
    }
}

#[test]
fn health_answer_vectors() {
    for case in load("health")["answers"].as_array().unwrap() {
        let name = s(&case["name"]);
        let got = health::parse_answer(s(&case["text"]), s(&case["version"]));
        match case["error"].as_str() {
            Some(code) => assert_eq!(got.unwrap_err().code(), code, "{name}"),
            None => assert_eq!(
                u64::from(
                    got.unwrap_or_else(|e| panic!("{name}: {e}"))
                        .engine_protocol
                ),
                case["engineProtocol"].as_u64().unwrap(),
                "{name}"
            ),
        }
    }
}

#[test]
fn health_judge_vectors() {
    for case in load("health")["judge"].as_array().unwrap() {
        let name = s(&case["name"]);
        let run = &case["run"];
        let run = if run.get("timedOut").is_some() {
            SelfCheckRun::TimedOut
        } else if let Some(why) = run.get("spawnFailed") {
            SelfCheckRun::SpawnFailed(s(why).to_string())
        } else {
            SelfCheckRun::Exited {
                code: run["exited"].as_i64().unwrap() as i32,
                stdout: s(&run["stdout"]).to_string(),
            }
        };
        let accepted = case["accepted"].as_array().map(|a| ProtocolRange {
            min: a[0].as_u64().unwrap() as u32,
            max: a[1].as_u64().unwrap() as u32,
        });
        let got = health::judge(run, s(&case["version"]), accepted);
        match case["error"].as_str() {
            Some(code) => assert_eq!(got.unwrap_err().code(), code, "{name}"),
            None => assert_eq!(
                u64::from(
                    got.unwrap_or_else(|e| panic!("{name}: {e}"))
                        .engine_protocol
                ),
                case["engineProtocol"].as_u64().unwrap(),
                "{name}"
            ),
        }
    }
}
