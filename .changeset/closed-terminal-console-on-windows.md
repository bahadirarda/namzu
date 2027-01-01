---
'@namzu/cli': patch
'@namzu/desktop': patch
---

On Windows, closing a terminal yourself after its program has ended now closes its console as well. A program that was left running on that console (started with `start /b`, say) ends then, as it does when you close a running terminal. Where the console host Windows ships leaves once its input closes (Windows Server 2025; not Server 2022), the `conhost.exe` that the ended terminal left behind goes with it. An ended terminal that is let go of without you closing it ends nothing: when the limit of 16 terminals forgets an old one, when a finished update closes its own tab, or when a project or worktree is removed.
