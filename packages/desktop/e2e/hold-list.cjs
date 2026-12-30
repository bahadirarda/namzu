// Loaded into the main process of a flow: between `__holdList()` and `__releaseList()` the window
// gets no list of conversations. NAMZU_E2E_HOLD_LIST holds it from the start, and with it the answer
// whether a conversation is ready, until `__releaseReady()`. NAMZU_E2E_GONE_AT_OPEN makes opening a
// conversation answer that it is gone, after `__releaseOpen()`. NAMZU_E2E_HOLD_DRAFT holds every
// stored draft until `__releaseDraft()`; `__draftHeld()` and `__openAnswered()` say that the window
// has asked for one and has had its conversation. `__holdDraftOfOpening(window, id)` holds only the
// stored draft of that conversation which an opening in that window asks for along with the providers:
// the reads before it are answered. `__holdDraftAfterFirst(window, id)` answers the next read of that
// conversation's stored draft in that window and holds the ones after it. NAMZU_E2E_UNLISTED names a
// conversation that no list of conversations has in it.
const { ipcMain } = require("electron");

const handle = ipcMain.handle.bind(ipcMain);
const gate = () => {
	let release;
	const released = new Promise((done) => {
		release = done;
	});
	return { released, release };
};
let list = process.env.NAMZU_E2E_HOLD_LIST ? gate() : undefined;
const unlisted = process.env.NAMZU_E2E_UNLISTED;
let ready = process.env.NAMZU_E2E_HOLD_LIST ? gate() : undefined;
const open = process.env.NAMZU_E2E_GONE_AT_OPEN ? gate() : undefined;
let draft = process.env.NAMZU_E2E_HOLD_DRAFT ? gate() : undefined;
let opening;
let second;
let draftHeld = false;
let openAnswered = false;
ipcMain.handle = (channel, answer) => {
	if (channel === "namzu:conversations")
		return handle(channel, async (...args) => {
			await list?.released;
			const listed = await answer(...args);
			return unlisted && Array.isArray(listed) ? listed.filter((row) => row.id !== unlisted) : listed;
		});
	if (channel === "namzu:readyConversation")
		return handle(channel, async (...args) => {
			await ready?.released;
			return answer(...args);
		});
	if (channel === "namzu:openConversation" && open)
		return handle(channel, async () => {
			await open.released;
			throw new Error("This conversation does not belong to this project.");
		});
	if (channel === "namzu:openConversation")
		return handle(channel, async (...args) => {
			const answered = await answer(...args);
			openAnswered = true;
			return answered;
		});
	if (channel === "namzu:providers")
		return handle(channel, async (...args) => {
			if (opening && args[0].sender.id === opening.window && args[2] === opening.id) opening.asked = true;
			return answer(...args);
		});
	if (channel === "namzu:draft")
		return handle(channel, async (...args) => {
			const ofOpening = () => opening.asked && args[0].sender.id === opening.window && args[1] === opening.id;
			if (draft && (!opening || ofOpening())) {
				draftHeld = true;
				await draft.released;
			}
			if (second && args[0].sender.id === second.window && args[1] === second.id && second.asked++ > 0) {
				draftHeld = true;
				await second.gate.released;
			}
			return answer(...args);
		});
	return handle(channel, answer);
};

globalThis.__releaseList = () => {
	const held = list;
	list = undefined;
	held?.release();
};
globalThis.__releaseReady = () => {
	const held = ready;
	ready = undefined;
	held?.release();
};
globalThis.__releaseOpen = () => open?.release();
globalThis.__releaseDraft = () => {
	draft?.release();
	second?.gate.release();
};
globalThis.__holdDrafts = () => {
	draft = gate();
	draftHeld = false;
	opening = undefined;
};
globalThis.__holdDraftAfterFirst = (window, id) => {
	draftHeld = false;
	second = { window, id, asked: 0, gate: gate() };
};
globalThis.__holdDraftOfOpening = (window, id) => {
	draft = gate();
	draftHeld = false;
	opening = { window, id, asked: false };
};
globalThis.__draftHeld = () => draftHeld;
globalThis.__openAnswered = () => openAnswered;
