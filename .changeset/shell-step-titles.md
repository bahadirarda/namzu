---
'@namzu/sdk': patch
'@namzu/desktop': patch
---

The `bash` and `powershell` tools now ask the model for a short active-voice description of every command, in the person's language, without the command's own words, flags or paths; the field stays optional and a call without one still runs. Desktop titles a command's step in the tense of the moment ("Running the tests" while it runs, "Ran the tests" when done) for a listed set of verbs, and a Turkish description with a known verb in its own endings; any other description reads as written. The row mutes only the verb found in the title (the last word of a Turkish one), and nothing when none is known. Nothing to change in a host.
