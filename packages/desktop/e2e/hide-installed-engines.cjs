// Loaded with `-r` into the main process of the app under test by the flow about installing programs.
// The app looks for an engine's CLI in the usual install folders besides PATH, so on a developer's own
// computer a real one would be found; this keeps those from being seen, so "Missing" is true anywhere.
const fs = require("node:fs");
const real = fs.accessSync;
const INSTALLED = ["/usr/local/bin", "/opt/homebrew/bin"].flatMap((folder) => ["codex", "claude"].map((name) => `${folder}/${name}`));
fs.accessSync = function (path, ...rest) {
	if (INSTALLED.includes(String(path))) throw Object.assign(new Error("ENOENT: hidden from the flow"), { code: "ENOENT" });
	return real.call(this, path, ...rest);
};
require("node:module").syncBuiltinESMExports();

// The app reads its own command line; take this preload back out of it.
const at = process.argv.indexOf(__filename);
if (at > 0 && process.argv[at - 1] === "-r") process.argv.splice(at - 1, 2);
