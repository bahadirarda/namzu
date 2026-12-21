---
"@namzu/desktop": patch
---

When the shared screen's picture stops during a live voice session, the pointer, keyboard and timing commands still waiting from before are now answered as skipped (`stale_context`) without being sent, and any keys the session was holding are let go while it waits for a new frame. Before, they went on running against a picture the model could no longer see.
