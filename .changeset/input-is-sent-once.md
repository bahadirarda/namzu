---
"@namzu/computer-use": patch
"@namzu/desktop": patch
---

On Windows and Linux, text and presses that may already have been sent are no longer sent again, and an answer says what is known: sent, not sent, or not known.

On Windows:

- A background `type_text` or key after which the window did not change is no longer sent a second time on the screen. An application that shows input late got the text twice. The result is now `delivered_unverified` and unsafe to repeat; to use the screen, send it with `delivery_mode: "foreground"` after looking.
- Text that was pasted but not yet shown is no longer typed as well. A box that took `set_value` without showing it is not typed into at a caret whose control cannot be read.
- A helper that stops answering during a toggle, a row selection, a menu shortcut or a typed message no longer reads as done or as nothing sent, and nothing else is pressed or typed after it; a batch ends there.
- Typing into a box that is stopped part-way, by the person or a window in the way, is reported as possibly entered, not as nothing sent. A list is read once more before an option is typed into it. A text that could not be read before it was to be changed is reported as not sent. A row selection that fails after it was asked for is no longer called refused.
- A toggle, expand or collapse that shows no change is no longer called safe to repeat (a second toggle undoes the first).
- A classic text box that does not answer a write is no longer read as done: a batch ends there.
- A control press Windows turns away because the window has higher rights is reported as not sent, with that reason.

On Linux, a press or value an application answers late, or a helper that is stopped after it, is now reported as possibly done instead of "Nothing was sent".
