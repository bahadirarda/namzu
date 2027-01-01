// Loaded into the main process of a flow: between `__hold(name)` and `__release(name)` the window gets
// no answer to that call: `openConversation` (a conversation's messages), `readyConversation` (whether it
// takes a message) or `configSettings` (what the person set). NAMZU_E2E_HOLD_READY holds the second from
// the start, and NAMZU_E2E_HOLD_SETTINGS the last.
// `__asked` lists every call the window has made and every release, in order.
const { ipcMain } = require("electron");

const handle = ipcMain.handle.bind(ipcMain);
const gates = new Map();
const hold = (name) => {
	let release;
	const released = new Promise((done) => {
		release = done;
	});
	gates.set(`namzu:${name}`, { released, release });
};
if (process.env.NAMZU_E2E_HOLD_READY) hold("readyConversation");
if (process.env.NAMZU_E2E_HOLD_SETTINGS) hold("configSettings");
globalThis.__asked = [];
ipcMain.handle = (channel, answer) =>
	handle(channel, async (...args) => {
		globalThis.__asked.push(channel.replace("namzu:", ""));
		if (["namzu:openConversation", "namzu:readyConversation", "namzu:configSettings"].includes(channel))
			await gates.get(channel)?.released;
		return answer(...args);
	});

globalThis.__hold = hold;
globalThis.__release = (name) => {
	const held = gates.get(`namzu:${name}`);
	gates.delete(`namzu:${name}`);
	globalThis.__asked.push(`released ${name}`);
	held?.release();
};
