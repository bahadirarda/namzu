---
'@namzu/desktop': patch
---

New in the desktop app: the Computer Use bar, a small floating bar where you type or say a task for your computer, which **starts with Full access on: it acts without asking before each step, sending and deleting included**, except that in a live voice session a press the voice model marks as sending, deleting, paying or the like still waits for your yes (that mark is the model's judgment, not a guarantee), and you can turn Full access off in Settings, Computer use.

- Open it with the Computer Use button. With Full access off, tasks ask before they act, and turning it on again asks you to confirm. Denied apps stay refused either way. An older version of the app does not keep this setting: if you go back, change a setting there and update again, Full access is on.
- It needs computer use turned on (off by default), and the permissions your operating system asks for.
- Tasks run on the model you chose in Namzu, or on the screen model set under Computer use in Settings, so screenshots may go to that model's provider. In `decision` mode the words of your request can also go to the decision service, which picks the model.
- A task, its follow-ups and its queued requests stay in the bar, outside your conversation list. Closing the bar drops queued requests; words you typed and did not send come back when you open it again, until you quit Namzu.
- The bar keeps a history of what was asked, answered and done in a file on this computer: words and steps, no pictures or sound, with what looks like a secret taken out. Its History button opens and clears it. Excerpts of it are sent to ChatGPT, in later subscription voice sessions, only if you turn on "Remember recent voice sessions" (off by default). "Show the last answer" and "Search answers for total" (or their Turkish forms) look through the latest replies without asking a model.
- Stop with the Stop button: it ends the running task and, where voice is on, voice and screen sharing with it. On macOS (the app has to be built from source there), Command+Shift+Period stops everything Namzu is doing on the computer, from any app, and Control+Option+B opens or hides the bar (during a live voice session it ends the session). "Start talking shortcut" (macOS and Windows) opens the bar and starts listening; it is off until you set it. All three can be changed, and a key macOS already uses is not taken.
- On macOS, "Namzu Computer Use" shows in the Dock and the app switcher once you open the bar or a live voice session, with Show and Stop in its menu. Quitting it lets go of held keys, ends voice and closes the bar.
- Settings can put the bar's controls beside the camera notch (off by default) and turn off its listening sounds (on by default).

To not use it, do not open it, or leave computer use off.
