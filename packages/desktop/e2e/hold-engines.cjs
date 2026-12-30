// Loaded into the main process of a flow: the engines of the folders named in NAMZU_E2E_HOLD_ENGINES
// (comma-separated) start, but hear nothing until `__letConnect(name)`, so their projects stay connecting
// as long as the flow needs. `__engines` lists the engines started, see watch-engines.cjs.
const { basename } = require("node:path");
const processes = require("node:child_process");
const { syncBuiltinESMExports } = require("node:module");
require("./watch-engines.cjs");

const held = new Set((process.env.NAMZU_E2E_HOLD_ENGINES ?? "").split(",").filter(Boolean));
const waiting = new Map();
const spawn = processes.spawn;
processes.spawn = function (file, args, options) {
	const child = spawn.apply(this, arguments);
	const name = basename(String(options?.cwd ?? ""));
	if (Array.isArray(args) && args.includes("acp") && held.has(name)) {
		child.stdin.cork();
		waiting.set(name, [...(waiting.get(name) ?? []), child.stdin]);
	}
	return child;
};
syncBuiltinESMExports();
globalThis.__letConnect = (name) => {
	held.delete(name);
	for (const input of waiting.get(name) ?? []) input.uncork();
	waiting.delete(name);
};
