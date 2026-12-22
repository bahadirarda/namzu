---
'@namzu/desktop': patch
---

Live voice: text written on the screen now uses the system font, wraps at the right edge of the screen and, where a background is on, sits in a padded rounded box with a soft shadow; turning a background on without a color gives the system's own. Labels lose their outline. Words that were still arriving no longer stay on screen when their command is refused, a safety check starts or the session is replaced, and text with nothing visible in it draws nothing. An empty or missing text no longer ends the session, and commands with extra or null fields, or with a raw line break inside a text, are now accepted. With Full access, a text command that is not wrapped in an object is typed as it is, so a reply the model forgets to wrap goes into the focused field.
