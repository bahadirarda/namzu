---
'@namzu/desktop': patch
'@namzu/cli': minor
---

Live voice with Full access now asks before a key or a click that would send,
delete or pay, not only before a named button. The card has one line for what
will be done and where, with secrets hidden, and one that says why it asks.

The card is answered with its buttons; nothing you say counts as a yes. A reply
the model gives meanwhile shows under the card, which stays until you answer it
or ask for something else.

A card no longer goes away by itself, after 30 seconds or otherwise. A card that
is not answered never counts as a yes. A yes presses only if you have not used the
computer for anything else since you were asked, and a named button or a key only
if what it was asked about is still there. While a card waits, no other click or
key of the model goes past it.

The command line's control bar host accepts a `describe` request from the app
that only reads what a press would reach.
