// What only the app can show of the message box: a press on Enter that waits for files and the ways it is
// taken back, Escape and Cmd or Ctrl with Enter on an empty box while messages wait, their order and
// "Remove all", and a refused file said at the box. Real Electron app, real CLI host, scripted provider.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && xvfb-run -a node --test e2e/ux-composer-held-and-waiting.test.mjs
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const T = 60000;
const HOLD_LIVE_INPUT = resolve(dirname(fileURLToPath(import.meta.url)), "hold-live-input.cjs");
const CHORD = process.platform === "darwin" ? "Meta+Enter" : "Control+Enter";
const flat = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => p.text ?? "").join("") : "");
/** Every message of the person's a request carried, as one string each. */
const users = (request) => (request.messages ?? []).filter((m) => m.role === "user").map((m) => flat(m.content));
/** Whether any request of the model carried these words. */
const asked = (w, words) => w.model.requests.some((r) => users(r).some((text) => text.includes(words)));

/** The first reply is held as it ends, so a message sent into it waits for the next step. */
const HELD_AS_IT_ENDS = [{ say: "Bakiyorum.", tool: "read", args: { path: "notes.txt" }, holdEnd: "h" }, { text: "Ilk cevap." }];

function flow(name, body) {
	test(name, { timeout: 280000 }, async () => {
		const world = await createWorld({
			files: { "notes.txt": "some notes\n" },
			// Every other message gets the model's plain default answer. A rule that matched anything would
			// claim the host's own context messages, which come after the person's.
			rules: [{ match: /ilk-mesaj/, steps: HELD_AS_IT_ENDS }],
			mainPreload: HOLD_LIVE_INPUT,
		});
		// Outside the project, so attaching it makes a copy rather than a reference to the file.
		writeFileSync(join(world.root, "extra.txt"), "more notes\n");
		writeFileSync(join(world.root, "empty.txt"), "");
		let failed = true;
		try {
			await launch(world);
			await openProject(world);
			await body(world);
			failed = false;
		} finally {
			await dispose(world, { failed });
		}
	});
}

const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });
const rows = (w) => w.page.locator("[data-pending-tail] [data-pending-message-id]");
const words = (w) => rows(w).locator(".pending-preview");
const sending = (w) => w.page.getByRole("button", { name: "Sending", exact: true });
const chip = (w, name) => w.page.locator("[data-slot=composer-shell] [data-attachment-id]", { hasText: name });
const userRow = (w, text) => w.page.locator(".normal-transcript [data-message-role=user]", { hasText: text });

/** The system's file chooser stays open until the flow answers it, so files are "being added" meanwhile. */
const holdChooser = (w) =>
	w.app.evaluate(({ dialog }) => {
		globalThis.__chooser = [];
		dialog.showOpenDialog = () => new Promise((resolve) => globalThis.__chooser.push(resolve));
	});
const addFiles = async (w) => {
	const before = await w.app.evaluate(() => globalThis.__chooser?.length ?? 0);
	await w.page.getByRole("button", { name: "Add", exact: true }).click();
	await w.page.getByRole("menuitem", { name: /Add files or photos/ }).click();
	await expect.poll(() => w.app.evaluate(() => globalThis.__chooser.length), { timeout: T }).toBe(before + 1);
};
const choose = (w, ...names) =>
	w.app.evaluate(
		(_electron, paths) => globalThis.__chooser.shift()({ canceled: paths.length === 0, filePaths: paths }),
		names.map((name) => join(w.root, name)),
	);
/** Enter while the chooser is open: the press is kept, and the box keeps the words. */
async function pressAndKeep(w, text) {
	await box(w).fill(text);
	await box(w).press("Enter");
	await expect(sending(w)).toBeVisible({ timeout: T });
	await expect(box(w)).toHaveValue(text);
}
/** A message typed while the first reply runs: into the reply with Enter, or held for after it with Tab. */
async function steer(w, text) {
	await box(w).fill(text);
	await box(w).press("Enter");
	await expect(box(w)).toHaveValue("", { timeout: T });
}
async function queue(w, text) {
	await box(w).fill(text);
	await expect(w.page.getByRole("button", { name: "Send to current reply" })).toBeEnabled({ timeout: T });
	await box(w).press("Tab");
	await expect(box(w)).toHaveValue("", { timeout: T });
}
async function startHeldReply(w) {
	await send(w, "ilk-mesaj");
	await expect(w.page.getByText("Bakiyorum.", { exact: true })).toBeVisible({ timeout: T });
}
const finishReply = async (w) => {
	w.model.release("h");
	await expect(w.page.getByText("Ilk cevap.", { exact: true })).toBeVisible({ timeout: T });
};

