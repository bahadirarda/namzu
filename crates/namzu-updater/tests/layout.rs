//! The layout commands of the built executable over real folders and real archives: a zip and a
//! `.tar.zst` unpacked, an archive that tries to leave its folder, the hash of the archive, the
//! health check against a small script standing in for the app, the cleanup and the launcher
//! update. The folders are temporary and go away with the test.

use std::io::Write;
use std::path::Path;
use std::process::Command;

use sha2::{Digest, Sha256, Sha512};

fn exe() -> Command {
    Command::new(env!("CARGO_BIN_EXE_namzu-updater"))
}

fn run(args: &[&str]) -> (i32, serde_json::Value) {
    let out = exe().args(args).output().unwrap();
    let text = String::from_utf8_lossy(&out.stdout).to_string();
    let value = serde_json::from_str(text.lines().next().unwrap_or("null")).unwrap_or_default();
    (out.status.code().unwrap_or(-1), value)
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn manifest_for(version: &str, files: &[(&str, &[u8])]) -> (String, String) {
    let list: Vec<serde_json::Value> = files
        .iter()
        .map(|(p, b)| {
            serde_json::json!({"path": p, "size": b.len(), "sha256": hex(&Sha256::digest(b))})
        })
        .collect();
    let text = serde_json::json!({"version": version, "files": list}).to_string();
    let manifest = namzu_updater_core::manifest::Manifest::parse(&text).unwrap();
    (text, manifest.digest())
}

fn package_files() -> Vec<(&'static str, &'static [u8])> {
    vec![
        (
            "Namzu-app.exe",
            b"#!/bin/sh\necho namzu-app/0.9.2\necho engine-protocol 3\n",
        ),
        ("resources/app.asar", b"asar bytes"),
        ("Namzu.exe.new", b"the next launcher"),
    ]
}

fn write_zip(
    path: &Path,
    version: &str,
    files: &[(&str, &[u8])],
    extra: &[(&str, &[u8])],
) -> String {
    let (manifest, digest) = manifest_for(version, files);
    let file = std::fs::File::create(path).unwrap();
    let mut zip = zip::ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .unix_permissions(0o755);
    for (name, bytes) in files.iter().chain(extra.iter()) {
        zip.start_file(*name, options).unwrap();
        zip.write_all(bytes).unwrap();
    }
    zip.start_file("manifest.json", options).unwrap();
    zip.write_all(manifest.as_bytes()).unwrap();
    zip.finish().unwrap();
    digest
}

/// A zstd frame made of raw blocks: valid, uncompressed, enough to prove the reader.
fn zstd_raw(data: &[u8]) -> Vec<u8> {
    let mut out = vec![0x28, 0xB5, 0x2F, 0xFD, 0xA0];
    out.extend_from_slice(&(data.len() as u32).to_le_bytes());
    let chunks: Vec<&[u8]> = if data.is_empty() {
        vec![&[]]
    } else {
        data.chunks(100_000).collect()
    };
    for (i, chunk) in chunks.iter().enumerate() {
        let last = u32::from(i + 1 == chunks.len());
        let header = last | ((chunk.len() as u32) << 3);
        out.extend_from_slice(&header.to_le_bytes()[..3]);
        out.extend_from_slice(chunk);
    }
    out
}

fn write_tar_zst(path: &Path, version: &str, files: &[(&str, &[u8])]) -> String {
    let (manifest, digest) = manifest_for(version, files);
    let mut tar = tar::Builder::new(Vec::new());
    for (name, bytes) in files
        .iter()
        .copied()
        .chain([("manifest.json", manifest.as_bytes())])
    {
        let mut header = tar::Header::new_gnu();
        header.set_size(bytes.len() as u64);
        header.set_mode(0o644);
        header.set_cksum();
        tar.append_data(&mut header, name, bytes).unwrap();
    }
    std::fs::write(path, zstd_raw(&tar.into_inner().unwrap())).unwrap();
    digest
}

fn root(dir: &tempfile::TempDir) -> String {
    let r = dir.path().join("Programs").join("Namzu Şule");
    std::fs::create_dir_all(&r).unwrap();
    r.to_string_lossy().to_string()
}

#[test]
fn a_zip_is_staged_and_marked() {
    let dir = tempfile::tempdir().unwrap();
    let root = root(&dir);
    let zip = dir.path().join("Namzu-0.9.2.zip");
    let digest = write_zip(&zip, "0.9.2", &package_files(), &[]);
    let sha512 = hex(&Sha512::digest(std::fs::read(&zip).unwrap()));
    let (code, said) = run(&[
        "--stage",
        "--install",
        &root,
        "--version",
        "0.9.2",
        "--archive",
        &zip.to_string_lossy(),
        "--manifest-digest",
        &digest,
        "--archive-sha512",
        &sha512,
    ]);
    assert_eq!(code, 0, "{said}");
    assert_eq!(said["state"], "staged");
    let app = Path::new(&root).join("app-0.9.2");
    assert_eq!(std::fs::read_to_string(app.join(".ready")).unwrap(), digest);
    assert_eq!(
        std::fs::read(app.join("resources").join("app.asar")).unwrap(),
        b"asar bytes"
    );
    assert!(
        !Path::new(&root)
            .join("staging")
            .join("0.9.2.partial")
            .exists()
    );
    // The same call again finds the whole copy.
    let (code, again) = run(&[
        "--stage",
        "--install",
        &root,
        "--version",
        "0.9.2",
        "--archive",
        &zip.to_string_lossy(),
    ]);
    assert_eq!((code, again["state"].as_str()), (0, Some("already-staged")));
}

#[test]
fn a_tar_zst_is_staged_the_same_way() {
    let dir = tempfile::tempdir().unwrap();
    let root = root(&dir);
    let archive = dir.path().join("Namzu-0.9.2.tar.zst");
    let digest = write_tar_zst(&archive, "0.9.2", &package_files());
    let (code, said) = run(&[
        "--stage",
        "--install",
        &root,
        "--version",
        "0.9.2",
        "--archive",
        &archive.to_string_lossy(),
        "--manifest-digest",
        &digest,
    ]);
    assert_eq!(code, 0, "{said}");
    assert!(
        Path::new(&root)
            .join("app-0.9.2")
            .join("Namzu.exe.new")
            .exists()
    );
}

#[test]
fn an_archive_that_names_a_path_outside_its_folder_is_refused_and_writes_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let root = root(&dir);
    let zip = dir.path().join("evil.zip");
    write_zip(&zip, "0.9.2", &package_files(), &[("../escaped.txt", b"x")]);
    let (code, said) = run(&[
        "--stage",
        "--install",
        &root,
        "--version",
        "0.9.2",
        "--archive",
        &zip.to_string_lossy(),
    ]);
    assert_eq!(code, 1);
    assert_eq!(said["code"], "unpack-failed");
    assert!(!dir.path().join("Programs").join("escaped.txt").exists());
    assert!(
        !Path::new(&root)
            .join("staging")
            .join("escaped.txt")
            .exists()
    );
    assert!(!Path::new(&root).join("app-0.9.2").exists());
    assert!(
        !Path::new(&root)
            .join("staging")
            .join("0.9.2.partial")
            .exists()
    );
}

