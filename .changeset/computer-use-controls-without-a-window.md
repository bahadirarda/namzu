---
'@namzu/sdk': patch
---

A control from a `ui_snapshot` that named its application but no window is now judged by that application, also where `ui_do` chooses it, and no longer by the last screenshot or the window in front. A browser control of this kind follows the Browser windows setting; under Ask me it is matched to that browser's listed window, and refused where none can be told.
