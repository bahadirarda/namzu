---
'@namzu/desktop': patch
'@namzu/cli': minor
---

Live voice keeps working on what you asked for. When the live session is replaced or loses its
connection, the next one is given the memory of the work that this computer kept (in memory only,
until you quit, clear the voice history or sign in with another account) and goes on with the
unfinished tasks by itself. A question or a remark in between no longer ends the request under way,
typed words no longer report a planned step as interrupted, a command the service takes back no
longer stops a running task it did not start, and a task you stopped with Escape, Stop or by saying
so stays stopped. Long sessions keep their context within its limit, also with a very long typed
message, of which the start and the end are then told.

Words you type while a text is going out now end it, so that the rest of it, a Return included, is
not sent. With "Remember recent voice sessions" off, a voice session you start yourself is given
nothing of earlier ones. Nothing of a lost session is handed to another sign-in, and clearing the
voice history also clears what a replacing session would be told.

A desktop app and an engine of different versions keep working together: without the memory on
either side, a session behaves as before.
