//! Words a person spoke, typed where their caret is, and the one key they hold
//! to speak.
//!
//! The rules live here so they can be tried on any platform and held by
//! `conformance/namzu-native/dictation.json`: what kind of field has the
//! keyboard, whether it is a terminal, how text is cut for typing, and what a
//! reading of the keyboard says about the held key. The Windows calls that ask
//! the system are in the helper.
//!
//! Nothing here types Return or Tab: text with a control character in it is
//! refused whole.

use crate::window_id;
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;

// ---------------------------------------------------------------------------
// The field that has the keyboard
// ---------------------------------------------------------------------------

/// What kind of field has the keyboard.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FieldKind {
    /// Takes text.
    Text,
    /// A password field: nothing is listened to or typed for it.
    Password,
    /// Not a field that takes text.
    None,
    /// The system would not say what it is, or a field that takes writing does not say whether it takes a
    /// password: it is treated like a password field.
    Unknown,
}

/// What the system answered about the control that has the keyboard.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FocusFacts {
    /// The control type, as a snapshot names it (`Edit`, `Document`, ...).
    pub role: String,
    /// The control's class name; for a page in a browser engine, the element's classes.
    #[serde(default)]
    pub class_name: String,
    /// What `IsPassword` answered; absent when the control does not support the question. The "no" the
    /// system gives by default for such a control is no answer and must not be passed here.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password: Option<bool>,
    /// From the Value pattern: true when it says it can be written to. Absent without the pattern.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value_writable: Option<bool>,
    /// From the Text pattern's selection: true when it says it can be written to. Absent without the pattern.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_writable: Option<bool>,
}

/// The kind of the field these facts describe; `None` facts when nothing could be asked.
///
/// A field is `text` only when a pattern says it can be written to, none
/// says it cannot, and it says it takes no password: a letter sent to anything
/// else can be a shortcut. One that takes writing and does not say about
/// passwords may be a password field.
pub fn field_kind(facts: Option<&FocusFacts>) -> FieldKind {
    let Some(f) = facts else {
        return FieldKind::Unknown;
    };
    if f.password == Some(true) {
        return FieldKind::Password;
    }
    if !takes_text(f) {
        return FieldKind::None;
    }
    match f.password {
        Some(false) => FieldKind::Text,
        _ => FieldKind::Unknown,
    }
}

/// Whether a control is marked as a password field wherever it is listed, recorded or read back:
/// the kinds nothing is typed into for dictation. A control that does not answer about passwords is
/// one only where it takes writing; a button or a pane is not.
pub fn is_secure(facts: &FocusFacts) -> bool {
    matches!(
        field_kind(Some(facts)),
        FieldKind::Password | FieldKind::Unknown
    )
}

/// The control types words can be written into on a pattern's say-so.
const EDITABLE_ROLES: [&str; 3] = ["Edit", "Document", "ComboBox"];

/// Whether the Text pattern's answer can change what [`is_secure`] says of a control that did not
/// answer about passwords, given the Value pattern's answer. Spares a call into the other process
/// for every control where it cannot.
pub fn asks_text_pattern(role: &str, value_writable: Option<bool>) -> bool {
    value_writable != Some(false)
        && (value_writable == Some(true) || EDITABLE_ROLES.contains(&role))
}

/// Whether the control is one that words can be written into.
fn takes_text(f: &FocusFacts) -> bool {
    let read_only = f.value_writable == Some(false) || f.text_writable == Some(false);
    let writable = f.value_writable == Some(true) || f.text_writable == Some(true);
    if read_only || !writable {
        return false;
    }
    match f.role.as_str() {
        role if EDITABLE_ROLES.contains(&role) => true,
        // An editable part of a page is often only a group to the system; it
        // is taken for text when both patterns say so.
        "Group" | "Custom" | "Pane" => {
            f.value_writable == Some(true) && f.text_writable == Some(true)
        }
        _ => false,
    }
}

/// Whether two identities of the system name one control. A control it gives no
/// identity cannot be told from another, so it never counts as the same one.
pub fn same_control(was: &[i32], now: &[i32]) -> bool {
    !was.is_empty() && was == now
}

/// The window class of a classic console window.
const CONSOLE_CLASS: &str = "ConsoleWindowClass";

/// Whether what has the keyboard is a terminal that the application's name does
/// not tell: a console window, whatever program runs in it, or the terminal
/// inside an editor, by the class its terminal component gives its input field.
/// `editor`: the program is an editor that can hold a terminal, where a control
/// whose class the system does not give may be that terminal.
pub fn is_terminal(window_class: &str, element_class: &str, editor: bool) -> bool {
    let mut classes = element_class.split_whitespace().peekable();
    window_class == CONSOLE_CLASS
        || (editor && classes.peek().is_none())
        || classes.any(|class| class.starts_with("xterm"))
}

