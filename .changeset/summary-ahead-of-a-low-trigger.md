---
'@namzu/sdk': patch
---

A compaction summary is now prepared in the background when the trigger is at or below 80 percent of the window, such as a lower percentage or a smaller summary window you set. Before, no summary was ever prepared there, so the turn that reached the trigger waited for it to be written. It now starts when the context reaches 80 percent of the way to the trigger. Triggers above 80 percent, which includes the defaults of a 200,000-token model, behave as before.
