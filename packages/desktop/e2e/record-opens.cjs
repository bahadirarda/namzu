// Loaded into the main process of a flow: `__opens` lists the conversations the window has asked to
// open, in order. `__holdTabAction(kind, id)` keeps the answer to that move of that conversation's
// tab ("open" or "close") until `__releaseTabAction()`; `__tabActionHeld()` says it has been asked.
const { ipcMain } = require("electron");

const handle = ipcMain.handle.bind(ipcMain);
let held;
let release;
globalThis.__opens = [];
globalThis.__holdTabAction = (kind, id) => {
	held = { kind, id, asked: false, released: new Promise((done) => (release = done)) };
};
globalThis.__tabActionHeld = () => held?.asked === true;
globalThis.__releaseTabAction = () => {
	held = undefined;
	release?.();
};
ipcMain.handle = (channel, answer) => {
	if (channel === "namzu:openConversation")
		return handle(channel, (event, projectId, sessionId) => {
			globalThis.__opens.push(sessionId);
			return answer(event, projectId, sessionId);
		});
	if (channel === "namzu:workspaceAction")
		return handle(channel, async (event, action) => {
			if (held && action.kind === held.kind && action.tabId === held.id) {
				held.asked = true;
				await held.released;
			}
			return answer(event, action);
		});
	return handle(channel, answer);
};
