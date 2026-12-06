//! `namzu-updater`: also the versioned layout's commands (`--stage`, `--health`, `--prepare`,
//! `--cleanup`, `--update-launcher`, `--capabilities`; see `layout_cmd.rs`).
//!
//! `namzu-updater`: swaps a staged Namzu Desktop copy into place after the app
//! has quit. Exit codes: 0 done (or not applied and said so in
//! `update-result.json`), 1 rolled back, 2 left for the installer, 3 another
//! updater is running, 64 bad command line, 65 a protocol this helper does not speak.

// Only the Windows run writes a log; the pruning rule is tested everywhere.
mod layout_cmd;
#[cfg_attr(not(windows), allow(dead_code))]
mod log;
mod unpack;
#[cfg(windows)]
mod win;

use std::process::ExitCode;

use namzu_updater_core::args::{self, Command};
use namzu_updater_core::fs::{RealFs, Sleeper};
use namzu_updater_core::message::result_path;
use namzu_updater_core::{fs::Fs, gc, protocol, swap};

/// Sleeps for real; the core only ever asks through [`Sleeper`].
pub struct RealSleeper;

impl Sleeper for RealSleeper {
    fn sleep_ms(&mut self, ms: u64) {
        std::thread::sleep(std::time::Duration::from_millis(ms));
    }
}

fn main() -> ExitCode {
    let argv: Vec<String> = std::env::args().skip(1).collect();
    match args::parse(&argv) {
        Ok(Command::Selftest) => {
            println!("{}", protocol::selftest_text());
            ExitCode::SUCCESS
        }
        Ok(Command::Capabilities) => {
            println!("{}", args::capabilities_text());
            ExitCode::SUCCESS
        }
        Ok(Command::Stage(a)) => {
            layout_cmd::be_quiet();
            layout_cmd::report(layout_cmd::stage(&a))
        }
        Ok(Command::Health(a)) => layout_cmd::report(layout_cmd::health(&a)),
        Ok(Command::Prepare { stage, health }) => {
            layout_cmd::be_quiet();
            layout_cmd::report(layout_cmd::prepare(&stage, &health))
        }
        Ok(Command::Cleanup { install }) => {
            layout_cmd::be_quiet();
            layout_cmd::report(layout_cmd::cleanup(&install))
        }
        Ok(Command::RecordVersion { install, version }) => {
            layout_cmd::report(layout_cmd::record_version(&install, &version))
        }
        Ok(Command::UpdateLauncher {
            install,
            version,
            launcher_version,
        }) => layout_cmd::report(layout_cmd::update_launcher(
            &install,
            &version,
            &launcher_version,
        )),
        Ok(Command::Gc { install, version }) => {
            let report = gc::collect(&mut RealFs, &install, &version);
            println!(
                "removed {} skipped {}",
                report.removed.len(),
                report.skipped.len()
            );
            ExitCode::SUCCESS
        }
        Ok(Command::Recover { install, user_data }) => recover(&install, user_data.as_deref()),
        Ok(Command::Update(update)) => run_update(update),
        Err(args::ArgsError::UnsupportedProtocol(n)) => {
            // Refused before the lock and before `ready`: the app tries its next choice.
            eprintln!("namzu-updater: protocol {n} is not supported");
            ExitCode::from(65)
        }
        Err(e) => {
            eprintln!("namzu-updater: {e}");
            ExitCode::from(64)
        }
    }
}

fn recover(install: &str, user_data: Option<&str>) -> ExitCode {
    let mut fs = RealFs;
    let done = swap::recover(&mut fs, &mut RealSleeper, install);
    println!("{:?}", done.recovery);
    if let (Some(result), Some(dir)) = (done.result, user_data) {
        if let Ok(json) = serde_json::to_string(&result) {
            let _ = fs.write(&result_path(dir), &json);
        }
    }
    ExitCode::SUCCESS
}

#[cfg(windows)]
fn run_update(update: args::UpdateArgs) -> ExitCode {
    win::run_update(update)
}

#[cfg(not(windows))]
fn run_update(_update: args::UpdateArgs) -> ExitCode {
    eprintln!("namzu-updater: the update itself runs on Windows only");
    ExitCode::from(2)
}
