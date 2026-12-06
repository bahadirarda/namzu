---
'@namzu/computer-use': minor
---

Computer use now shows a run-wide signal. New exports: `RunScope`, the types `RunState`, `RunEndReason` and `ScreenSignal`, and `SCREEN_SIGNAL_ENV`. The host has a `run` property and the options `onRunState` and `screenSignal`. With `NAMZU_NATIVE_HELPER` set, the native helper draws a click-through glow along the edge of every monitor from the first computer call of a turn until the turn ends. It dims while the model thinks between steps and is kept out of screenshots. Nothing breaks; existing options and exports are unchanged. To switch the glow off, pass `screenSignal: false` or set `NAMZU_COMPUTER_USE_SCREEN_SIGNAL=off`.
