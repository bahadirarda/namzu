---
'@namzu/desktop': patch
---

A file you save while a reply is running is no longer listed under Outputs as if Namzu had made it. In a project folder, or a folder you added to it, a file counts when the reply wrote it, handed it over, or ran something and named the file in a command or in its answer. What a command only prints does not name a file, so a listing or a status check no longer adds your files, and a script that writes a file without ever naming it is no longer listed by itself. A reply that ran nothing adds no files, and a file saved after a reply ended is not counted for it, also while a command it started is still running.
