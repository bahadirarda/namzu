// Loaded with `-r` into the main process of the app under test by the flows about the menu button. A Mac
// has its menu bar, so the page draws no button there; this tells the page it is on a platform without
// one, so the button and its menu run against this computer's real application menu. Elsewhere the page
// is told what it would have been told.
const { ipcMain } = require("electron");
if (process.platform === "darwin") {
	const handle = ipcMain.handle.bind(ipcMain);
	ipcMain.handle = (channel, listener) =>
		handle(
			channel,
			channel === "namzu:windowChrome"
				? async (...args) => ({ ...(await listener(...args)), platform: "linux" })
				: listener,
		);
}

// The app reads its own command line; take this preload back out of it.
const at = process.argv.indexOf(__filename);
if (at > 0 && process.argv[at - 1] === "-r") process.argv.splice(at - 1, 2);
