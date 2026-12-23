---
'@namzu/desktop': patch
'@namzu/cli': minor
'@namzu/computer-use': minor
---

The Denied apps list is kept in more places. A screen recording (Windows) keeps no picture while a listed app is on the recorded display, and nothing done in that app. While the list cannot be read it keeps no picture and nothing you say, point at or type. It goes on by itself once the list can be read, and the review says why it paused. The list counts for the project the recording was started from and the project of the conversation in front. Without a trusted project, a recording keeps nothing when your own or the computer's settings name a Denied apps list.

`@namzu/cli` answers `namzu/computer/denied-apps` with the list alone, and `@namzu/computer-use` exports `createNativeScreenAreaReader`, which reads where the windows are through the Windows helper.
