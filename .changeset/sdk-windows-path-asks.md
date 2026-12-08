---
'@namzu/sdk': minor
---

On Windows, a path the model gives that hides what it names (a `\\?\` or `\\.\` device form, a network path, a `:` after the drive, an 8.3 short name, a trailing dot or space, a DOS device name such as `NUL`, or a run of three or more dots) now asks the person instead of passing as inside the session folders. This applies to the file tools and the `bash` and `powershell` path readers on Windows hosts; other systems are unchanged. A tool call that used such a spelling inside the working folder now needs a yes: spell the path in full. Git Bash on Windows also keeps its folder between `bash` calls like a POSIX shell does, read back with `pwd -PW`; a folder with a hiding spelling is not carried.
