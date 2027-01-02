// Loaded into the main process of a flow: the page gets its bundle only once its window is on the screen. A
// window that waited for the app's own code would never be shown, and the flow would end at its limit. The
// page's picture at that moment and the window's own fill are kept for the flow in `__firstFrame`.
const { app, session } = require("electron");

let shown;
const onScreen = new Promise((done) => {
	shown = done;
});
app.on("browser-window-created", (_event, window) => {
	window.once("show", async () => {
		const fill = window.getBackgroundColor();
		const image = await window.webContents.capturePage();
		globalThis.__firstFrame = { fill, size: image.getSize(), bitmap: image.toBitmap(), root: await window.webContents.mainFrame.executeJavaScript("document.getElementById('root').childElementCount") };
		shown();
	});
});
app.whenReady().then(() => {
	session.defaultSession.webRequest.onBeforeRequest({ urls: ["file:///*"] }, async ({ url }, answer) => {
		if (/\/renderer\/assets\/index-[^/]*\.js$/.test(url)) {
			globalThis.__bundleAsked = true;
			await onScreen;
		}
		answer({});
	});
});
