//! Words a person spoke, typed into the program they are in.
//!
//! `dictation.target` keeps which window and control have the keyboard as a
//! person begins to speak, and says what kind of field it is. `dictation.place`
//! asks whether that place still has the keyboard once they have finished.
//! `dictation.type` sends the words there as Unicode key events, and looks
//! again before every few characters: the same window, the same control, no
//! password field, no terminal, and nothing done by the person's own hands.
//!
//! The person's typing is told by the monitor's count of keyboard events
//! (`monitor.start` with the `input` hook), which reads no key. A mouse button
//! or a modifier that is down is read for that moment only. The rules are in
//! `namzu_native_core::dictation`.

use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

use namzu_native_core::dictation::{
    DictationPlaceReply, DictationTargetReply, DictationTypeReply, DictationTypeRequest, FieldKind,
    TypeStop, field_kind, is_terminal, page_not_described, same_control, typing_chunks,
};
use namzu_native_core::input::Step;
use namzu_native_core::protocol::{ErrorCode, WireError};
use namzu_native_core::window_id;
use windows::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;

use super::uia::{Focused, Uia};
use super::{enumerate, foreground, monitor, proc, sendinput};

/// How long a browser-engine window is given to describe the page it was just asked about.
const PAGE_WAIT: Duration = Duration::from_millis(500);
const PAGE_POLL: Duration = Duration::from_millis(50);
/// Places kept: a take asks about one, and a newer take about another.
const KEPT: usize = 4;
/// The mouse buttons, and Shift, Control, Alt and the Windows keys.
const HANDS: [u16; 10] = [0x01, 0x02, 0x04, 0x05, 0x06, 0x10, 0x11, 0x12, 0x5B, 0x5C];

#[derive(Clone)]
struct Place {
    token: u64,
    hwnd: u64,
    pid: u32,
    runtime_id: Vec<i32>,
}

/// The places dictations began in.
#[derive(Default)]
pub struct Places(Mutex<(u64, Vec<Place>)>);

impl Places {
    fn lock(&self) -> MutexGuard<'_, (u64, Vec<Place>)> {
        match self.0.lock() {
            Ok(g) => g,
            Err(p) => p.into_inner(),
        }
    }

    fn keep(&self, hwnd: u64, pid: u32, runtime_id: Vec<i32>) -> u64 {
        let mut kept = self.lock();
        kept.0 += 1;
        let token = kept.0;
        if kept.1.len() == KEPT {
            kept.1.remove(0);
        }
        kept.1.push(Place {
            token,
            hwnd,
            pid,
            runtime_id,
        });
        token
    }

    fn find(&self, token: u64) -> Result<Place, WireError> {
        self.lock()
            .1
            .iter()
            .find(|p| p.token == token)
            .cloned()
            .ok_or_else(|| WireError::new(ErrorCode::NotFound, "no such dictation"))
    }
}

/// The window in front, its process and its class.
fn front() -> Option<(u64, u32, String)> {
    let window = foreground::front()?;
    Some((
        enumerate::hwnd_value(window),
        enumerate::pid_of(window),
        enumerate::class_of(window),
    ))
}

/// What has the keyboard in a window of class `window_class`. A browser-engine
/// window describes its page only once asked, so it is asked again for a moment;
/// while it has not, nothing is known of the field.
fn focused(uia: &Uia, window_class: &str) -> Option<Focused> {
    let until = Instant::now() + PAGE_WAIT;
    loop {
        let found = uia.focused()?;
        if !page_not_described(window_class, &found.facts.class_name) {
            return Some(found);
        }
        if Instant::now() >= until {
            return None;
        }
        std::thread::sleep(PAGE_POLL);
    }
}

pub fn target(uia: &Uia, places: &Places) -> DictationTargetReply {
    let Some((hwnd, pid, class)) = front() else {
        return DictationTargetReply {
            token: places.keep(0, 0, Vec::new()),
            field: FieldKind::None,
            terminal: false,
            window_id: None,
            process_id: None,
            process_name: None,
            control_process_name: None,
        };
    };
    let found = focused(uia, &class);
    let element_class = found.as_ref().map_or("", |f| f.facts.class_name.as_str());
    let name = |pid: u32| Some(enumerate::process_name(pid)).filter(|n| !n.is_empty());
    let process_name = name(pid);
    let control_process_name = found
        .as_ref()
        .filter(|f| f.process_id != 0 && f.process_id != pid)
        .and_then(|f| name(f.process_id))
        .filter(|n| Some(n) != process_name.as_ref());
    DictationTargetReply {
        field: field_kind(found.as_ref().map(|f| &f.facts)),
        // Whether the program is an editor is the caller's to say, as the words are typed.
        terminal: is_terminal(&class, element_class, false),
        token: places.keep(hwnd, pid, found.map(|f| f.runtime_id).unwrap_or_default()),
        window_id: Some(window_id::format(hwnd, pid)),
        process_id: Some(pid),
        process_name,
        control_process_name,
    }
}

