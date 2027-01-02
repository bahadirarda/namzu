---
"@namzu/cli": minor
---

In full-screen mode on a terminal of at least 100 columns, `/diff` now shows the uncommitted changes beside the conversation instead of over it. The reply goes on and your draft stays. Every changed file is listed with its counts, a click on one goes to it, and the left and right arrows go between the session's repositories and the last reply's changes. `/diff` again, `Esc` or `ctrl+x x` closes it. On a narrower terminal and outside full-screen mode `/diff` opens the screen it always opened.

The changes are read again after each step of the reply that may have changed a file, after each step of an agent, as a reply ends, and after your own `!` commands. You stay at the file and the line you were reading. When that line itself was changed, or lines both above and below it at once, you stay near it. Reading the changes never writes to the repository, so it does not get in the way of a `git` command of the reply.

`ctrl+x left` gives what is beside the conversation more room and `ctrl+x right` less, for a file as well. Both keys can be changed in the keybindings file.

`/diff` now keeps your permission rules for reading: a file they refuse is named, and its lines are not shown.
