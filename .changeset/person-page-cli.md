---
'@namzu/cli': major
---

With a Namzu Desktop that offers it, "do this on this page" works without an address: the engine reads and uses the page in front of the Browser pane. What changes for conversations in such an app: a site with no rule of its own is asked about once, and one yes then covers reading it, opening it and clicking and typing on that page until it loads another; before, every `browser_act` call and every navigation was asked about. A press that says it sends, deletes or pays is still asked about every time, Full access included, and so is an upload. Opening and acting on this machine's own pages (`localhost`) is no longer asked about. To keep a question for every call, write `"*": "ask"` under `browser.sites`; a written `deny`, `read`, `ask` or `act` rule holds as before. With such an app an empty Namzu tab is no longer opened just by connecting to the pane, its first tab can be closed once it is done with, and new tabs keep the sign-ins of the pane. The terminal and older apps behave as before.

A question about an act on a page now carries the site, the control's name as the page shows it and what would be sent. An act the page or the person has already ruled out is refused without a question.
