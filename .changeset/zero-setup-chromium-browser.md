---
'@namzu/browser': minor
---

With neither Chrome nor Edge on the computer, the first browser launch now downloads Playwright's Chromium (about 150 MB, once) with one line saying so, and starts again, instead of failing with "Run `namzu browser install`". New option `autoInstallChromium` on the host (default true); `NAMZU_BROWSER_AUTO_INSTALL=off` or `autoInstallChromium: false` keeps the earlier error. A failed download says so and still names `namzu browser install`.
