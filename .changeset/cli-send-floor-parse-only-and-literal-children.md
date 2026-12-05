---
'@namzu/cli': patch
---

The send floor no longer refuses commands that send nothing: a shell given `-n` (`bash -n script.sh`) only parses the script, and inline interpreter code (`node -e`, `python3 -c`) whose child commands are all written out in the code, name no CLI and take nothing from argv, the environment or fetched text is no longer treated as a runtime-built command. Code that builds or fetches the command, clears the session marker or detaches is still refused.
