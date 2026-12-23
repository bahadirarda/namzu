---
'@namzu/desktop': patch
---

Live voice with screen control no longer ends when a command is refused. The result told to the voice service now carries only its status and code, not an explanatory sentence, which the service rejected by ending the session. Until the accepted form is known, the voice model is not told why a command was refused, or that you cleared, moved or closed a drawing. The diagnostics log also tells apart a refusal because the app is not allowed from one because the window was covered or gone.
