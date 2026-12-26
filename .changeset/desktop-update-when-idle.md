---
'@namzu/desktop': patch
---

Settings > Desktop > Updates has a new switch, "Update when the computer is idle", off by default. When on, a downloaded update restarts Namzu after an hour without use. It waits for everything "Restart to update" waits for and also while a message is unsent or waiting, or a browser download or a model download is running; it is called off if you come back while it is being prepared, and after a restart that fails it waits until you have used the computer again.
