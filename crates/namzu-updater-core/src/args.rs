//! The command line. The app builds it in `update-handover.ts` and
//! `conformance/namzu-updater/args.json` holds the cases both sides are tested
//! against, so a change on one side fails a test on the other.

use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateArgs {
    pub install: String,
    pub staged: String,
    pub version: String,
    pub pid: u32,
    pub log: String,
    pub user_data: String,
    /// The protocol the app speaks; a line without it is protocol 1.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub protocol: Option<u32>,
    /// Which helper the app chose to run: `staged-helper` or `installed-helper`. Only logged
    /// and copied into the line left for the next start.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub via: Option<String>,
    /// What the new app is started with; the rest of the line.
    pub relaunch_args: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "command", rename_all = "kebab-case")]
pub enum Command {
    Selftest,
    #[serde(rename_all = "camelCase")]
    Gc {
        install: String,
        version: String,
    },
    #[serde(rename_all = "camelCase")]
    Recover {
        install: String,
        user_data: Option<String>,
    },
    Update(UpdateArgs),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ArgsError {
    Empty,
    Unknown(String),
    Missing(&'static str),
    NotANumber(String),
    /// The line carries a protocol this helper does not speak.
    UnsupportedProtocol(u32),
}

impl std::fmt::Display for ArgsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ArgsError::Empty => write!(f, "no arguments"),
            ArgsError::Unknown(a) => write!(f, "unknown argument {a}"),
            ArgsError::Missing(n) => write!(f, "{n} is required"),
            ArgsError::NotANumber(v) => write!(f, "{v} is not a number"),
            ArgsError::UnsupportedProtocol(n) => write!(f, "protocol {n} is not supported"),
        }
    }
}

impl std::error::Error for ArgsError {}

fn take<'a>(
    it: &mut std::slice::Iter<'a, String>,
    flag: &'static str,
) -> Result<&'a String, ArgsError> {
    it.next().ok_or(ArgsError::Missing(flag))
}

pub fn parse(args: &[String]) -> Result<Command, ArgsError> {
    let Some(first) = args.first() else {
        return Err(ArgsError::Empty);
    };
    match first.as_str() {
        "--selftest" => Ok(Command::Selftest),
        "--gc" | "--recover" => {
            let recover = first == "--recover";
            let mut it = args[1..].iter();
            let install = take(&mut it, "an install folder")?.clone();
            let (mut version, mut user_data) = (None, None);
            while let Some(flag) = it.next() {
                match flag.as_str() {
                    "--version" => version = Some(take(&mut it, "--version")?.clone()),
                    "--user-data" => user_data = Some(take(&mut it, "--user-data")?.clone()),
                    other => return Err(ArgsError::Unknown(other.to_string())),
                }
            }
            if recover {
                Ok(Command::Recover { install, user_data })
            } else {
                Ok(Command::Gc {
                    install,
                    version: version.ok_or(ArgsError::Missing("--version"))?,
                })
            }
        }
        _ => {
            let (mut install, mut staged, mut version, mut pid, mut log, mut user_data) =
                (None, None, None, None, None, None);
            let (mut protocol, mut via) = (None, None);
            let mut relaunch_args = Vec::new();
            let mut it = args.iter();
            while let Some(flag) = it.next() {
                match flag.as_str() {
                    "--install" => install = Some(take(&mut it, "--install")?.clone()),
                    "--staged" => staged = Some(take(&mut it, "--staged")?.clone()),
                    "--version" => version = Some(take(&mut it, "--version")?.clone()),
                    "--pid" => {
                        let v = take(&mut it, "--pid")?;
                        pid = Some(v.parse().map_err(|_| ArgsError::NotANumber(v.clone()))?);
                    }
                    "--log" => log = Some(take(&mut it, "--log")?.clone()),
                    "--user-data" => user_data = Some(take(&mut it, "--user-data")?.clone()),
                    "--protocol" => {
                        let v = take(&mut it, "--protocol")?;
                        protocol = Some(v.parse().map_err(|_| ArgsError::NotANumber(v.clone()))?);
                    }
                    "--via" => via = Some(take(&mut it, "--via")?.clone()),
                    "--relaunch-args" => {
                        relaunch_args = it.by_ref().cloned().collect();
                    }
                    other => return Err(ArgsError::Unknown(other.to_string())),
                }
            }
            if let Some(p) = protocol {
                if !crate::protocol::accepts(p) {
                    return Err(ArgsError::UnsupportedProtocol(p));
                }
            }
            Ok(Command::Update(UpdateArgs {
                install: install.ok_or(ArgsError::Missing("--install"))?,
                staged: staged.ok_or(ArgsError::Missing("--staged"))?,
                version: version.ok_or(ArgsError::Missing("--version"))?,
                pid: pid.ok_or(ArgsError::Missing("--pid"))?,
                log: log.ok_or(ArgsError::Missing("--log"))?,
                user_data: user_data.ok_or(ArgsError::Missing("--user-data"))?,
                protocol,
                via,
                relaunch_args,
            }))
        }
    }
}

/// The line the app starts the helper with.
pub fn build_update(a: &UpdateArgs) -> Vec<String> {
    let mut v: Vec<String> = [
        "--install",
        &a.install,
        "--staged",
        &a.staged,
        "--version",
        &a.version,
        "--pid",
        &a.pid.to_string(),
        "--log",
        &a.log,
        "--user-data",
        &a.user_data,
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    if let Some(p) = a.protocol {
        v.push("--protocol".to_string());
        v.push(p.to_string());
    }
    if let Some(via) = &a.via {
        v.push("--via".to_string());
        v.push(via.clone());
    }
    if !a.relaunch_args.is_empty() {
        v.push("--relaunch-args".to_string());
        v.extend(a.relaunch_args.iter().cloned());
    }
    v
}
