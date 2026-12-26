---
'@namzu/cli': major
---

In the terminal, a usage limit the service gave a time for is now waited out: the work goes on by
itself at that time.

Before, a rate limit that outlasted the retries paused the reply until you pressed Enter, and a
spent allowance ended it. Now the footer says `Continues at <time> · enter try now · esc stop`.
When the limit hits, Namzu continues the paused reply, or sends your message again after a spent
allowance, at that time, without adding it to the conversation a second time; the offer to use
another account stays. Esc, a new message, another
account or closing Namzu cancels the wait, and it goes on by itself at most three times in a row before it
waits for you. To keep a reply waiting for you as before, press Esc. A limit with no time named behaves as it
did. Switching accounts after a spent allowance now sends only the message that failed, not an
earlier one you typed.
