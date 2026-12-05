//! The portable half of `namzu-updater`, the helper that swaps a staged Namzu
//! Desktop copy into place after the app has quit.
//!
//! Nothing here calls Windows. Every file operation goes through [`fs::Fs`] and
//! every wait through [`fs::Sleeper`], so the swap, the rollback and the
//! recovery after a killed helper run against an in-memory tree in the tests,
//! on any platform. The Windows binary supplies the real file system, the
//! process list, the window and the mutex.

pub mod args;
pub mod fs;
pub mod gc;
pub mod message;
pub mod paths;
pub mod plan;
pub mod run;
pub mod state;
pub mod swap;
pub mod verify;
pub mod wait;

/// The name the helper prints for `--selftest`; the packing check compares it.
pub const PROTOCOL: &str = "namzu-updater/1";