/// Whether a browser-engine window has not yet described its page: what has the
/// keyboard is still the window itself. The page is described a moment after it
/// is first asked for.
pub fn page_not_described(window_class: &str, element_class: &str) -> bool {
    window_id::is_chromium_class(window_class) && window_id::is_chromium_class(element_class)
}

// ---------------------------------------------------------------------------
// The text to type
// ---------------------------------------------------------------------------

/// The longest text one `dictation.type` takes, in UTF-16 units.
pub const MAX_DICTATION_UNITS: usize = 2_000;
/// Units sent between two looks at the field, the window and the person.
pub const CHUNK_UNITS: usize = 16;

/// `text` as the UTF-16 units to type, cut into chunks that never split a
/// character. Refused whole when it is empty, too long, or holds a control
/// character or a line or paragraph separator.
pub fn typing_chunks(text: &str) -> Result<Vec<Vec<u16>>, &'static str> {
    if text.is_empty() {
        return Err("there is no text to type");
    }
    if text
        .chars()
        .any(|c| c.is_control() || c == '\u{2028}' || c == '\u{2029}')
    {
        return Err("text to type holds no line break, tab or other control character");
    }
    if text.encode_utf16().count() > MAX_DICTATION_UNITS {
        return Err("text to type is too long");
    }
    let mut chunks: Vec<Vec<u16>> = Vec::new();
    let mut chunk: Vec<u16> = Vec::with_capacity(CHUNK_UNITS);
    for c in text.chars() {
        let mut units = [0u16; 2];
        let units = c.encode_utf16(&mut units);
        if chunk.len() + units.len() > CHUNK_UNITS {
            chunks.push(std::mem::take(&mut chunk));
        }
        chunk.extend_from_slice(units);
    }
    if !chunk.is_empty() {
        chunks.push(chunk);
    }
    Ok(chunks)
}

// ---------------------------------------------------------------------------
// The held key
// ---------------------------------------------------------------------------

/// A key that can be held to speak.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum HoldKey {
    RightControl,
    RightShift,
}

impl HoldKey {
    /// The virtual key of this key and no other.
    pub fn vk(self) -> u16 {
        match self {
            HoldKey::RightControl => 0xA3,
            HoldKey::RightShift => 0xA1,
        }
    }
}

/// The modifiers that stand for one side: Shift, Control, Alt and the Windows keys.
const SIDE_MODIFIERS: [u16; 8] = [0xA0, 0xA1, 0xA2, 0xA3, 0xA4, 0xA5, 0x5B, 0x5C];

/// Virtual keys that say nothing about another key: the mouse buttons, codes no
/// key has, and Shift, Control and Alt without a side (their sided codes are
/// read).
fn not_a_key(vk: u16) -> bool {
    matches!(
        vk,
        0 | 1..=7 | 0x10 | 0x11 | 0x12 | 0xE7 | 0xFF..
    )
}

/// What a reading says about the held key.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum HoldSaid {
    Down,
    Up,
    /// Another key came while it was held: it was part of something else.
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Phase {
    /// Up: a press counts.
    Idle,
    /// Down, and nothing more is said of it until it has been let go.
    Spent,
    /// Held, with the other keys that were already down.
    Held { already: Vec<u16> },
}

/// Turns readings of which keys are down into what the held key did. It starts
/// as if the key were down, so a key held while the watch begins says nothing.
#[derive(Debug, Clone)]
pub struct HoldRules {
    key: HoldKey,
    phase: Phase,
}

impl HoldRules {
    pub fn new(key: HoldKey) -> HoldRules {
        HoldRules {
            key,
            phase: Phase::Spent,
        }
    }

    /// The key is held: the other keys are read too.
    pub fn held(&self) -> bool {
        matches!(self.phase, Phase::Held { .. })
    }

    /// One reading: the virtual keys that are down. While the chosen key is up
    /// only its own state needs to be in it.
    pub fn sample(&mut self, down: &[u16]) -> Option<HoldSaid> {
        let vk = self.key.vk();
        let pressed = down.contains(&vk);
        let others = || {
            down.iter()
                .copied()
                .filter(|k| *k != vk && !not_a_key(*k))
                .collect::<Vec<u16>>()
        };
        match &mut self.phase {
            Phase::Spent => {
                if !pressed {
                    self.phase = Phase::Idle;
                }
                None
            }
            Phase::Idle => {
                if !pressed {
                    return None;
                }
                let already = others();
                // Pressed beside another modifier, or its twin, it is part of something else.
                if already.iter().any(|k| SIDE_MODIFIERS.contains(k)) {
                    self.phase = Phase::Spent;
                    return None;
                }
                self.phase = Phase::Held { already };
                Some(HoldSaid::Down)
            }
            Phase::Held { already } => {
                if !pressed {
                    self.phase = Phase::Idle;
                    return Some(HoldSaid::Up);
                }
                let now = others();
                if now.iter().any(|k| !already.contains(k)) {
                    self.phase = Phase::Spent;
                    return Some(HoldSaid::Other);
                }
                // A key let go and pressed again has come.
                already.retain(|k| now.contains(k));
                None
            }
        }
    }
}

