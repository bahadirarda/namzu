//! The computer's sound, quieted while a person speaks and put back after.
//!
//! The quiet is held by a second run of the helper, the guard, which mutes and
//! then only waits for its input to end. That happens when the helper lets go
//! of it, and also when the helper is killed, so the sound comes back without
//! any code of the helper having to run.

use std::io::Read;

/// The default output, as far as it can be quieted.
pub trait Output {
    /// Whether it is muted; `None` where the system will not say.
    fn muted(&self) -> Option<bool>;
    fn set_muted(&self, muted: bool);
}

/// Mutes `output` until `input` ends. Only a mute made here is lifted, and only
/// while it still stands: an output the person muted stays muted, and one they
/// unmuted meanwhile is left as it is. The volume is never touched.
pub fn guard(output: Option<&dyn Output>, mut input: impl Read) {
    let held = output.filter(|o| o.muted() == Some(false));
    if let Some(o) = held {
        o.set_muted(true);
    }
    let mut chunk = [0u8; 64];
    loop {
        match input.read(&mut chunk) {
            Ok(0) => break,
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
            Err(_) => break,
        }
    }
    if let Some(o) = held
        && o.muted() == Some(true)
    {
        o.set_muted(false);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};

    struct Fake {
        muted: Cell<Option<bool>>,
        set: RefCell<Vec<bool>>,
    }

    impl Fake {
        fn new(muted: Option<bool>) -> Fake {
            Fake {
                muted: Cell::new(muted),
                set: RefCell::new(Vec::new()),
            }
        }
    }

    impl Output for Fake {
        fn muted(&self) -> Option<bool> {
            self.muted.get()
        }
        fn set_muted(&self, muted: bool) {
            self.muted.set(Some(muted));
            self.set.borrow_mut().push(muted);
        }
    }

    /// An input that does something while the guard waits, then ends.
    struct While<F: FnMut()>(F, bool);

    impl<F: FnMut()> Read for While<F> {
        fn read(&mut self, _buf: &mut [u8]) -> std::io::Result<usize> {
            if std::mem::replace(&mut self.1, true) {
                return Ok(0);
            }
            (self.0)();
            Err(std::io::ErrorKind::Interrupted.into())
        }
    }

    #[test]
    fn mutes_for_as_long_as_its_input_lasts() {
        let out = Fake::new(Some(false));
        guard(
            Some(&out),
            While(|| assert_eq!(out.muted(), Some(true)), false),
        );
        assert_eq!(*out.set.borrow(), [true, false]);
    }

    #[test]
    fn leaves_what_the_person_set() {
        let muted = Fake::new(Some(true));
        guard(Some(&muted), std::io::empty());
        assert!(muted.set.borrow().is_empty());

        let unmuted = Fake::new(Some(false));
        guard(
            Some(&unmuted),
            While(|| unmuted.muted.set(Some(false)), false),
        );
        assert_eq!(*unmuted.set.borrow(), [true]);
    }

    #[test]
    fn does_nothing_where_the_output_will_not_say() {
        let silent = Fake::new(None);
        guard(Some(&silent), std::io::empty());
        assert!(silent.set.borrow().is_empty());
        guard(None, std::io::empty());
    }
}
