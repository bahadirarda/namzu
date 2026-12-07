---
'@namzu/desktop': patch
---

A project no longer needs a folder. New project, with no folder added, makes a project that works in its own files folder under the Namzu home, instead of a `New project` folder in Documents; its home shows a "No folder yet" chip and card, and "Give access to a folder" adds one (the same folder step as Project settings, Environment). A folder project opens as before with its folder. The project list is now a record written beside `projects.json` and `project-access.json`, which stay as they are, so an older Namzu opens the same folder projects; deleting `project-records.json` builds the record again from them. The Default projects folder setting no longer decides where new projects go.
