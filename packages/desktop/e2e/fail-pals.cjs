// Loaded into the main process of a flow: while `__palsFail` is true the window's read of the Pal
// list fails. NAMZU_E2E_PALS_FAIL fails it from the start.
const { ipcMain } = require("electron");

const handle = ipcMain.handle.bind(ipcMain);
globalThis.__palsFail = Boolean(process.env.NAMZU_E2E_PALS_FAIL);
ipcMain.handle = (channel, answer) => {
	if (channel !== "namzu:pals") return handle(channel, answer);
	return handle(channel, async (...args) => {
		if (globalThis.__palsFail) throw new Error("The Pal list could not be read.");
		return answer(...args);
	});
};
