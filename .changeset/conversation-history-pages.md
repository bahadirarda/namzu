---
"@namzu/cli": minor
---

The history a desktop application reads is no longer cut to the latest part for good. `namzu/conversations/history` takes an optional `before` position and answers with the page of up to 200 messages that ends there, and reports in `start` how many messages stand before the page. A page now begins at the start of a turn where it can, and no message is cut short only because the page ran out of room.

The history now holds every message of the conversation, including the ones a shortening took out of what the model reads. Those are marked `shortened`: they can be read, but not forked or rewound from. A message longer than 32,000 characters is marked `clipped`, and the new `namzu/conversations/message` method returns it in full.
