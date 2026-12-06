//! The command line of the layout commands. The swap's own line is held by `args.json`.

use namzu_updater_core::args::{self, ArgsError, Command, capabilities_text};

fn line(parts: &[&str]) -> Vec<String> {
    parts.iter().map(|s| s.to_string()).collect()
}

const DIGEST: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

#[test]
fn stage_reads_its_flags_in_any_order() {
    let sha512 = "a".repeat(128);
    let got = args::parse(&line(&[
        "--stage",
        "--version",
        "0.9.2",
        "--archive",
        "C:\\Users\\Şule Öz\\Namzu-0.9.2.zip",
        "--install",
        "C:\\Users\\Şule Öz\\Programs\\Namzu",
        "--manifest-digest",
        &DIGEST.to_uppercase(),
        "--archive-sha512",
        &sha512,
    ]))
    .unwrap();
    let Command::Stage(a) = got else {
        panic!("not a stage")
    };
    assert_eq!(a.version, "0.9.2");
    assert_eq!(a.archive, "C:\\Users\\Şule Öz\\Namzu-0.9.2.zip");
    assert_eq!(a.manifest_digest.as_deref(), Some(DIGEST));
    assert_eq!(a.archive_sha512.as_deref(), Some(sha512.as_str()));
}

#[test]
fn stage_needs_an_install_a_version_and_an_archive() {
    for (missing, parts) in [
        (
            "--install",
            vec!["--stage", "--version", "1", "--archive", "a"],
        ),
        (
            "--version",
            vec!["--stage", "--install", "/r", "--archive", "a"],
        ),
        (
            "--archive",
            vec!["--stage", "--install", "/r", "--version", "1"],
        ),
    ] {
        assert_eq!(
            args::parse(&line(&parts)).unwrap_err(),
            ArgsError::Missing(missing)
        );
    }
}

#[test]
fn a_digest_that_is_not_hex_of_the_right_length_is_refused() {
    for bad in ["abc", &"g".repeat(64), &"a".repeat(63)] {
        assert!(
            args::parse(&line(&[
                "--stage",
                "--install",
                "/r",
                "--version",
                "1",
                "--archive",
                "a",
                "--manifest-digest",
                bad
            ]))
            .is_err(),
            "{bad}"
        );
    }
}

#[test]
fn health_takes_a_timeout_and_an_engine_range() {
    let got = args::parse(&line(&[
        "--health",
        "--install",
        "/r",
        "--version",
        "1.0.0",
        "--timeout-ms",
        "5000",
        "--engine-protocol",
        "2-4",
    ]))
    .unwrap();
    let Command::Health(a) = got else {
        panic!("not a health")
    };
    assert_eq!(a.timeout_ms, Some(5000));
    assert_eq!(a.engine_protocol, Some((2, 4)));
    for bad in ["4-2", "x-2", "3", "1-"] {
        assert!(
            args::parse(&line(&[
                "--health",
                "--install",
                "/r",
                "--version",
                "1",
                "--engine-protocol",
                bad
            ]))
            .is_err(),
            "{bad}"
        );
    }
}

#[test]
fn a_flag_of_another_command_is_refused() {
    assert_eq!(
        args::parse(&line(&[
            "--health",
            "--install",
            "/r",
            "--version",
            "1",
            "--archive",
            "a"
        ]))
        .unwrap_err(),
        ArgsError::Unknown("--archive".to_string())
    );
    assert_eq!(
        args::parse(&line(&["--cleanup", "--install", "/r", "--version", "1"])).unwrap_err(),
        ArgsError::Unknown("--version".to_string())
    );
}

#[test]
fn prepare_carries_both_halves() {
    let got = args::parse(&line(&[
        "--prepare",
        "--install",
        "/r",
        "--version",
        "1.0.0",
        "--archive",
        "/dl/a.zip",
        "--timeout-ms",
        "9000",
    ]))
    .unwrap();
    let Command::Prepare { stage, health } = got else {
        panic!("not a prepare")
    };
    assert_eq!(stage.archive, "/dl/a.zip");
    assert_eq!(health.timeout_ms, Some(9000));
    assert_eq!(health.version, "1.0.0");
}

#[test]
fn cleanup_and_the_launcher_update() {
    assert_eq!(
        args::parse(&line(&["--cleanup", "--install", "/r"])).unwrap(),
        Command::Cleanup {
            install: "/r".to_string()
        }
    );
    assert_eq!(
        args::parse(&line(&[
            "--update-launcher",
            "--install",
            "/r",
            "--version",
            "1.0.0",
            "--launcher-version",
            "3"
        ]))
        .unwrap(),
        Command::UpdateLauncher {
            install: "/r".to_string(),
            version: "1.0.0".to_string(),
            launcher_version: "3".to_string()
        }
    );
    assert_eq!(
        args::parse(&line(&[
            "--update-launcher",
            "--install",
            "/r",
            "--version",
            "1"
        ]))
        .unwrap_err(),
        ArgsError::Missing("--launcher-version")
    );
}

#[test]
fn the_capabilities_text_names_the_layout_protocol_and_every_command() {
    let text = capabilities_text();
    assert_eq!(text.lines().next(), Some("layout/1"));
    for flag in [
        "--stage",
        "--health",
        "--prepare",
        "--cleanup",
        "--update-launcher",
        "--record-version",
    ] {
        assert!(text.contains(flag), "{flag}");
    }
    assert_eq!(
        args::parse(&line(&["--capabilities"])).unwrap(),
        Command::Capabilities
    );
}

#[test]
fn the_swap_line_is_unchanged() {
    // `--selftest` still answers the swap protocol, and the layout text is a different command.
    assert!(!namzu_updater_core::protocol::selftest_text().contains("layout"));
}

#[test]
fn record_version_takes_an_install_and_a_version_and_nothing_else() {
    assert_eq!(
        args::parse(&line(&[
            "--record-version",
            "--install",
            "/p/Namzu",
            "--version",
            "1.2.3"
        ]))
        .unwrap(),
        Command::RecordVersion {
            install: "/p/Namzu".into(),
            version: "1.2.3".into()
        }
    );
    assert!(args::parse(&line(&["--record-version", "--install", "/p/Namzu"])).is_err());
    assert!(
        args::parse(&line(&[
            "--record-version",
            "--install",
            "/p/Namzu",
            "--version",
            "1.2.3",
            "--archive",
            "x"
        ]))
        .is_err()
    );
}
