---
'@namzu/desktop': patch
---

On a model whose window is over 432,000 tokens, a conversation with no summary size chosen is now summarised near 367,000 tokens. The context panel measures against a 400,000-token window, and the summary size menu shows **Auto (400K)** as recommended. Pick **1M** there to keep summarising near the end of the model's window.
