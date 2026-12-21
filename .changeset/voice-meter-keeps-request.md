---
"@namzu/desktop": patch
---

In a live voice session on the Computer Use bar, a spoken request is no longer lost when a steady low sound starts after it in the first moments of listening. The bar's microphone meter learns the room's background during that time. A fan or hum that crossed the meter's fixed starting level before it was learnt counted as a new utterance and took the place of the finished request. When the meter then recognised it as background, it dropped it and kept nothing, so the session's next command could be refused with "The screen image was out of date or unavailable" although the picture was current.

Now, when the meter finds that such a run was only background, the request before it is the latest one again, within its usual six seconds. This happens only if nothing has read the dropped run's turn number yet, so a turn number the bar has already handed out never goes back down. A steady fan on its own still never makes a request. A soft utterance with no clear speech in it, or one that runs straight into the hum with no pause, is still dropped, as before.

For local voice checks (an unpackaged build with `NAMZU_VOICE_CHECK=1`), three new meter words are recorded: `finishedReplaced`, `speechRetracted` and `speechRestored`. They carry no sound, text or levels.
