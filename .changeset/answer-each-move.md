---
"@namzu/desktop": patch
---

With Full access, a live voice session now answers each pointer move on its own and keeps the pointer where it put it; the person's cursor still does not move. Before this, a move that no click followed waited 15 seconds and then showed "The click was incomplete", and a spoken request that came right after such a move could be dropped without an answer. Now a lone move is answered at once, a scroll or click sent later uses its position, and the command after it runs as it would have without the move. Without Full access nothing changes.