flow("Enter pressed while files are being added sends once they are in, with them", async (w) => {
	await holdChooser(w);
	await addFiles(w);
	await pressAndKeep(w, "dosyali-mesaj");
	assert.equal(w.model.requests.length, 0);
	await choose(w, "extra.txt");
	await expect(userRow(w, "dosyali-mesaj")).toHaveCount(1, { timeout: T });
	await expect(userRow(w, "dosyali-mesaj")).toContainText("extra.txt");
	await expect(box(w)).toHaveValue("");
	await expect(w.page.getByText("Scripted default reply.", { exact: true })).toBeVisible({ timeout: T });
	const carried = users(w.model.requests[0]).join("\n");
	assert.equal(carried.split("dosyali-mesaj").length, 2, "sent once");
});

flow("a kept press is taken back by Escape, by words changed since and by leaving the conversation", async (w) => {
	await holdChooser(w);
	// Escape.
	await addFiles(w);
	await pressAndKeep(w, "vazgecilen-mesaj");
	await box(w).press("Escape");
	await expect(sending(w)).toHaveCount(0);
	await choose(w);
	await expect(w.page.getByRole("button", { name: "Send message" })).toBeEnabled({ timeout: T });
	await expect(box(w)).toHaveValue("vazgecilen-mesaj");
	// Words changed after the press.
	await addFiles(w);
	await pressAndKeep(w, "eski-sozler");
	await box(w).fill("yeni-sozler");
	await expect(sending(w)).toHaveCount(0);
	await choose(w);
	await expect(w.page.getByRole("button", { name: "Send message" })).toBeEnabled({ timeout: T });
	await expect(box(w)).toHaveValue("yeni-sozler");
	// Another conversation in front: neither it nor the one left is sent anything.
	await send(w, "once-gonderilen");
	await expect(w.page.getByText("Scripted default reply.", { exact: true })).toBeVisible({ timeout: T });
	await addFiles(w);
	await pressAndKeep(w, "geride-kalan");
	await w.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
	await expect(box(w)).toHaveValue("", { timeout: T });
	await choose(w);
	// The next message the model is asked with is this one, so none of the kept presses went ahead of it.
	await send(w, "sonraki-mesaj");
	await expect.poll(() => asked(w, "sonraki-mesaj"), { timeout: T }).toBe(true);
	for (const never of ["vazgecilen-mesaj", "eski-sozler", "yeni-sozler", "geride-kalan"])
		assert.equal(asked(w, never), false, `${never} was not sent`);
});

flow("Escape with an empty box brings waiting messages back, the unread one first, before it stops", async (w) => {
	await startHeldReply(w);
	await steer(w, "okunmamis-mesaj");
	await queue(w, "bekleyen-mesaj");
	await expect(rows(w)).toHaveCount(2);
	await box(w).press("Escape");
	await expect(box(w)).toHaveValue("okunmamis-mesaj", { timeout: T });
	await expect(rows(w)).toHaveCount(1);
	await expect(userRow(w, "okunmamis-mesaj")).toHaveCount(0);
	await box(w).fill("");
	await box(w).press("Escape");
	await expect(box(w)).toHaveValue("bekleyen-mesaj", { timeout: T });
	await expect(rows(w)).toHaveCount(0);
	// The reply was not stopped, and neither message ever reaches the model.
	await finishReply(w);
	await expect(w.page.getByText(/^Stopped/)).toHaveCount(0);
	assert.equal(asked(w, "okunmamis-mesaj"), false);
	assert.equal(asked(w, "bekleyen-mesaj"), false);
});

