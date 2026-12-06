//! The words a person reads: the one line left for the next start, and the
//! text of the small progress window.

use serde::{Deserialize, Serialize};

use crate::paths::join;

/// Why an update did not end in the new version.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Failure {
    /// The downloaded copy was missing a file.
    StagedIncomplete(String),
    /// The two folders cannot be swapped by a rename.
    BadPaths(String),
    /// A process from the install folder would not end.
    ProcessWontExit(String),
    /// The installed folder was in use and could not be moved aside.
    MoveAsideFailed,
    /// The new folder could not be moved into place.
    PutInPlaceFailed,
    /// The new folder was in place but failed its check.
    VerifyFailed(String),
    /// The new version started and stopped at once.
    NewAppDied,
    /// A rename failed and the folder could not be put back by hand either.
    ManualRequired(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ResultKind {
    /// Nothing was changed.
    NotApplied,
    /// The swap started and was undone.
    RolledBack,
    /// A swap cut short was put back on the next start.
    Restored,
    /// A swap cut short was found whole and finished on the next start.
    Finished,
}

/// `<userData>/update-result.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResultFile {
    pub kind: ResultKind,
    pub version: String,
    pub message: String,
    /// Which helper ran the update (`staged-helper` or `installed-helper`), when the app said.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub via: Option<String>,
}

pub const RESULT_FILE: &str = "update-result.json";

pub fn result_path(user_data: &str) -> String {
    join(user_data, RESULT_FILE)
}

impl Failure {
    pub fn kind(&self) -> ResultKind {
        match self {
            Failure::StagedIncomplete(_)
            | Failure::BadPaths(_)
            | Failure::ProcessWontExit(_)
            | Failure::MoveAsideFailed => ResultKind::NotApplied,
            Failure::PutInPlaceFailed
            | Failure::VerifyFailed(_)
            | Failure::NewAppDied
            | Failure::ManualRequired(_) => ResultKind::RolledBack,
        }
    }

    /// The one line shown on the next start.
    pub fn text(&self) -> String {
        match self {
            Failure::StagedIncomplete(_) => {
                "Namzu was not updated: the downloaded files were incomplete. It will try again."
                    .to_string()
            }
            Failure::BadPaths(_) => {
                "Namzu was not updated: the downloaded files are not where they should be. It will try again."
                    .to_string()
            }
            Failure::ProcessWontExit(name) => {
                format!("Namzu was not updated: {name} was still running. Your current version was kept.")
            }
            Failure::MoveAsideFailed => {
                "Namzu was not updated: its folder was in use. Your current version was kept."
                    .to_string()
            }
            Failure::PutInPlaceFailed | Failure::VerifyFailed(_) => {
                "The update failed. Your previous version was restored.".to_string()
            }
            Failure::NewAppDied => {
                "The new version did not start. Your previous version was restored.".to_string()
            }
            Failure::ManualRequired(_) => {
                "The update failed and Namzu could not be put back automatically. Run the installer again."
                    .to_string()
            }
        }
    }

    /// The detail for the log, which the line above leaves out.
    pub fn detail(&self) -> String {
        match self {
            Failure::StagedIncomplete(d)
            | Failure::BadPaths(d)
            | Failure::VerifyFailed(d)
            | Failure::ManualRequired(d) => d.clone(),
            Failure::ProcessWontExit(name) => format!("process {name} would not end"),
            Failure::MoveAsideFailed => "the install folder could not be moved aside".to_string(),
            Failure::PutInPlaceFailed => "the staged folder could not be moved in".to_string(),
            Failure::NewAppDied => "the new app exited within the grace period".to_string(),
        }
    }

    pub fn result(&self, version: &str) -> ResultFile {
        ResultFile {
            kind: self.kind(),
            version: version.to_string(),
            message: self.text(),
            via: None,
        }
    }
}

pub fn restored(version: &str) -> ResultFile {
    ResultFile {
        kind: ResultKind::Restored,
        version: version.to_string(),
        message: "The update was interrupted. Your previous version was restored.".to_string(),
        via: None,
    }
}

pub fn finished(version: &str) -> ResultFile {
    ResultFile {
        kind: ResultKind::Finished,
        version: version.to_string(),
        message: "The update was interrupted and has been finished.".to_string(),
        via: None,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Lang {
    En,
    Tr,
}

impl Lang {
    /// From a Windows locale name such as `tr-TR` or `en-US`.
    pub fn from_locale(name: &str) -> Lang {
        if name.to_ascii_lowercase().starts_with("tr") {
            Lang::Tr
        } else {
            Lang::En
        }
    }
}

/// What the progress window says while each part runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Phase {
    Starting,
    Closing,
    Swapping,
    Checking,
    Launching,
}

impl Phase {
    /// The share of the bar each phase ends at.
    pub fn percent(self) -> u8 {
        match self {
            Phase::Starting => 0,
            Phase::Closing => 5,
            Phase::Swapping => 30,
            Phase::Checking => 70,
            Phase::Launching => 85,
        }
    }

    pub fn text(self, lang: Lang) -> &'static str {
        match (lang, self) {
            (Lang::En, Phase::Starting) => "Updating Namzu...",
            (Lang::En, Phase::Closing) => "Closing Namzu...",
            (Lang::En, Phase::Swapping) => "Installing the new version...",
            (Lang::En, Phase::Checking) => "Checking the new version...",
            (Lang::En, Phase::Launching) => "Starting Namzu...",
            (Lang::Tr, Phase::Starting) => "Namzu güncelleniyor...",
            (Lang::Tr, Phase::Closing) => "Namzu kapatılıyor...",
            (Lang::Tr, Phase::Swapping) => "Yeni sürüm kuruluyor...",
            (Lang::Tr, Phase::Checking) => "Yeni sürüm denetleniyor...",
            (Lang::Tr, Phase::Launching) => "Namzu başlatılıyor...",
        }
    }
}

pub fn window_title(lang: Lang) -> &'static str {
    match lang {
        Lang::En => "Updating Namzu...",
        Lang::Tr => "Namzu güncelleniyor...",
    }
}

/// The reason Windows shows if someone asks to shut down mid-swap.
pub fn shutdown_reason(lang: Lang) -> &'static str {
    match lang {
        Lang::En => "Namzu is updating.",
        Lang::Tr => "Namzu güncelleniyor.",
    }
}
