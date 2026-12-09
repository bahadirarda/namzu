---
'@namzu/sdk': major
---

`agent()` in a workflow script, called without a `label`, now returns a row title made of the first words of the prompt's first sentence (at most five words and 40 characters, no trailing punctuation, `Agent <n>` when there are none). A label that is only a kind and a number (`research:3`) is replaced the same way. It used to be the first 60 characters of the prompt cut anywhere. A caller that reads the label back, for example a test that expects the 60-character form, should read the new form or pass its own `label`.
