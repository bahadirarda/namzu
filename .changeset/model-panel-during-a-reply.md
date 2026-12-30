---
'@namzu/cli': patch
---

Choosing a model while a reply is running now works like choosing one between replies.

- `/model` shows its panel at once and fills it when the provider's list arrives. Before, nothing was shown until then.
- Enter in that panel saves the model as your default, and `s` uses it in this conversation only. The running reply uses it from its next request either way. Enter used to change this conversation only. A search that starts with the letter `s` is begun with `/`.
- After `/model <name>`, a message that is waiting starts once the name has been looked up, on the new model. It could start on the old one when the reply ended during the look-up.
- When the reply fails, the messages and commands waiting behind it stay held, also when you had chosen another model during it. The switch used to start them.
