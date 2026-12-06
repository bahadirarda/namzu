//! The version of the command line between the app and the helper.
//!
//! The app starts the helper that came with the NEW version (the staged copy), which may be newer
//! than the app that starts it, and sometimes only an older helper is left. Each side therefore
//! says what it speaks before anything is swapped:
//!
//! - the app passes `--protocol <n>` on the update line (a line without it is protocol 1);
//! - the helper answers `--selftest` with `namzu-updater/<current>` and, on a second line,
//!   `accepts <min>-<max>`: a newer helper keeps accepting every older protocol it knows;
//! - an app only runs a helper whose range holds the app's number, and a helper refuses a line
//!   outside its range (exit code 65) before it takes the update lock or says `ready`.
//!
//! `conformance/namzu-updater/protocol.json` holds the cases, and the app reads the same file.

/// The oldest protocol this helper still understands.
pub const MIN: u32 = 1;

/// The newest protocol this helper speaks. The `protocol-next` feature builds a helper that claims
/// the next number, which is how the update smoke proves a newer staged helper still updates an
/// older app; it is never part of a release build.
pub const CURRENT: u32 = if cfg!(feature = "protocol-next") {
    2
} else {
    1
};

/// What a helper said about itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Helper {
    pub current: u32,
    pub min: u32,
    pub max: u32,
}

/// The `--selftest` text of this helper.
pub fn selftest_text() -> String {
    format!("namzu-updater/{CURRENT}\naccepts {MIN}-{CURRENT}")
}

/// Whether this helper understands a line that carries `protocol` (absent means 1).
pub fn accepts(protocol: u32) -> bool {
    (MIN..=CURRENT).contains(&protocol)
}

/// Reads `--selftest` output. A first line alone (an older helper) accepts 1 up to itself.
pub fn parse_selftest(text: &str) -> Option<Helper> {
    let mut lines = text.lines().map(str::trim).filter(|l| !l.is_empty());
    let current: u32 = lines.next()?.strip_prefix("namzu-updater/")?.parse().ok()?;
    if current == 0 {
        return None;
    }
    let (min, max) = match lines.next().and_then(|l| l.strip_prefix("accepts ")) {
        Some(range) => {
            let (a, b) = range.split_once('-')?;
            (a.trim().parse().ok()?, b.trim().parse().ok()?)
        }
        None => (1, current),
    };
    if min == 0 || min > max {
        return None;
    }
    Some(Helper { current, min, max })
}

/// Whether an app that speaks `app` may run a helper that said `helper`.
pub fn speaks(helper: &Helper, app: u32) -> bool {
    (helper.min..=helper.max).contains(&app)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn this_helper_accepts_its_own_range_only() {
        assert!(accepts(MIN));
        assert!(accepts(CURRENT));
        assert!(!accepts(0));
        assert!(!accepts(CURRENT + 1));
    }

    #[test]
    fn its_own_selftest_text_reads_back() {
        let h = parse_selftest(&selftest_text()).unwrap();
        assert_eq!((h.current, h.min, h.max), (CURRENT, MIN, CURRENT));
    }

    #[test]
    fn garbage_is_not_a_helper() {
        for text in [
            "",
            "hello",
            "namzu-updater/",
            "namzu-updater/x",
            "namzu-updater/0",
        ] {
            assert!(parse_selftest(text).is_none(), "{text:?}");
        }
        assert!(parse_selftest("namzu-updater/2\naccepts 3-2").is_none());
    }
}
