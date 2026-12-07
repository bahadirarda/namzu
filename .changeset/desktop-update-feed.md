---
'@namzu/desktop': patch
---

Updates work again. Desktop 0.8.51 to 0.8.54 shipped without an update feed, so Settings said "This copy can't update itself" and no copy received updates. The feed is now written into every packed copy and the build refuses to produce one without it, and a copy with no feed in its files uses the built-in one. Copies on 0.8.51 to 0.8.54 cannot fetch this fix themselves: install the new version by hand once; after that updates arrive in the background again.
