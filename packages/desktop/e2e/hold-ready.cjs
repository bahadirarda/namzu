// Loaded into the main process of a flow: between `__hold(name)` and `__release(name)` the window gets
// no answer to that call: `openConversation` (a conversation's messages), `readyConversation` (whether it
// takes a message) or `configSettings` (what the person set). NAMZU_E2E_HOLD_READY holds the second from
// the start, and NAMZU_E2E_HOLD_SETTINGS the last.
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
ipcMain.handle = (channel, answer) =>
	["namzu:openConversation", "namzu:readyConversation", "namzu:configSettings"].includes(channel)
		? handle(channel, async (...args) => {
				await gates.get(channel)?.released;
				return answer(...args);
			})
		: handle(channel, answer);

globalThis.__hold = hold;
globalThis.__release = (name) => {
	const held = gates.get(`namzu:${name}`);
	gates.delete(`namzu:${name}`);
	held?.release();
};
