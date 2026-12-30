// Loaded into the main process of a flow: `__engines` lists every engine process the app started, in
// order, with the folder it was started in and whether another of that folder still ran (`beside`), and `__endEngine(folder)` ends the newest one of a folder
// from outside, as a crash does. NAMZU_E2E_ENGINES_FILE takes the folders too, a line each, for a flow
// that looks once the app is gone.
const processes = require("node:child_process");
const { appendFileSync } = require("node:fs");
const { syncBuiltinESMExports } = require("node:module");

const started = [];
globalThis.__engines = started;
globalThis.__endEngine = (folder) => {
	const engine = started.findLast((item) => item.folder === folder && !item.ended);
	if (!engine) return false;
	return process.kill(engine.pid, "SIGKILL");
};
const spawn = processes.spawn;
processes.spawn = function (file, args, options) {
	const child = spawn.apply(this, arguments);
	if (Array.isArray(args) && args.includes("acp")) {
		const folder = String(options?.cwd ?? "");
		const beside = started.some((item) => item.folder === folder && !item.ended);
		const engine = { pid: child.pid, folder, beside, ended: false };
		started.push(engine);
		if (process.env.NAMZU_E2E_ENGINES_FILE) appendFileSync(process.env.NAMZU_E2E_ENGINES_FILE, `${engine.folder}\n`);
		child.once("exit", () => {
			engine.ended = true;
		});
	}
	return child;
};
syncBuiltinESMExports();