flow("Escape pressed right after Enter, before the message has its row, stops nothing", async (w) => {
	await startHeldReply(w);
	await w.app.evaluate(() => globalThis.__holdNextSend());
	await steer(w, "yoldaki-mesaj");
	await w.app.evaluate(() => globalThis.__sendArrived);
	await expect(rows(w)).toHaveCount(0);
	await box(w).press("Escape");
	await w.app.evaluate(() => globalThis.__releaseSend());
	await expect(rows(w)).toHaveCount(1, { timeout: T });
	// The next press finds the row and takes it back; the reply goes on to its end.
	await box(w).press("Escape");
	await expect(box(w)).toHaveValue("yoldaki-mesaj", { timeout: T });
	await finishReply(w);
	await expect(w.page.getByText(/^Stopped/)).toHaveCount(0);
});

flow("Escape goes on to stop where the engine cannot give a message back", async (w) => {
	await startHeldReply(w);
	await steer(w, "geri-gelmeyen");
	await expect(rows(w)).toHaveCount(1, { timeout: T });
	await w.app.evaluate(() => {
		globalThis.__refuseTakeBack = true;
	});
	await box(w).press("Escape");
	await expect(w.page.getByText("Namzu couldn’t take that message back.")).toBeVisible({ timeout: T });
	await box(w).press("Escape");
	await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
});

flow("Cmd or Ctrl with Enter on an empty box sends the waiting message now", async (w) => {
	await startHeldReply(w);
	await queue(w, "simdi-giden");
	await expect(rows(w)).toHaveCount(1);
	await box(w).press(CHORD);
	await expect(w.page.locator('[data-pending-kind="queued"]')).toHaveCount(0, { timeout: T });
	await finishReply(w);
	await expect(userRow(w, "simdi-giden")).toHaveCount(1);
	// Into the running reply: the request that carries it goes on from the first message.
	const carried = w.model.requests.find((r) => users(r).some((text) => text.includes("simdi-giden")));
	assert.ok(carried && users(carried).some((text) => text.includes("ilk-mesaj")));
});

flow("waiting messages are reordered by key or pointer, and Remove all asks before it removes", async (w) => {
	await startHeldReply(w);
	for (const text of ["sira-a", "sira-b", "sira-c"]) await queue(w, text);
	await w.page.locator("[data-pending-tail] .pending-toggle").click();
	await expect(words(w)).toHaveText(["sira-a", "sira-b", "sira-c"]);
	const handle = (text) => w.page.getByRole("button", { name: `Move: ${text}`, exact: true });
	/** The rows from the top of the screen down; a row on its way is drawn out of the list's order. */
	const shown = () =>
		rows(w).evaluateAll((all) =>
			all
				.map((row) => [row.getBoundingClientRect().top, row.querySelector(".pending-preview").textContent])
				.sort((a, b) => a[0] - b[0])
				.map((row) => row[1]),
		);
	// By key: picked up, moved and dropped.
	await handle("sira-c").focus();
	await w.page.keyboard.press("Space");
	await w.page.keyboard.press("ArrowUp");
	await w.page.keyboard.press("ArrowUp");
	await w.page.keyboard.press("Space");
	await expect(words(w)).toHaveText(["sira-c", "sira-a", "sira-b"], { timeout: T });
	// The keyboard stays with the row that moved.
	await expect(handle("sira-c")).toBeFocused();
	// Escape puts a picked-up row back and stops nothing.
	await w.page.keyboard.press("Space");
	await w.page.keyboard.press("ArrowDown");
	await expect.poll(shown).toEqual(["sira-a", "sira-c", "sira-b"]);
	await w.page.keyboard.press("Escape");
	await expect.poll(shown).toEqual(["sira-c", "sira-a", "sira-b"]);
	await expect(rows(w)).toHaveCount(3);
	await expect(box(w)).toHaveValue("");
	// By pointer: held over the first place and let go.
	const middle = async (locator) => {
		const rect = await locator.boundingBox();
		return [rect.x + rect.width / 2, rect.y + rect.height / 2];
	};
	const drag = async () => {
		await w.page.mouse.move(...(await middle(handle("sira-b"))));
		await w.page.mouse.down();
		const top = await rows(w).first().boundingBox();
		await w.page.mouse.move(top.x + 20, top.y + 2, { steps: 4 });
		await expect.poll(shown).toEqual(["sira-b", "sira-c", "sira-a"]);
	};
	await drag();
	await w.page.keyboard.press("Escape");
	await expect.poll(shown).toEqual(["sira-c", "sira-a", "sira-b"]);
	await w.page.mouse.up();
	await expect(rows(w)).toHaveCount(3);
	await drag();
	await w.page.mouse.up();
	await expect(words(w)).toHaveText(["sira-b", "sira-c", "sira-a"], { timeout: T });
	await expect(w.page.getByText(/^Stopped/)).toHaveCount(0);
	// Remove all asks first; turned down, nothing leaves.
	const removeAll = w.page.locator("[data-pending-tail]").getByRole("button", { name: "Remove all" });
	await removeAll.click();
	const question = w.page.getByRole("alertdialog", { name: "Remove 3 waiting messages?" });
	await question.getByRole("button", { name: "Cancel" }).click();
	await expect(rows(w)).toHaveCount(3);
	await removeAll.click();
	await question.getByRole("button", { name: "Remove all" }).click();
	await expect(rows(w)).toHaveCount(0, { timeout: T });
	await finishReply(w);
	for (const text of ["sira-a", "sira-b", "sira-c"]) assert.equal(asked(w, text), false);
});

