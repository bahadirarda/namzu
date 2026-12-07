---
'@namzu/cli': minor
---

New Desktop host method `namzu/prompt-suggestion/ask`: it answers one suggested next message from the small model for the last exchange of a conversation, and nothing when `promptSuggestions` is false, an administrator's machine-wide file sets `promptSuggestionEnabled: false`, the folder is not trusted or no small model is set. Additive; nothing to change for existing callers. The Prompt suggestions setting's description now reads "Suggest a next prompt after Namzu replies. Adds a little to your usage." because Desktop shows suggestions too, and its terminal-app wording about when it applies is unchanged.
