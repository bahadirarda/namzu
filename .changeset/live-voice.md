---
'@namzu/desktop': patch
---

New in the desktop app: talk to the Computer Use bar. Nothing is heard or shared until you start it.

**Two voice sources.** "On this device" turns speech into text with a downloaded model, and the task runs on your selected model. "Subscription" is a live conversation with ChatGPT and sends your microphone audio there. It needs a paid ChatGPT plan, uses that plan's allowance, and needs "Keep listening after each request" (on by default). Without screen sharing it also needs the Codex CLI installed and signed in (on Windows the `codex.exe` program, not an npm `.cmd` wrapper).

**Screen sharing** is for macOS 15 or later with computer use turned on; the published desktop installer is for Windows, so on a Mac the app has to be built from source. It sends your screen, or your screens when you have several, and your microphone live to ChatGPT, with the ChatGPT sign-in you use in Namzu or Codex. While a denied app shows on a screen, a black picture is sent in its place. "Ask about screen" shares the screen for one typed question, without the microphone and without running anything.

**What else is sent.** A shared-screen session also gets your standing instructions from Settings (the first 4,000 characters), not project instruction files. "Remember recent voice sessions", off by default, adds excerpts of the stored voice history, words you said or typed, tasks, answers and steps: up to 10 entries of 200 characters each from up to 5 sessions of the last 14 days, about 2,600 characters in all, and only from sessions held under the same ChatGPT account.

**Control.** The microphone button starts voice, cancels it while it connects, and then mutes and unmutes (Cmd or Ctrl+Shift+M while the bar has the keyboard); it moves with your level while it hears you. Once you mute, nothing more you say is sent; what you said just before still is. One Stop button, there while voice is on or a task runs, ends the task, voice and screen sharing together. A muted voice with nothing left to do ends by itself, sharing included, after running work is over; its last answer and drawings stay. With "Keep listening after each request" off, the microphone button shows a square that finishes the dictation and sends it, and Escape discards it. Nothing from the microphone is sent while you type in the bar, and while sharing the screen you can say you are done to end the session. The bar remembers your last voice choice, including screen sharing, but listens only when you start it. Choose the microphone in Settings; the system default takes over if it cannot be used.

A dropped or expired session reconnects by itself, up to six times in a row (the count starts again after 30 seconds of listening), and nothing said or shown in the gap is sent. It does not reconnect after a refused sign-in, a used-up allowance, a changed ChatGPT sign-in or an end you asked for. A used-up allowance says when it returns, if the service says.
