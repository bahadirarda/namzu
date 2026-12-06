---
"@namzu/sdk": patch
"@namzu/browser": patch
---

`present_file` now accepts a single `path`, a bare string or a JSON list written as text, instead of refusing them. Tool-input messages say "too many entries" or "too long" for a list or text over its limit, and show an example when a list or object field got the wrong type. A browser `navigate` or `tabs new` that fails comes back as a failure marked NOT LOADED, and a pane that cannot open tabs uses the tab it already has. No change needed on your side.