flow("a refused file is said at the box, and Delete on a chip takes it off", async (w) => {
	await w.app.evaluate((_electron, paths) => {
		globalThis.__e2eDialog.open = paths;
	}, [join(w.root, "empty.txt"), join(w.root, "extra.txt")]);
	await w.page.getByRole("button", { name: "Add", exact: true }).click();
	await w.page.getByRole("menuitem", { name: /Add files or photos/ }).click();
	await expect(chip(w, "extra.txt")).toBeVisible({ timeout: T });
	await expect(w.page.getByText("“empty.txt” is empty. Choose another file.")).toBeVisible({ timeout: T });
	// No card over the conversation for it.
	await expect(w.page.locator(".error-banner")).toHaveCount(0);
	await chip(w, "extra.txt").getByRole("button", { name: "Remove extra.txt" }).focus();
	await w.page.keyboard.press("Delete");
	await expect(chip(w, "extra.txt")).toHaveCount(0, { timeout: T });
	await expect(box(w)).toBeFocused();
});

/** The answer to a request of the page comes when the flow says. */
async function holdAnswer(w, name) {
	await w.app.evaluate(({ ipcMain }, channel) => {
		const answer = ipcMain._invokeHandlers.get(channel);
		const held = new Promise((release) => {
			globalThis.__answer = release;
		});
		globalThis.__asked = false;
		ipcMain._invokeHandlers.set(channel, async (...args) => {
			const value = await answer(...args);
			globalThis.__asked = true;
			await held;
			return value;
		});
	}, `namzu:${name}`);
	return {
		asked: () => expect.poll(() => w.app.evaluate(() => globalThis.__asked), { timeout: T }).toBe(true),
		answer: () => w.app.evaluate(() => globalThis.__answer()),
	};
}

flow("what is typed while a waiting message comes back stays behind it, and waits for Enter", async (w) => {
	await startHeldReply(w);
	await queue(w, "bekleyen-mesaj");
	await expect(rows(w)).toHaveCount(1);
	const back = await holdAnswer(w, "takeQueued");
	await box(w).press("Alt+ArrowUp");
	await back.asked();
	await w.page.keyboard.type("sonradan-yazilan");
	await expect(box(w)).toHaveValue("sonradan-yazilan");
	await w.page.keyboard.press("Enter");
	await back.answer();
	await expect(box(w)).toHaveValue(/^bekleyen-mesaj\s+sonradan-yazilan$/, { timeout: T });
	await expect(w.page.getByText(/^Not sent/).first()).toBeVisible({ timeout: T });
	await finishReply(w);
	assert.equal(asked(w, "sonradan-yazilan"), false);
	assert.equal(asked(w, "bekleyen-mesaj"), false);
});

