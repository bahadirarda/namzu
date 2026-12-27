---
'@namzu/desktop': patch
---

Each step line in a conversation now says what happened to it. A step that failed, was stopped or was skipped keeps the words of the attempt ("Running a command", "Using tracker: delete board", "Searching the web for …") with one status word beside it, and only a finished step is told in the past. A search that simply found nothing is no longer marked as unfinished: its line says "no matches found" and its output carries the same note. A refused or declined step names what was refused on its line. A failed or stopped helper says so, a background command ended by a signal reads as failed, a background command says what its job is doing beside its command, and a step for a tool that does not exist names it and opens to what was asked.

Screen, browser and file-sharing steps are worded in the tense of how they stand, connector steps name what they acted on, commands without a description get plain words for commits, pushes, skill scripts and the date, and a reopened conversation keeps these words, including a command's description and whether Stop ended it.
