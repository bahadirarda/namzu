//! The helper's log: one line per step, appended to the file the app named.
//! The update smoke reads it back, so the format is `ts=<unix ms> <line>`.

use std::io::Write;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

/// How many `updater-*.log` files stay beside the new one.
pub const KEEP: usize = 10;

pub struct Log {
    file: Option<std::fs::File>,
}

pub fn unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

impl Log {
    /// Opens (creating the folder) and drops the oldest logs beyond [`KEEP`].
    /// A log that cannot be opened only means nothing is written.
    pub fn open(path: &str) -> Log {
        if let Some(dir) = Path::new(path).parent() {
            let _ = std::fs::create_dir_all(dir);
            prune(dir);
        }
        let file = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
            .ok();
        Log { file }
    }

    pub fn line(&mut self, text: &str) {
        if let Some(f) = self.file.as_mut() {
            let _ = writeln!(f, "ts={} {text}", unix_ms());
        }
    }
}

/// The names to delete so that at most `keep - 1` remain (room for the new one),
/// oldest first by name: the names carry a UTC time, so they sort by age.
pub fn to_prune(names: &[String], keep: usize) -> Vec<String> {
    let mut logs: Vec<&String> = names
        .iter()
        .filter(|n| n.starts_with("updater-") && n.ends_with(".log"))
        .collect();
    logs.sort();
    let excess = logs.len().saturating_sub(keep.saturating_sub(1));
    logs.into_iter().take(excess).cloned().collect()
}

fn prune(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let names: Vec<String> = entries
        .filter_map(Result::ok)
        .filter_map(|e| e.file_name().into_string().ok())
        .collect();
    for name in to_prune(&names, KEEP) {
        let _ = std::fs::remove_file(dir.join(name));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prunes_the_oldest_and_only_updater_logs() {
        let mut names: Vec<String> = (1..=12)
            .map(|i| format!("updater-2026010{i:02}.log"))
            .collect();
        names.push("desktop.log".to_string());
        let gone = to_prune(&names, 10);
        assert_eq!(gone.len(), 3);
        assert_eq!(gone[0], "updater-202601001.log");
        assert!(!gone.iter().any(|n| n == "desktop.log"));
    }

    #[test]
    fn keeps_everything_below_the_limit() {
        let names = vec!["updater-1.log".to_string()];
        assert!(to_prune(&names, 10).is_empty());
    }
}
