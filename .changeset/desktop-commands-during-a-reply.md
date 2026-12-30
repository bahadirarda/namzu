---
'@namzu/desktop': patch
---

While a reply is running you can now change how long the model thinks and the speed: with `/effort high`, with `/effort` and its slider, with the keys you gave to effort, or with the speed button. The next message you send takes the new ones, also when it is added to the running reply. Before, `/effort high` typed during a reply was sent to the model as a message.

`/model` followed by a name chooses that model, during a reply too; the line stays in the box until the model is chosen, and a name that is not in the lists is said. A command that cannot run yet, such as `/fork` during a reply, stays in the box and says why instead of being sent.
