---
'@namzu/desktop': patch
---

Live voice on macOS: saying stop is no longer lost beside other replies, and only a real stop holds your next request back.

- A spoken stop now stops the work also while a typed question waits for its answer, after that answer, and when it arrives together with other replies. Before, it could be answered as done while queued keys, clicks or typing still went out.
- A command the service takes back, a picture that returns after a gap, an allowed safety check and a command refused because a key is held no longer make the following commands be skipped as outdated.
- A key held for Namzu comes up when asked while a typed question waits, and when a late release cannot be matched with it. A button released during a question comes up where the drag started, without a drop.
- Typing appears as it arrives again after a stop, in sessions that do not say when their pictures were taken.