pub fn place(uia: &Uia, places: &Places, token: u64) -> Result<DictationPlaceReply, WireError> {
    let kept = places.find(token)?;
    // Counted before the field is asked about, so a key pressed meanwhile is seen.
    let revision = monitor::person_keys();
    let elsewhere = DictationPlaceReply {
        same: false,
        field: FieldKind::None,
        before: None,
        revision,
    };
    let Some((hwnd, pid, class)) = front() else {
        return Ok(elsewhere);
    };
    if (hwnd, pid) != (kept.hwnd, kept.pid) {
        return Ok(elsewhere);
    }
    let found = focused(uia, &class);
    if found
        .as_ref()
        .is_some_and(|f| !same_control(&kept.runtime_id, &f.runtime_id))
    {
        return Ok(elsewhere);
    }
    let field = field_kind(found.as_ref().map(|f| &f.facts));
    let before = found
        .filter(|_| field == FieldKind::Text)
        .and_then(|f| f.before_caret());
    Ok(DictationPlaceReply {
        same: true,
        field,
        before,
        revision,
    })
}

fn down(vk: u16) -> bool {
    // SAFETY: a plain call.
    (unsafe { GetAsyncKeyState(i32::from(vk)) } as u16) & 0x8000 != 0
}

/// What stops the next characters from going out.
fn stopped_by(uia: &Uia, kept: &Place, mark: u64, editor: bool) -> Option<TypeStop> {
    if monitor::person_keys() != mark || HANDS.iter().any(|vk| down(*vk)) {
        return Some(TypeStop::Input);
    }
    let Some((hwnd, pid, class)) = front() else {
        return Some(TypeStop::Window);
    };
    if (hwnd, pid) != (kept.hwnd, kept.pid) {
        return Some(TypeStop::Window);
    }
    let Some(found) = uia.focused() else {
        return Some(TypeStop::Secure);
    };
    if found.facts.password != Some(false) {
        return Some(TypeStop::Secure);
    }
    if !same_control(&kept.runtime_id, &found.runtime_id) {
        return Some(TypeStop::Control);
    }
    is_terminal(&class, &found.facts.class_name, editor).then_some(TypeStop::Terminal)
}

/// Types the text into the place kept under the token. `watched` says whether
/// the person's keyboard is being counted; without it nothing is typed.
pub fn type_text(
    uia: &Uia,
    places: &Places,
    r: &DictationTypeRequest,
    watched: bool,
) -> Result<DictationTypeReply, WireError> {
    let chunks = typing_chunks(&r.text).map_err(|m| WireError::new(ErrorCode::BadRequest, m))?;
    let kept = places.find(r.token)?;
    let stop = |typed: u32, why: TypeStop| {
        Ok(DictationTypeReply {
            typed,
            stopped: Some(why),
        })
    };
    // Windows drops keys sent to a program with more rights without saying so,
    // so a level that cannot be read counts as more.
    if proc::elevated(kept.pid, proc::self_integrity()) {
        return stop(0, TypeStop::Elevated);
    }
    if !watched {
        return stop(0, TypeStop::Blocked);
    }
    let mark = r.revision.unwrap_or_else(monitor::person_keys);
    let mut typed = 0u32;
    for chunk in &chunks {
        if let Some(why) = stopped_by(uia, &kept, mark, r.editor) {
            return stop(typed, why);
        }
        let steps: Vec<Step> = chunk
            .iter()
            .flat_map(|&unit| {
                [
                    Step::Unit { unit, up: false },
                    Step::Unit { unit, up: true },
                ]
            })
            .collect();
        let (delivered, sent) = sendinput::send_counted(&steps);
        // Two events a unit.
        typed += delivered / 2;
        if sent.is_err() {
            return stop(typed, TypeStop::Blocked);
        }
    }
    Ok(DictationTypeReply {
        typed,
        stopped: None,
    })
}