#[test]
fn a_wrong_archive_hash_is_refused_before_anything_is_unpacked() {
    let dir = tempfile::tempdir().unwrap();
    let root = root(&dir);
    let zip = dir.path().join("Namzu-0.9.2.zip");
    write_zip(&zip, "0.9.2", &package_files(), &[]);
    let (code, said) = run(&[
        "--stage",
        "--install",
        &root,
        "--version",
        "0.9.2",
        "--archive",
        &zip.to_string_lossy(),
        "--archive-sha512",
        &"0".repeat(128),
    ]);
    assert_eq!((code, said["code"].as_str()), (1, Some("archive-hash")));
    assert!(!Path::new(&root).join("staging").exists());
}

#[test]
fn a_tampered_file_in_the_archive_fails_the_manifest_check() {
    let dir = tempfile::tempdir().unwrap();
    let root = root(&dir);
    let zip = dir.path().join("Namzu-0.9.2.zip");
    // The manifest describes the real files; the archive carries an extra planted one.
    write_zip(&zip, "0.9.2", &package_files(), &[("planted.dll", b"bad")]);
    let (code, said) = run(&[
        "--stage",
        "--install",
        &root,
        "--version",
        "0.9.2",
        "--archive",
        &zip.to_string_lossy(),
    ]);
    assert_eq!((code, said["code"].as_str()), (1, Some("verify-failed")));
    assert!(!Path::new(&root).join("app-0.9.2").exists());
}

#[test]
fn an_archive_that_is_not_a_known_format_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let root = root(&dir);
    let rar = dir.path().join("Namzu.rar");
    std::fs::write(&rar, b"Rar!").unwrap();
    let (code, said) = run(&[
        "--stage",
        "--install",
        &root,
        "--version",
        "0.9.2",
        "--archive",
        &rar.to_string_lossy(),
    ]);
    assert_eq!((code, said["code"].as_str()), (1, Some("unpack-failed")));
}

