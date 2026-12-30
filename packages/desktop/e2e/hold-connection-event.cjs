// Loaded into the main process of a flow. With NAMZU_E2E_HOLD_CONNECTION the window reads its first list
// of projects only once an engine is up, and the events that say a project is connected wait until
// `__releaseConnections()`: what a window busy with its first drawing sees. `__opened` counts the
// conversations the windows asked to open and to be ready since the start, `__unanswered` what they
// asked and have no answer to yet.
const { app, ipcMain } = require("electron");
require("./watch-engines.cjs");

globalThis.__opened = { openConversation: 0, readyConversation: 0 };
globalThis.__unanswered = 0;
let held = process.env.NAMZU_E2E_HOLD_CONNECTION ? [] : undefined;
let up;
const connected = new Promise((done) => {
	up = done;
});
app.on("web-contents-created", (_event, contents) => {
	const send = contents.send.bind(contents);
	contents.send = (channel, ...args) => {
		const event = args[0];
		if (held && channel === "namzu:event" && event?.kind === "connection" && event.project.status === "ready") {
			held.push(() => !contents.isDestroyed() && send(channel, ...args));
			up();
			return;
		}
		send(channel, ...args);
	};
});
const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, answer) => {
	const name = channel.replace("namzu:", "");
	return handle(channel, async (...args) => {
		if (name in globalThis.__opened) globalThis.__opened[name]++;
		if (name === "projects" && held) await connected;
		globalThis.__unanswered++;
		try {
			return await answer(...args);
		} finally {
			globalThis.__unanswered--;
		}
	});
};
globalThis.__releaseConnections = () => {
	const waiting = held ?? [];
	held = undefined;
	for (const send of waiting) send();
	return waiting.length;
};
