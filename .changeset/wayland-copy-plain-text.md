---
"@namzu/cli": patch
---

On Linux with Wayland, copied text now pastes into other programs whatever it looks like. `wl-copy` is told the text is plain text, so it no longer guesses a type from the content, which could leave a copied certificate or script unpasteable.
