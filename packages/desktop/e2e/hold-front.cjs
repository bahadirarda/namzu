// Loaded into the main process of a flow: with NAMZU_E2E_HOLD_FRONT the window gets no answer to
// `openConversation` until `__releaseFront()`, so the conversation a start brings back stays unread as
// long as the flow needs, and the eight seconds nothing waits longer than only pass when the flow
// calls `__passLimit()`; every other wait of the app, also one just as long, keeps to the real clock.
// `__frontAsked()` says that the window has asked for it; `__engines` lists the engines started, and
// `__pressShortcut(keys)` runs what the app registered a system-wide key for.
const { app, globalShortcut, ipcMain } = require("electron");
require("./watch-engines.cjs");

const keys = new Map();
globalThis.__pressShortcut = (name) => keys.get(name)();
app.whenReady().then(() => {
	const register = globalShortcut.register;
	globalShortcut.register = (name, run) => {
		keys.set(name, run);
		return register.call(globalShortcut, name, run);
	};
});

if (process.env.NAMZU_E2E_HOLD_FRONT) {
	const set = globalThis.setTimeout;
	const due = [];
	globalThis.setTimeout = (run, delay, ...args) => {
		// Requests to an engine have limits of eight seconds too: only the start's own limit is held. It is
		// known by the method that sets it: the app ships as one file.
		if (delay !== 8_000 || !/\bFrontFirst\.begin\b/.test(new Error().stack)) return set(run, delay, ...args);
		const timer = set(() => {}, 2 ** 31 - 1);
		due.push(() => {
			// One that was cancelled is over.
			if (timer._destroyed) return;
			clearTimeout(timer);
			run(...args);
		});
		return timer;
	};
	globalThis.__passLimit = () => {
		if (!due.length) throw new Error("the start has set no limit to pass");
		for (const run of due.splice(0)) run();
	};
	let asked = false;
	let release;
	const released = new Promise((done) => {
		release = done;
	});
	const handle = ipcMain.handle.bind(ipcMain);
	ipcMain.handle = (channel, answer) =>
		channel === "namzu:openConversation"
			? handle(channel, async (...args) => {
					asked = true;
					await released;
					return answer(...args);
				})
			: handle(channel, answer);
	globalThis.__frontAsked = () => asked;
	globalThis.__releaseFront = () => release();
}
