---
'@namzu/desktop': patch
'@namzu/cli': patch
---

A live voice and screen session that loses its connection, is closed by the service or expires now opens a new one by itself. The bar counts down to each attempt (1, 2, 4, 8, 10 and 10 seconds), and Escape or its stop button ends voice. The microphone and the shared screen stay on as you chose them, and nothing said or shown during the gap is sent. A refused sign-in, a used-up allowance or an end you asked for does not reconnect.

The new session is told what was last asked of the old one and which steps are known to have run, including short excerpts of text it typed, and to check the screen before repeating anything. If work was cut off, it goes on with it without being asked again.
