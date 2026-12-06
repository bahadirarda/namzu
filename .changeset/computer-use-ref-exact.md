---
'@namzu/computer-use': patch
---

On Windows, a ref from `ui_snapshot` now keeps pointing at the control it named after the window changes. Two controls with the same role and name and no automation id (a search box in a title bar and in a side bar) are told apart by the containers they sit in and their number among the twins, so `ui_act` no longer answers `AMBIGUOUS_TARGET` for a ref you passed. A control whose twin was removed answers `STALE_REF`; a real tie names up to four candidates with refs to use next. No call changes.
