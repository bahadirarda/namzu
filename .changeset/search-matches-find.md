---
"@namzu/sdk": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

Conversation search now finds accented words in replies the way Find does, so `calisma` matches `çalışma`. It no longer returns a reply that was replaced by editing a message that held only attachments, and Find no longer counts the hints under waiting messages.

SDK: evidence search takes two new optional fields. `foldText` ignores accents, the dotted and dotless i and the length of white space, and checks every part without index narrowing. `sources` limits the search to the named sources. Both are off by default.
