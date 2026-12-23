---
'@namzu/desktop': patch
---

Live voice does not send what was planned on a step which did not happen. After you stop it, or a command
fails, what was chosen on an older picture is not sent, and what does not say which picture it was chosen on
is held for two seconds. After a task that could not be done, this goes for keys and text only: a click or a
shortcut still runs. A request that was waiting and cannot run is named in the bar.

Also: typed words are put back in the box when the connection drops before they were confirmed; muted
speech stays out of the history and out of the next request; replies pair again after a mute; changing the
microphone applies to local listening; a chosen microphone that gives nothing is replaced by the default;
a refusal of the voice service ends voice instead of retrying; a change of ChatGPT workspace ends voice.
