---
'@namzu/cli': major
---

**Changed default:** with no summary size chosen, or with `auto`, a conversation on a model whose window is over 432,000 tokens is now summarised at 367,000 tokens (a 400,000-token summary window) instead of near the window's end (967,000 on a 1M model). While automatic compaction is on, both context meters measure against that 400,000-token window. Windows of 432,000 tokens and under are unchanged.

This also changes what `auto` means where it is picked for a model (`autoCompactByModel`, or **Auto** in the desktop app's summary size menu): it is now the same as choosing nothing, not the model's whole window. To keep the old behaviour for a model, pick **1M** for it in that menu, or write it in your user config as `autoCompactByModel: { "<provider>/<model>": 1000000 }`. To cover every model at once instead, set `compaction.autoCompactWindowTokens` to `1000000` or start with `NAMZU_AUTO_COMPACT_WINDOW=1m` (a window over 1,000,000 tokens then summarises at 967,000). A percentage (`compaction.autoCompactPercent`), a size picked for the model and `/autocompact <size>` decide as before, and a provider's own compaction limit still caps any size.

`/autocompact` now names that size before the first reply too, where the model's window is known.
