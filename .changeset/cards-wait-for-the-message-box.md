---
'@namzu/cli': patch
---

A card no longer takes the keyboard while you are typing. In the terminal, a
permission request, a question from the model, a plan to approve, a scheduled
task or a skill to save that arrives while the message box holds something
unsent (text, spaces included, an attachment or a picture still loading, a `!`
line or an open history search, in the main box or the side conversation's) now
waits: what you type stays in the box and decides nothing, a line says something
is waiting, and the card appears once you send or clear the box. A picker, panel
or editor your message opened stays in front until you close it. With an empty
box a card appears at once, as before.

A message sent with Enter while a card waits does not join the running reply, so
it does not close the request you have not seen: it takes its turn in the queue,
behind what already waits. Send-now works as before. Ctrl+C still stops a
running turn or `!` command; with nothing running it clears the box first, which
brings the card up. A question that had to wait takes a choice only after the
same short beat a permission request does, so a second Enter does not answer it.

Two questions, or two scheduled task reviews, asked while the first has not been
answered or seen are now shown one after the other instead of the second taking
the first one's place. A plan and a question are no longer on screen together.
