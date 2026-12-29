---
'@namzu/desktop': patch
---

Right-clicking a project behaves properly now.

- A second right-click, with a menu still open, gives the keyboard to the new menu. Enter no longer pressed the row behind it.
- On a Mac, a right press held for more than half a second no longer loses the menu when the button is let go in place.
- A press beside an open menu only closes it. It no longer also folded the sidebar, closed a panel or wrote a suggestion into the message box.
- A right-click on a project's hover card reaches the row under the card, which is the one aimed at, instead of opening the menu of the project above it.
- No second, identical menu from a right-click inside a menu, and no system "Copy" menu from a right-click beside a row.
- "Reveal in Finder" or "Open in File Explorer" is left out for a folder that is not trusted now.
- A card on the Projects page, and a project whose folder is gone, have the menu too.
- After Pin, Move up, Move down, Reset order, Move to section, Reveal or Remove, the keyboard stays on a project row, and closing a menu no longer raises the hover card.
- On a Mac, Shift+F10 opens the menu of a focused project or conversation.
- "Move to section" > "New section" keeps the keyboard in the name field, so typing and Enter no longer go to the row behind the dialog.
- A right-click made while another menu is open (the message box's "+", "More options" and the like) gives the keyboard to the menu it opens.
- A right-click on the button of an open row menu no longer puts a second copy of the menu on top.
- On a Mac, a pointer that slips during a quick right-click no longer picks a menu item.
- Closing Project settings from the keyboard, or coming back to the window, no longer raises a project's hover card.
- A project moved into a folded section, and a conversation pinned from its menu, no longer leave the keyboard nowhere or on another row.
