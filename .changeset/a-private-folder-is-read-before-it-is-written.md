---
'@namzu/cli': patch
---

On Windows, a folder that is already limited to your account is now checked with one `icacls` call instead of two. Its permission list is read at each start as before; it is written again only when it is not already what Namzu would write, for example when the folder is new or somebody else was given access to it. Credential files are protected and checked exactly as before. A folder made just now is not read first. While a folder's protection is being written, a small `.namzu-protecting` file lies in it, so a protection that was cut short is written again the next time. One thing is no longer repaired by itself: a file or folder moved (not copied) from elsewhere on the same drive into a folder that is already private keeps the access it had there.
