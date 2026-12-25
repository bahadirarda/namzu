---
'@namzu/cli': major
---

**What changes in Full access:** a computer action no longer shows an approval card. One that one of your own `ask` rules or a hook asks about is not run, and the model is told why; turn Full access off to review it, or change the rule. A program that drives `namzu acp` gets no permission request for such an action either.

In the terminal app, the "use the screen" and "click and type in this browser" questions are now answered yes in Full access, for that once, and nothing of them is kept after you leave the mode; turn Full access off to be asked. The question before screenshots go to a model of another provider is still asked. Other tools keep their own rules.
