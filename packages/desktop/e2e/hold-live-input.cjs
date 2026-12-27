// Loaded into the main process of a flow about Escape: after `__holdNextSend()`, the next message for
// the running reply is handed over only when `__releaseSend()` is called (`__sendArrived` settles once
// the window has sent it), and while `__refuseTakeBack` is set, taking a message back fails as it does
// when the engine cannot do it.
const { ipcMain } = require("electron");

const handle = ipcMain.handle.bind(ipcMain);
let held;
ipcMain.handle = (channel, answer) => {
	if (channel === "namzu:sendCurrent")
		return handle(channel, async (event, ...args) => {
			const hold = held;
			if (hold) {
				held = undefined;
				hold.arrived();
				await hold.released;
			}
			return answer(event, ...args);
		});
	if (channel === "namzu:withdrawLiveInput")
		return handle(channel, (event, ...args) =>
			globalThis.__refuseTakeBack
				? { __namzuExpectedHostAnswer: true, message: "Namzu couldn’t take that message back." }
				: answer(event, ...args),
		);
	return handle(channel, answer);
};

globalThis.__holdNextSend = () => {
	const hold = {};
	hold.released = new Promise((done) => {
		globalThis.__releaseSend = done;
	});
	globalThis.__sendArrived = new Promise((done) => {
		hold.arrived = done;
	});
	held = hold;
};
