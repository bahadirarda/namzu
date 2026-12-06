---
'@namzu/sdk': patch
'@namzu/desktop': patch
---

`computer_use` now reads `action` as `type`, so a model that names the operation `action` is no longer sent back to retry; a call naming two different operations is refused with a plain message. A request the tool refuses now says what was wrong ("The request named a field the tool doesn't know: action") instead of "Namzu sent the tool a request it couldn't read".
