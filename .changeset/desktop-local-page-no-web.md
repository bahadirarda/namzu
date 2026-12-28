---
'@namzu/desktop': patch
---

A local page that Namzu opens by itself (a file it just wrote, or one its own browsing goes to) now has no web access: its requests, links and pop-ups to the web are not followed, and a notice offers "Allow web access". In your own tabs such a page is shown apart from your web browsing, where no connection leaves the computer; the name of a server such a page asks for can still be looked up. "Allow web access" holds for the file as it reads then and until the app is closed: a changed file, and the same file after a restart, asks again. Pages you open yourself load as before.
