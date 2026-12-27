---
'@namzu/cli': major
---

A session now fetches Namzu's Python by itself when the computer has none, and `namzu runtime setup` can end with a failure code.

- An interactive terminal session, `namzu exec` and a conversation in the desktop app start the fetch in the background, without asking, into `~/.namzu/runtimes`; a copy of the app that carries its own Python fetches nothing. The download is 68 to 98 MB, from the GitHub release `runtime-v1.0.0` of the Namzu repository, for macOS (arm64 and x64), Windows (arm64 and x64) and Linux x64; there is none for other computers. Only a file that matches the size and SHA-256 built into the release is used. A command that ends before the download does stops it, and the next one starts it again from the beginning.
- `namzu runtime setup` now runs the same fetch, shows progress and waits. It exits 1 when Python cannot be set up, for example when the download fails or there is none for this computer: before, it printed a notice and exited 0. A script that must not fail there should run `namzu runtime status`, which still exits 0 when no Python is installed, or ignore the exit code of `setup`.
- While Python is missing and the shell tool runs on this computer, the model is told whether it is being set up, why the download failed, or that it is not available. The `document` and `pdf` skills no longer promise Python when it is not there, or tell the person to reinstall the app or run setup. They also no longer name `matplotlib`, which the runtime does not include: a chart in Word is drawn with Pillow, one in a PDF with reportlab.
