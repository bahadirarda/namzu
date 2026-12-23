---
'@namzu/desktop': patch
'@namzu/cli': patch
---

A project's working threads now count as running work in Namzu Desktop. It no longer puts a project's engine to sleep, restarts it, switches engines or installs an update over a thread that is working or waiting to go on, and quitting asks first. Pausing a project pauses its threads so each can be resumed; removing a project or archiving its conversations stops them, and the question says so. A finished thread that a message wakes again shows as working.
