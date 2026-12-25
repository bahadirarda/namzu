// Loaded with `-r` into the main process of the app under test by a flow about the command line the app
// carries. The app looks for one the person installed in the usual install folders besides PATH, so on a
// developer's own computer a real one would be found and take the carried one's row; this keeps it from
// being seen. A PATH that leaves those folders out is not enough for that.
const fs = require("node:fs");
const real = fs.accessSync;
const INSTALLED = /\/\.?bin\/namzu$/;
fs.accessSync = function (path, ...rest) {
	if (INSTALLED.test(String(path))) throw Object.assign(new Error("ENOENT: hidden from the flow"), { code: "ENOENT" });
	return real.call(this, path, ...rest);
};
require("node:module").syncBuiltinESMExports();

// The app reads its own command line; take this preload back out of it.
const at = process.argv.indexOf(__filename);
if (at > 0 && process.argv[at - 1] === "-r") process.argv.splice(at - 1, 2);
