---
'@namzu/cli': minor
---

The desktop engine (`namzu acp`) serves the desktop app's Computer Use bar and live voice. The terminal gains no new command.

New methods: `namzu/computer/session` (a private, unsaved conversation for computer tasks), `namzu/computer/screen_voice`, `namzu/computer/live-select`, `namzu/computer/live-input`, `namzu/computer/live-escapes`, `namzu/computer/live-stop`, `namzu/computer/live-end` and `namzu/computer/answered`.

- `screen_voice` opens a ChatGPT live session with the engine's ChatGPT sign-in, on a paid plan. A live conversation also sends the voice service your standing instructions (up to 4,000 characters) and, when `recall` is given, what was kept of earlier sessions of that account. With `question` it sends that one question about the screen instead, without either. It also takes optional `resume` and `draws: ["ink"]`. Where trying again cannot help it answers `refused: "signin"` or `"allowance"` (with `resetsAt` when known); a first request that finds no usable sign-in or paid plan gets an empty object.
- `live-input` needs a session opened with Full access. It refuses terminals, remote desktops and denied apps as the input requires, and marks a request refused before sending with `data.notSent: true`; treat any other failure as possibly sent.
