---
'@namzu/desktop': patch
---

Local speech recognition no longer keeps a list of Turkish connecting words to decide whether a sentence is over. A spoken message now waits longer when the transcript ends on a comma, colon, semicolon, dash or trailing dots, in any language. A sentence that stops on a connecting word with no such mark is now handed on after the ordinary pause, so a pause of about a second or more there can split it into two messages. The ordinary pause is unchanged.
