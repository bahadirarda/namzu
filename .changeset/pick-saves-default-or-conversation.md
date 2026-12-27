---
"@namzu/cli": major
---

In the reasoning-effort list (`/effort`), Enter now saves the picked level as your default (the `effort` key of your user config; `default` removes it). It used to hold the level to the running conversation only. Press `s` instead to keep the old behaviour. `/effort <level>` still changes this conversation only, and a Pal conversation and the list that follows an `s` model pick save nothing. A new conversation (`/new`, `/clear`) goes back from an `s` pick to what it stood in for.

In the model picker (`/model`), Enter still saves the model as your default and now says so; the new `s` key uses the highlighted model in this conversation only. Because `s` is a key there, start a search for a name beginning with `s` with `/`.
