// Loaded into the main process of a flow: after `__holdNextClose()`, the next tab close is answered
// only when `__releaseClose()` is called. `__closeArrived` settles once the window has asked for it.
const { ipcMain } = require("electron");

const handle = ipcMain.handle.bind(ipcMain);
let held;
ipcMain.handle = (channel, answer) =>
	channel === "namzu:workspaceAction"
		? handle(channel, async (event, action) => {
				const hold = action?.kind === "close" ? held : undefined;
				if (hold) {
					held = undefined;
					hold.arrived();
					await hold.released;
				}
				return answer(event, action);
			})
		: handle(channel, answer);

globalThis.__holdNextClose = () => {
	const hold = {};
	hold.released = new Promise((done) => {
		globalThis.__releaseClose = done;
	});
	globalThis.__closeArrived = new Promise((done) => {
		hold.arrived = done;
	});
	held = hold;
};
