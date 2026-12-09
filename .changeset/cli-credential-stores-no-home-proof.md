---
'@namzu/cli': patch
---

On Windows, signing in to Claude or ChatGPT, saving an API key and saving settings no longer ask Windows to re-secure your whole Namzu folder. That step could outlast the ten seconds it is given on a folder with many sessions, so a finished sign-in was refused as "could not be stored privately" and nothing was kept. Your files stay where they are (an older Namzu keeps reading them); the lock and the temporary file are now made in the small private `secrets` folder, the finished file is proved private on its own, and a file an older Namzu wrote is tightened the first time it is read. If a sign-in still cannot be stored, the message now says why. Nothing for you to do.
