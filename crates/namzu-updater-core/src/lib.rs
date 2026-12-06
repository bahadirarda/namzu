//! The portable half of `namzu-updater`, the helper that swaps a staged Namzu
//! Desktop copy into place after the app has quit.
//!
//! Nothing here calls Windows. Every file operation goes through [`fs::Fs`] and
//! every wait through [`fs::Sleeper`], so the swap, the rollback and the
//! recovery after a killed helper run against an in-memory tree in the tests,
//! on any platform. The Windows binary supplies the real file system, the
//! process list, the window and the mutex.
//!
//! The second half is the versioned layout (`app-<ver>` folders, `current.json`): [`layout`] is the
//! model both the launcher and this helper share, [`manifest`] and [`stage`] unpack and verify a
//! new version, [`health`] runs its `--self-check`, [`cleanup`] removes what is no longer kept and
//! [`launcher`] replaces the launcher itself. The swap above stays for the bridge period.

pub mod args;
pub mod cleanup;
pub mod fs;
pub mod gc;
pub mod health;
pub mod launcher;
pub mod layout;
pub mod manifest;
pub mod message;
pub mod paths;
pub mod plan;
pub mod protocol;
pub mod run;
pub mod stage;
pub mod state;
pub mod swap;
pub mod verify;
pub mod wait;

/// The first line the helper prints for `--selftest` in a release build; the packing check
/// compares it. The full text, with the range it accepts, is [`protocol::selftest_text`].
pub const PROTOCOL: &str = "namzu-updater/1";
