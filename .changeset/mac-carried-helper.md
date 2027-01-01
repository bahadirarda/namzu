---
'@namzu/computer-use': minor
---

On macOS, a program that carries the screen control helper already built can name it in `NAMZU_MAC_HELPER` (exported as `MAC_HELPER_APP_ENV`). It is then used as it is: nothing is compiled or signed on the person's Mac, so no Command Line Tools are needed. Without the variable the helper is built from source as before.
