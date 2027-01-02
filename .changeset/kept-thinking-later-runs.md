---
"@namzu/sdk": minor
---

A conversation that changed is no longer refused again at every message where the service cannot drop the old thinking itself (cloud hosts and relaying services). The first reply kept after such a refusal records it in `AssistantMessage.source.droppedEarlierThinking`, and later runs of the same conversation leave that earlier thinking out of their first request to the same provider and model. Stored messages keep their thinking. Nothing to change in a caller that stores messages as the SDK returns them.