fn install_pointer(root: &str, state: &str) {
    std::fs::write(
        Path::new(root).join("current.json"),
        format!(r#"{{"current":"0.9.1","previous":"0.9.0","state":"{state}"}}"#),
    )
    .unwrap();
    for v in ["0.9.1", "0.9.0"] {
        let app = Path::new(root).join(format!("app-{v}"));
        std::fs::create_dir_all(&app).unwrap();
        std::fs::write(app.join("Namzu-app.exe"), b"old").unwrap();
    }
}

#[cfg(unix)]
#[test]
fn prepare_stages_then_runs_the_self_check_and_a_bad_answer_puts_the_version_aside() {
    let dir = tempfile::tempdir().unwrap();
    let root = root(&dir);
    install_pointer(&root, "ok");
    let zip = dir.path().join("Namzu-0.9.2.zip");
    let digest = write_zip(&zip, "0.9.2", &package_files(), &[]);
    let (code, said) = run(&[
        "--prepare",
        "--install",
        &root,
        "--version",
        "0.9.2",
        "--archive",
        &zip.to_string_lossy(),
        "--manifest-digest",
        &digest,
        "--engine-protocol",
        "2-4",
        "--timeout-ms",
        "20000",
    ]);
    assert_eq!(code, 0, "{said}");
    assert_eq!(said["engineProtocol"], 3);
    assert!(Path::new(&root).join("app-0.9.2").join(".ready").exists());
    // The scratch user-data folder is gone.
    assert!(
        !Path::new(&root)
            .join("staging")
            .join("0.9.2.selfcheck")
            .exists()
    );

    // The engine the app would run speaks 5-6: the same copy is not accepted.
    let (code, said) = run(&[
        "--health",
        "--install",
        &root,
        "--version",
        "0.9.2",
        "--engine-protocol",
        "5-6",
        "--timeout-ms",
        "20000",
    ]);
    assert_eq!((code, said["code"].as_str()), (1, Some("engine-protocol")));
    assert!(!Path::new(&root).join("app-0.9.2").exists());
    assert!(
        Path::new(&root)
            .join("failed")
            .join("0.9.2")
            .join("Namzu-app.exe")
            .exists()
    );
    let pointer: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(Path::new(&root).join("current.json")).unwrap(),
    )
    .unwrap();
    assert_eq!(pointer["failed"][0]["version"], "0.9.2");
    assert_eq!(pointer["current"], "0.9.1");
}

#[cfg(unix)]
#[test]
fn an_app_that_never_answers_is_ended_at_the_timeout() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let root = root(&dir);
    install_pointer(&root, "ok");
    let app = Path::new(&root).join("app-0.9.2");
    std::fs::create_dir_all(&app).unwrap();
    let exe = app.join("Namzu-app.exe");
    std::fs::write(&exe, "#!/bin/sh\nexec sleep 600\n").unwrap();
    std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o755)).unwrap();
    std::fs::write(app.join(".ready"), "d").unwrap();
    // The real clock is the thing under test here: the child is a real process that must be
    // killed. The bound is small and the test has no deadline of its own beyond the runner's.
    let (code, said) = run(&[
        "--health",
        "--install",
        &root,
        "--version",
        "0.9.2",
        "--timeout-ms",
        "300",
    ]);
    assert_eq!((code, said["code"].as_str()), (1, Some("timed-out")));
}

#[test]
fn cleanup_keeps_two_versions_and_the_launcher_update_swaps_the_launcher() {
    let dir = tempfile::tempdir().unwrap();
    let root = root(&dir);
    install_pointer(&root, "ok");
    std::fs::create_dir_all(Path::new(&root).join("app-0.8.0")).unwrap();
    std::fs::write(Path::new(&root).join("Namzu.exe"), b"launcher-1").unwrap();
    std::fs::write(
        Path::new(&root).join("app-0.9.1").join("Namzu.exe.new"),
        b"launcher-2",
    )
    .unwrap();

    let (code, said) = run(&[
        "--update-launcher",
        "--install",
        &root,
        "--version",
        "0.9.1",
        "--launcher-version",
        "2",
    ]);
    assert_eq!((code, said["state"].as_str()), (0, Some("replaced")));
    assert_eq!(
        std::fs::read(Path::new(&root).join("Namzu.exe")).unwrap(),
        b"launcher-2"
    );

    let (code, said) = run(&["--cleanup", "--install", &root]);
    assert_eq!(code, 0, "{said}");
    assert!(!Path::new(&root).join("app-0.8.0").exists());
    assert!(!Path::new(&root).join("Namzu.exe.old-1").exists());
    for kept in ["app-0.9.1", "app-0.9.0", "current.json", "Namzu.exe"] {
        assert!(Path::new(&root).join(kept).exists(), "{kept}");
    }
}

#[test]
fn capabilities_names_the_layout_protocol_and_leaves_selftest_alone() {
    let out = exe().arg("--capabilities").output().unwrap();
    let text = String::from_utf8_lossy(&out.stdout).to_string();
    assert_eq!(text.lines().next(), Some("layout/1"));
    let out = exe().arg("--selftest").output().unwrap();
    let text = String::from_utf8_lossy(&out.stdout).to_string();
    assert!(text.starts_with("namzu-updater/"));
    assert!(!text.contains("layout"));
}