flow("a waiting message brought back does not go with an Enter pressed for a file alone", async (w) => {
	await startHeldReply(w);
	await queue(w, "bekleyen-mesaj");
	await expect(rows(w)).toHaveCount(1);
	await holdChooser(w);
	await addFiles(w);
	await box(w).press("Enter");
	await expect(sending(w)).toBeVisible({ timeout: T });
	await box(w).press("Alt+ArrowUp");
	await expect(box(w)).toHaveValue("bekleyen-mesaj", { timeout: T });
	await choose(w, "extra.txt");
	await expect(chip(w, "extra.txt")).toBeVisible({ timeout: T });
	await expect(w.page.getByText(/^Not sent/).first()).toBeVisible({ timeout: T });
	await expect(box(w)).toHaveValue("bekleyen-mesaj");
	await finishReply(w);
	assert.equal(asked(w, "bekleyen-mesaj"), false);
});

flow("words written while a missing model is looked for again stay in the box", async (w) => {
	await send(w, "once-gonderilen");
	await expect(w.page.getByText("Scripted default reply.", { exact: true })).toBeVisible({ timeout: T });
	// The conversation's own service is gone from the list and another one stands there, until it is looked for.
	await w.app.evaluate(({ ipcMain }) => {
		const channel = "namzu:providers";
		const answer = ipcMain._invokeHandlers.get(channel);
		const held = new Promise((release) => {
			globalThis.__found = release;
		});
		globalThis.__looked = false;
		ipcMain._invokeHandlers.set(channel, async (event, id, session, again) => {
			const view = await answer(event, id, session, again);
			if (again && globalThis.__look) {
				globalThis.__looked = true;
				await held;
				return view;
			}
			const [own] = view.available;
			const other = { ...own, id: "other", label: "Other" };
			return { ...view, available: [other], selected: { id: "other", model: own.defaultModel } };
		});
	});
	await w.page.reload();
	await expect(box(w)).toBeEnabled({ timeout: T });
	await expect(w.page.getByText("Scripted default reply.", { exact: true })).toBeVisible({ timeout: T });
	await box(w).fill("ilk-yazilan");
	await w.app.evaluate(() => {
		globalThis.__look = true;
	});
	await expect(w.page.getByRole("button", { name: "Send message" })).toBeEnabled({ timeout: T });
	await box(w).press("Enter");
	await expect.poll(() => w.app.evaluate(() => globalThis.__looked), { timeout: T }).toBe(true);
	await box(w).press("End");
	await w.page.keyboard.type(" sonradan-eklenen");
	await w.app.evaluate(() => globalThis.__found());
	await expect(w.page.getByText(/^Not sent/).first()).toBeVisible({ timeout: T });
	await expect(box(w)).toHaveValue("ilk-yazilan sonradan-eklenen");
	// Enter sends the whole of it, on the service that is back.
	await box(w).press("Enter");
	await expect.poll(() => asked(w, "ilk-yazilan sonradan-eklenen"), { timeout: T }).toBe(true);
	assert.equal(w.model.requests.some((r) => users(r).some((text) => /ilk-yazilan$/.test(text))), false);
});

flow("a waiting message taken back into the box ends the Enter that waited there, also where it has no words", async (w) => {
	await startHeldReply(w);
	// Nothing but a file waits for the reply's end, and another one is being added when Enter is pressed.
	await holdChooser(w);
	await addFiles(w);
	await choose(w, "extra.txt");
	await expect(chip(w, "extra.txt")).toBeVisible({ timeout: T });
	await box(w).press("Enter");
	await expect(rows(w)).toHaveCount(1, { timeout: T });
	await expect(chip(w, "extra.txt")).toHaveCount(0, { timeout: T });
	writeFileSync(join(w.root, "second.txt"), "second\n");
	await addFiles(w);
	await box(w).press("Enter");
	await w.page.keyboard.press("Alt+ArrowUp");
	await expect(chip(w, "extra.txt")).toBeVisible({ timeout: T });
	await choose(w, "second.txt");
	await expect(chip(w, "second.txt")).toBeVisible({ timeout: T });
	await expect(rows(w)).toHaveCount(0);
	await finishReply(w);
	await expect(chip(w, "extra.txt")).toBeVisible();
	await expect(chip(w, "second.txt")).toBeVisible();
	await expect(userRow(w, "second.txt")).toHaveCount(0);
});
