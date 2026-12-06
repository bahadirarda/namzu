//! The portable half of `namzu-launcher`, the small stable program that every shortcut, the
//! uninstall entry and the `namzu://` handler point at. It reads `current.json`, decides which
//! `app-<version>` folder runs, handles the trial of a freshly switched version and its rollback,
//! and starts the app.
//!
//! Nothing here calls Windows. The clock, the process list and the spawn are the [`launch::Host`]
//! trait and the files are `namzu_updater_core::fs::Fs`, so the trial, the rollback and the
//! cleanup run against an in-memory tree in the tests, on any platform. The vectors in
//! `conformance/namzu-updater/launcher-*.json` hold this crate and the TypeScript updater to the
//! same answers.

pub mod args;
pub mod cleanup;
pub mod current;
pub mod launch;
pub mod machine;
pub mod manifest;
pub mod sha256;
