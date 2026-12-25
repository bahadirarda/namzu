---
'@namzu/desktop': patch
---

Pressing a microphone now listens, without Namzu asking first. The "Turn on voice input?" card and the "Microphone access" switch in Settings are gone: only Namzu's own windows may open the microphone, for audio only, and whether Namzu may use it at all is what your system allows. A Mac asks the first time; on Windows the system's microphone privacy setting decides. When the system has refused, the message says so and offers to open the system's microphone settings.
