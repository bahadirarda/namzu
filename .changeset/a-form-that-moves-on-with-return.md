---
'@namzu/computer-use': patch
'@namzu/cli': patch
'@namzu/desktop': patch
---

On a Mac without the helper app, typed text now pauses a tenth of a second after its first and its last line break before it looks for a password field, so that a form which moves to one on Return has time to do so. Nothing more of the text is typed there. A long run of text with many tabs or line breaks, such as a table, is also given more time, so that it is not cut off partway.
