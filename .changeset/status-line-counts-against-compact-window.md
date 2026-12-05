---
'@namzu/cli': patch
---

The status line's `context_window.used_percentage` and `remaining_percentage` now divide by the auto-compact size when the session has one, so a status line script and `/context` report the same share at the same moment. `context_window_size` stays the model's full window, and `total_input_tokens` stays the token count. A script that wants the share the model's own window would give can divide `total_input_tokens` by `context_window_size` itself.
