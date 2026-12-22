---
"@namzu/desktop": patch
"@namzu/cli": patch
---

Live voice with screen sharing, fixed where the bar or a panel could mislead you.

- A panel on the screen takes your presses from the moment it appears, and pressing on it no longer hides what you type or do on the keyboard meanwhile.
- A request you typed is carried over a reconnect only after the service has taken it, and it is kept in full when a task starts.
- With Full access, work planned for a request that got no reply is no longer run after you have asked for something else.
- The bar does not say the microphone or the screen are not being sent while they are: a pause silences the microphone at once, and during a reconnect attempt it says that sharing is starting.
- A default microphone chosen while another one was being opened is followed.
- A warning that something could not be verified stays until you dismiss it. Draft refusals you can act on are shown again.
- What you type next is no longer treated as finished when the previous request has been sent, and a correction that was sent as a request leaves the field.
- Long freehand drawings stay responsive.
