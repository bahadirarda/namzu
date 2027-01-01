// Loaded with `-r` into the main process of a start the flow cannot ask anything: one that waits before
// it opens, and one that only shows a question and ends. What it does is written to
// NAMZU_E2E_SECOND_START_FILE, one JSON line each: `waits` when it first looks whether the process it
// waits for still runs, `window` when it makes one, and every question of a system box, which is answered
// with its second button.
// It stays in the app's arguments, so that a start this one makes is watched too.
const { appendFileSync } = require("node:fs");
const { app, dialog } = require("electron");

const note = (line) => appendFileSync(process.env.NAMZU_E2E_SECOND_START_FILE, `${JSON.stringify(line)}\n`);

const kill = process.kill.bind(process);
let waits = false;
process.kill = (pid, signal) => {
	if (signal === 0 && !waits) {
		waits = true;
		note({ waits: pid });
	}
	return kill(pid, signal);
};

app.on("browser-window-created", () => note({ window: process.pid }));

// The harness puts its own stand-in over this one otherwise.
Object.defineProperty(dialog, "showMessageBox", {
	configurable: false,
	writable: false,
	value: async (...args) => {
		const { message, buttons } = args.at(-1);
		note({ question: message, buttons, pid: process.pid });
		return { response: 1, checkboxChecked: false };
	},
});
