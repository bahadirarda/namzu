---
'@namzu/cli': minor
---

The terminal's tab title now says when a conversation is waiting for you. While a
permission question, a question from the model, a plan, a scheduled task or a
skill to save is open, an offer or "Continue the saved goal?" waits for an
answer, or a card waits for you to send or clear the message box, the
title reads "● Waiting for you · <conversation name>" instead of the busy or idle
mark. The mark blinks about once a second; with reduced motion, or inside tmux,
screen or Zellij, it stays steady.

The title is also written again on the default and hosted screens, where it had
not been written at all: expect the tab to show the conversation's name and the
busy mark. `NAMZU_DISABLE_TERMINAL_TITLE=1` turns every title write off.
