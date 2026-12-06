---
'@namzu/cli': minor
---

New setting `computerUse.foreground` (`ask`, `never`, `allow`; default `ask`, so nothing that works today stops working). Set `never` to keep Namzu off your real keyboard and mouse: a step that can only be done with them is not sent, nothing moves or comes to the front, and Namzu tells you what it could not do. `allow` skips the question and uses them once you have been still for a moment (a run with nobody to ask stays on `ask`). A project file can only tighten it (`allow` to `ask` to `never`); the user file and the managed file set it, and a change applies from the next action. It has a row in Settings under Computer use, "Use my keyboard and mouse".
