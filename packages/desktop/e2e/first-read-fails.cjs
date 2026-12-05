// Preload for a flow about a restart: the first reads of the stored key file in each engine process
// fail with EBUSY, as they do when another process holds the file. Later reads succeed.
const fs = require("node:fs");
const real = fs.readFileSync;
let left = Number(process.env.NAMZU_E2E_FS_FAIL_READS || 4);
fs.readFileSync = function (path, ...rest) {
	if (left > 0 && typeof path === "string" && path.endsWith("api-keys.json")) {
		left -= 1;
		throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
	}
	return real.call(this, path, ...rest);
};
require("node:module").syncBuiltinESMExports();
