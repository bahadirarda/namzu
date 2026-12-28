//! The default output muted while a person dictates, by a second run of the helper (see
//! `namzu_native_core::sound`). The second run is what brings the sound back when the
//! helper is killed, as it is when the application that started it ends.

use crate::SOUND_GUARD_ARGUMENT;
use namzu_native_core::sound::{Output, guard};
use std::os::windows::process::CommandExt;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};
use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
use windows::Win32::Media::Audio::{IMMDeviceEnumerator, MMDeviceEnumerator, eConsole, eRender};
use windows::Win32::System::Com::{
    CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx,
};

/// Without it a console child of a helper with no console would open a window.
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// How long the end of a guard is waited for.
const END_WAIT: Duration = Duration::from_secs(2);

struct Endpoint(IAudioEndpointVolume);

impl Output for Endpoint {
    fn muted(&self) -> Option<bool> {
        // SAFETY: a plain call on an interface this holds.
        unsafe { self.0.GetMute() }.ok().map(|m| m.as_bool())
    }

    fn set_muted(&self, muted: bool) {
        // SAFETY: as above; no event context is given.
        let _ = unsafe { self.0.SetMute(muted, std::ptr::null()) };
    }
}

fn default_output() -> windows::core::Result<Endpoint> {
    // SAFETY: COM is initialised on this thread before the enumerator is made.
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
        let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let device = devices.GetDefaultAudioEndpoint(eRender, eConsole)?;
        Ok(Endpoint(device.Activate(CLSCTX_ALL, None)?))
    }
}

/// The whole of the guard's run: muted until stdin ends.
pub fn run_guard() {
    let output = default_output().ok();
    guard(
        output.as_ref().map(|o| o as &dyn Output),
        std::io::stdin().lock(),
    );
}

/// A guard that runs. Dropping it ends it and waits, so the sound is back once it is dropped.
pub struct Quiet(Child);

impl Quiet {
    pub fn start() -> Option<Quiet> {
        Command::new(std::env::current_exe().ok()?)
            .arg(SOUND_GUARD_ARGUMENT)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .ok()
            .map(Quiet)
    }
}

impl Drop for Quiet {
    fn drop(&mut self) {
        drop(self.0.stdin.take());
        let until = Instant::now() + END_WAIT;
        while matches!(self.0.try_wait(), Ok(None)) && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(10));
        }
    }
}
