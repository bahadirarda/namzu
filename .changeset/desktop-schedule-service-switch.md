---
'@namzu/desktop': patch
'@namzu/cli': minor
---

The Scheduled tasks page in Namzu Desktop no longer shows a terminal command; a switch "Also run tasks when Namzu is closed" installs or removes the optional schedule service. The desktop host gains the method `namzu/schedule/service/set` (`{ enabled: boolean }`), an additive surface; nothing existing changes.
