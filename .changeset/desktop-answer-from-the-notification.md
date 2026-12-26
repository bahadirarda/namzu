---
'@namzu/desktop': patch
---

A permission notification now says what is asked, and can be answered from where it shows. It names the command, file or address ("Allow Namzu to run pnpm test?") and, on macOS and Windows, carries Allow once and Deny. Both answer the same card the window shows; a press on a request that is already answered does nothing.

The buttons are there only when the line says the whole request and one yes covers one step. A request with no buttons is answered on its card: a command that is long, deletes, runs in another folder or has spacing a line cannot show, anything Namzu asks about every time, a connector, browser or computer action, a message, a setting change, a workflow, a plan and a question. A question notification now shows the question.

While the screen is locked a notification names no command, file or question and has no buttons, and one already showing is replaced by one that says neither. Allow once pressed after the notification has left the screen, or while the agent is using your computer, opens the card instead of answering it.

To keep commands, file names and questions out of notifications altogether, set Settings, Notifications, Permission requests and Questions to Badge only or Off.
