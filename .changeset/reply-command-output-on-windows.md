---
'@namzu/cli': patch
'@namzu/desktop': patch
---

On Windows, a command run from its box in a reply now shows what it prints under the box. The terminal opened for such a command is started with the console host that the terminal binding carries instead of the one Windows ships, which passed the marks around the output on ahead of text it had not drawn yet, so the box showed nothing or only part of it. Where the carried host does not start (a missing file, or a machine that refuses to run it), the terminal starts on the Windows one and the engine logs it. Every other terminal is unchanged.
