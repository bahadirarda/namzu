---
'@namzu/cli': minor
'@namzu/desktop': patch
---

The Browser pane's start page now works the project's development servers. Where `.namzu/launch.json` lists some, they stand there as rows to run, stop and open. Where it lists none, the `dev`, `start`, `serve` and `develop` scripts of `package.json` are read, which runs nothing and asks no model: each is shown with its command and a guessed port, and Run writes it into `.namzu/launch.json` (creating the file, and keeping the comments of one that is there) and starts it after the usual permission question. The port is a guess by the kind of project; correct it in the file where the server listens elsewhere. The engine answers two new requests, `namzu/dev-servers/detect` and `namzu/dev-servers/add`.