/// How many events a [`HoldLog`] keeps.
const HOLD_EVENTS: usize = 64;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct HoldEvent {
    pub seq: u64,
    pub state: HoldSaid,
}

/// What the held key did, kept for a caller that asks what came after a number.
#[derive(Debug, Default)]
pub struct HoldLog {
    events: VecDeque<HoldEvent>,
    seq: u64,
}

impl HoldLog {
    pub fn push(&mut self, state: HoldSaid) {
        self.seq += 1;
        if self.events.len() == HOLD_EVENTS {
            self.events.pop_front();
        }
        self.events.push_back(HoldEvent {
            seq: self.seq,
            state,
        });
    }

    /// The last number given out; 0 before any event.
    pub fn seq(&self) -> u64 {
        self.seq
    }

    pub fn since(&self, after: u64) -> Vec<HoldEvent> {
        self.events
            .iter()
            .copied()
            .filter(|e| e.seq > after)
            .collect()
    }
}

// ---------------------------------------------------------------------------
// The wire
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DictationPlaceRequest {
    /// From `dictation.target`.
    pub token: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DictationTypeRequest {
    /// From `dictation.target`.
    pub token: u64,
    pub text: String,
    /// The person's keyboard count from `dictation.place`, for the first part;
    /// without it the count is taken as this request starts.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revision: Option<u64>,
    /// The words go into an editor that can hold a terminal, which must be told apart from it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub editor: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DictationTargetReply {
    /// Names this place for `dictation.place` and `dictation.type`.
    pub token: u64,
    pub field: FieldKind,
    /// A terminal the application's name does not tell.
    pub terminal: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub window_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub process_id: Option<u32>,
    /// The file name of the program the window belongs to.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub process_name: Option<String>,
    /// That of the program the control belongs to, where it is another one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub control_process_name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DictationPlaceReply {
    /// The same window and control have the keyboard.
    pub same: bool,
    pub field: FieldKind,
    /// The two characters before the caret, of a text field that says.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub before: Option<String>,
    /// The person's keyboard count as of now.
    pub revision: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct DictationPersonReply {
    /// A key or a mouse button is down.
    pub acting: bool,
}

/// Why typing stopped.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TypeStop {
    /// Another window is in front.
    Window,
    /// Another control has the keyboard.
    Control,
    /// The person used the keyboard or a mouse button.
    Input,
    /// The control is, or may be, a password field.
    Secure,
    /// A terminal has the keyboard.
    Terminal,
    /// The program runs with more rights than this one, and drops the keys.
    Elevated,
    /// The system did not take the keys, or the person's input could not be watched.
    Blocked,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct DictationTypeReply {
    /// UTF-16 units the system took.
    pub typed: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stopped: Option<TypeStop>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct HoldStartRequest {
    pub key: HoldKey,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HoldWaitRequest {
    /// Events with a larger `seq` than this.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timeout_ms: Option<u64>,
}

impl HoldWaitRequest {
    pub const DEFAULT_TIMEOUT_MS: u64 = 20_000;
    pub const MAX_TIMEOUT_MS: u64 = 60_000;

    pub fn timeout_ms(&self) -> u64 {
        self.timeout_ms
            .unwrap_or(Self::DEFAULT_TIMEOUT_MS)
            .min(Self::MAX_TIMEOUT_MS)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HoldWaitReply {
    pub events: Vec<HoldEvent>,
    pub seq: u64,
    /// False once the watch has ended: no more will come.
    pub watching: bool,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_held_when_the_watch_begins_says_nothing() {
        let mut rules = HoldRules::new(HoldKey::RightControl);
        assert_eq!(rules.sample(&[0xA3]), None);
        assert_eq!(rules.sample(&[]), None);
        assert_eq!(rules.sample(&[0xA3]), Some(HoldSaid::Down));
        assert!(rules.held());
    }

    #[test]
    fn the_log_keeps_the_latest_and_numbers_them() {
        let mut log = HoldLog::default();
        for _ in 0..(HOLD_EVENTS + 2) {
            log.push(HoldSaid::Down);
        }
        assert_eq!(log.seq(), HOLD_EVENTS as u64 + 2);
        assert_eq!(log.since(0).len(), HOLD_EVENTS);
        assert_eq!(log.since(log.seq() - 1).len(), 1);
        assert!(log.since(log.seq()).is_empty());
    }
}
