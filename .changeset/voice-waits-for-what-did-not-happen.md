---
'@namzu/desktop': patch
---

Live voice sends nothing that depended on a step which did not happen. After you stop it, after a command
fails or a click cannot be made, keys and text of the same reply or without a newer picture stay unsent
until you ask again. A request that was waiting and cannot run is named in the bar.

Also: typed words are put back in the box when the connection drops before they were confirmed; muted
speech stays out of the history and out of the next request; replies pair again after a mute; changing the
microphone applies to local listening; a chosen microphone that gives nothing is replaced by the default;
a refusal of the voice service ends voice instead of retrying; a change of ChatGPT workspace ends voice.
