---
'@namzu/sdk': patch
---

The session index follows its logs more closely. Conversations of a project whose folder was renamed, or of a copied home, are now filed where their logs are, so they are listed under the new name. A conversation deleted in a copied home no longer keeps its row because the original home still has the file. A log deleted while it is being read no longer leaves a row behind or ends a catch-up early, and two processes reading one log no longer leave the index short of its last records.
