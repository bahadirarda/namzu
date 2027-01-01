// With the strip of tabs hidden, the conversation New replaces closes behind the new one, whose box
// takes words meanwhile. And a press on a conversation that comes while the one pressed before is still being brought to the
// front goes straight to the last one asked for: the one left is not opened first. While the pressed
// one is on its way, the one still on screen is not drawn as being read again. With two panes, a
// press on the other pane's conversation leaves this pane to finish what it was opening.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/switch-last-press.test.mjs
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { addFolderFromSearch, createWorld, dispose, expect, launch, openProjectHome, relaunch, send } from "./harness.mjs";

const T = 60000;
const RECORD = resolve(dirname(fileURLToPath(import.meta.url)), "record-opens.cjs");
const HOLD = resolve(dirname(fileURLToPath(import.meta.url)), "hold-list.cjs");
const NAMES = ["alpha", "beta", "gamma"];

test("the last conversation pressed is the one opened", { timeout: 300000 }, async () => {
	const world = await createWorld({
		mainPreload: RECORD,
		rules: NAMES.map((name) => ({ match: new RegExp(`${name} question`), steps: [{ text: `${name} answer` }] })),
	});
	let failed = true;
	try {
		await launch(world);
		await openProjectHome(world);
		const ids = {};
		for (const name of NAMES) {
			await world.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
			await send(world, `${name} question`);
			await expect(world.page.getByText(`${name} answer`, { exact: true })).toBeVisible({ timeout: T });
			ids[name] = await world.page.locator('.conversation-tab[data-active="true"]').getAttribute("data-tab-id");
		}
		// Started again on the last one, the other two have not been read by this window.
		await relaunch(world);
		await expect(world.page.getByText("gamma answer", { exact: true })).toBeVisible({ timeout: T });
		// Its words are there before it is opened, while its project still connects.
		await expect(world.page.locator('.transcript[data-history-state="authoritative"]')).toBeVisible({ timeout: T });
		await expect(world.page.getByRole("textbox", { name: "Message Namzu" })).toBeEditable({ timeout: T });
		const rowSelector = (id) => `[data-app-sidebar] [data-thread-item][data-session-id="${id}"] .sidebar-conversation-button`;
		await expect(world.page.locator(rowSelector(ids.alpha)).first()).toBeVisible({ timeout: T });
		await expect(world.page.locator(rowSelector(ids.beta)).first()).toBeVisible({ timeout: T });
		await world.app.evaluate(() => globalThis.__opens.splice(0));

		// The second press is on its way while the first one's tab is moved to the front.
		await world.app.evaluate((_electron, id) => globalThis.__holdTabAction("open", id), ids.beta);
		await world.page.evaluate(
			([first, second]) => {
				document.querySelector(first).click();
				document.querySelector(second).click();
			},
			[rowSelector(ids.alpha), rowSelector(ids.beta)],
		);
		await expect(world.page.locator(`.conversation-tab[data-tab-id="${ids.alpha}"]`)).toHaveAttribute("data-active", "true", { timeout: T });
		// The pane has drawn that and answered a question of main's since: whatever it does about
		// the tab in front, it has done.
		await world.page.evaluate(async () => {
			await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
			await window.namzu.projects();
		});
		assert.deepEqual(await world.app.evaluate(() => globalThis.__opens), []);
		await world.app.evaluate(() => globalThis.__releaseTabAction());
		await expect(world.page.getByText("beta answer", { exact: true })).toBeVisible({ timeout: T });
		await expect(world.page.locator('.conversation-tab[data-active="true"]')).toHaveAttribute("data-tab-id", ids.beta);
		await expect(world.page.getByRole("textbox", { name: "Message Namzu" })).toBeEditable({ timeout: T });
		assert.deepEqual(await world.app.evaluate(() => globalThis.__opens), [ids.beta]);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("New conversation's box takes words while the one before is still closing", { timeout: 300000 }, async () => {
	const world = await createWorld({
		tabs: "hidden",
		mainPreload: RECORD,
		rules: [{ match: /alpha question/, steps: [{ text: "alpha answer" }] }],
	});
	const box = () => world.page.getByRole("textbox", { name: "Message Namzu" });
	let failed = true;
	try {
		await launch(world);
		await openProjectHome(world);
		await send(world, "alpha question");
		await expect(world.page.getByText("alpha answer", { exact: true })).toBeVisible({ timeout: T });
		const sent = await box().getAttribute("data-draft-owner");
		await world.app.evaluate((_electron, id) => globalThis.__holdTabAction("close", id), sent);
		await world.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await expect.poll(() => world.app.evaluate(() => globalThis.__tabActionHeld()), { timeout: T }).toBe(true);
		await expect(box()).toBeEditable({ timeout: T });
		const fresh = await box().getAttribute("data-draft-owner");
		assert.notEqual(fresh, sent);
		await box().fill("written meanwhile");
		await world.app.evaluate(() => globalThis.__releaseTabAction());
		await expect(box()).toHaveValue("written meanwhile");
		await expect(box()).toHaveAttribute("data-draft-owner", fresh);
		await expect.poll(() => world.page.evaluate((id) => window.namzu.draft(id), fresh), { timeout: T }).toBe("written meanwhile");
		// The replaced tab is gone, and its conversation still opens from its row.
		await expect
			.poll(() => world.page.evaluate(async () => (await window.namzu.workspace()).layout.windows[0].root.tabs), { timeout: T })
			.toEqual([fresh]);
		await world.page.locator(`[data-app-sidebar] [data-thread-item][data-session-id="${sent}"] .sidebar-conversation-button`).first().click();
		await expect(world.page.getByText("alpha answer", { exact: true })).toBeVisible({ timeout: T });
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("the conversation being left is not drawn as loading while the pressed one is on its way", { timeout: 300000 }, async () => {
	const world = await createWorld({
		tabs: "hidden",
		mainPreload: HOLD,
		rules: ["alpha", "beta"].map((name) => ({ match: new RegExp(`${name} question`), steps: [{ text: `${name} answer` }] })),
	});
	const box = () => world.page.getByRole("textbox", { name: "Message Namzu" });
	const attach = () => world.page.getByRole("button", { name: "Add files to the next message" });
	const model = () => world.page.getByRole("button", { name: /^Model: / });
	let failed = true;
	try {
		await launch(world);
		await openProjectHome(world);
		const ids = {};
		for (const name of ["alpha", "beta"]) {
			await world.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
			await send(world, `${name} question`);
			await expect(world.page.getByText(`${name} answer`, { exact: true })).toBeVisible({ timeout: T });
			ids[name] = await box().getAttribute("data-draft-owner");
		}
		await expect(attach()).toBeEnabled({ timeout: T });

		// The pressed conversation's stored words are not answered yet: the pane has drawn its new tab
		// and still shows the one before.
		await world.app.evaluate(() => globalThis.__holdDrafts());
		await world.page.locator(`[data-app-sidebar] [data-thread-item][data-session-id="${ids.alpha}"] .sidebar-conversation-button`).first().click();
		await expect.poll(() => world.app.evaluate(() => globalThis.__draftHeld()), { timeout: T }).toBe(true);
		await world.page.evaluate(async () => {
			await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
			await window.namzu.projects();
		});
		await expect(world.page.getByText("beta answer", { exact: true })).toBeVisible();
		assert.equal(await attach().isDisabled(), false);
		assert.equal(await model().isDisabled(), false);

		await world.app.evaluate(() => globalThis.__releaseDraft());
		await expect(world.page.getByText("alpha answer", { exact: true })).toBeVisible({ timeout: T });
		await expect(box()).toBeEditable({ timeout: T });
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("a press on the other pane's conversation leaves this pane to finish its own", { timeout: 300000 }, async () => {
	const world = await createWorld({
		tabs: "shown",
		mainPreload: HOLD,
		rules: ["alpha", "beta", "delta"].map((name) => ({ match: new RegExp(`${name} question`), steps: [{ text: `${name} answer` }] })),
	});
	const panes = () => world.page.locator(".workspace-canvas-pane");
	const box = (at) => panes().nth(at).getByRole("textbox", { name: "Message Namzu" });
	const row = (id) => world.page.locator(`[data-app-sidebar] [data-thread-item][data-session-id="${id}"] .sidebar-conversation-button`).first();
	let failed = true;
	try {
		await launch(world);
		await openProjectHome(world);
		const ids = {};
		for (const name of ["alpha", "beta"]) {
			await world.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
			await send(world, `${name} question`);
			await expect(world.page.getByText(`${name} answer`, { exact: true })).toBeVisible({ timeout: T });
			ids[name] = await world.page.getByRole("textbox", { name: "Message Namzu" }).getAttribute("data-draft-owner");
		}
		await world.page.getByRole("button", { name: "New conversation tab" }).first().click({ button: "right" });
		await world.page.getByRole("menuitem", { name: "New conversation to the right" }).click();
		await expect(panes()).toHaveCount(2, { timeout: T });
		await expect(box(1)).toBeEditable({ timeout: T });
		await box(1).fill("delta question");
		await box(1).press("Enter");
		await expect(world.page.getByText("delta answer", { exact: true })).toBeVisible({ timeout: T });
		ids.delta = await box(1).getAttribute("data-draft-owner");

		// After a start the window has read only what each pane shows, so alpha is read when pressed.
		await relaunch(world);
		await expect(world.page.getByText("beta answer", { exact: true })).toBeVisible({ timeout: T });
		await expect(world.page.getByText("delta answer", { exact: true })).toBeVisible({ timeout: T });
		await expect(box(0)).toBeEditable({ timeout: T });
		await box(0).click();
		await world.app.evaluate(() => globalThis.__holdDrafts());
		await row(ids.alpha).click();
		await expect.poll(() => world.app.evaluate(() => globalThis.__draftHeld()), { timeout: T }).toBe(true);
		await row(ids.delta).click();
		// The other pane has the focus by now; only then are the stored words answered.
		await expect(panes().nth(1)).toHaveAttribute("data-focused", "true", { timeout: T });
		await world.app.evaluate(() => globalThis.__releaseDraft());
		await expect(panes().nth(0).getByText("alpha answer", { exact: true })).toBeVisible({ timeout: T });
		await expect(box(0)).toHaveAttribute("data-draft-owner", ids.alpha);
		await expect(box(0)).toBeEditable({ timeout: T });
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

/** The first call of this kind waits, before main does anything about it, until the flow lets it through. */
async function holdFirst(world, channel) {
	await world.app.evaluate(({ ipcMain }, name) => {
		const answer = ipcMain._invokeHandlers.get(name);
		const held = new Promise((done) => {
			globalThis.__letThrough = done;
		});
		globalThis.__heldAsked = false;
		globalThis.__heldAnswered = false;
		ipcMain._invokeHandlers.set(name, async (...args) => {
			if (globalThis.__heldAsked) return answer(...args);
			globalThis.__heldAsked = true;
			await held;
			const value = await answer(...args);
			globalThis.__heldAnswered = true;
			return value;
		});
	}, channel);
	return {
		asked: () => expect.poll(() => world.app.evaluate(() => globalThis.__heldAsked), { timeout: T }).toBe(true),
		// Answered, and the pane has drawn what came of it.
		release: async () => {
			await world.app.evaluate(() => globalThis.__letThrough());
			await expect.poll(() => world.app.evaluate(() => globalThis.__heldAnswered), { timeout: T }).toBe(true);
			await world.page.evaluate(async () => {
				await window.namzu.projects();
				await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
				await window.namzu.projects();
			});
		},
	};
}

/** Two conversations of one project with their tabs shown; the second is in front. */
async function twoTabs({ seed } = {}) {
	const world = await createWorld({
		tabs: "shown",
		seed,
		env: { SHELL: "/bin/sh" },
		rules: ["alpha", "beta"].map((name) => ({ match: new RegExp(`${name} question`), steps: [{ text: `${name} answer` }] })),
	});
	await launch(world);
	await openProjectHome(world);
	const box = () => world.page.getByRole("textbox", { name: "Message Namzu" });
	const ids = {};
	for (const name of ["alpha", "beta"]) {
		if (name === "beta") {
			await world.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
			await expect(box()).not.toHaveAttribute("data-draft-owner", ids.alpha, { timeout: T });
		}
		await send(world, `${name} question`);
		await expect(world.page.getByText(`${name} answer`, { exact: true })).toBeVisible({ timeout: T });
		ids[name] = await box().getAttribute("data-draft-owner");
	}
	const strip = () =>
		world.page.evaluate(async () => {
			const { root } = (await window.namzu.workspace()).layout.windows[0];
			return { tabs: root.tabs, front: root.activeTabId };
		});
	const press = async (id) => world.page.keyboard.press(`ControlOrMeta+${(await strip()).tabs.indexOf(id) + 1}`);
	return { world, ids, box, strip, press };
}

for (const [target, by] of [["alpha", "another conversation"], ["alpha", "another conversation's tab"], ["beta", "the number of the conversation in front"]])
	test(`${by} pressed while New is being made: it stays`, { timeout: 300000 }, async () => {
		const { world, ids, box, strip, press } = await twoTabs();
		let failed = true;
		try {
			const before = (await strip()).tabs.length;
			const made = await holdFirst(world, "namzu:newConversation");
			await world.page.keyboard.press("ControlOrMeta+n");
			await made.asked();
			// Pressed again meanwhile, New makes no second one.
			await world.page.keyboard.press("ControlOrMeta+n");
			if (target === "beta") await press(ids.beta);
			else if (by.endsWith("tab")) await world.page.getByRole("tab", { name: "alpha" }).click();
			else await world.page.locator(`[data-app-sidebar] [data-thread-item][data-session-id="${ids.alpha}"] .sidebar-conversation-button`).first().click();
			await expect(world.page.getByText(`${target} answer`, { exact: true })).toBeVisible({ timeout: T });
			await expect(box()).toBeEditable({ timeout: T });
			await expect(box()).toHaveAttribute("data-draft-owner", ids[target], { timeout: T });
			await box().fill("written here");
			await made.release();
			assert.equal((await strip()).tabs.length, before + 1);
			assert.equal((await strip()).front, ids[target]);
			await expect(box()).toHaveAttribute("data-draft-owner", ids[target]);
			await expect(box()).toHaveValue("written here");
			// New goes to the one that was made meanwhile.
			await world.page.keyboard.press("ControlOrMeta+n");
			await expect(box()).not.toHaveAttribute("data-draft-owner", ids[target], { timeout: T });
			await expect(box()).toBeEditable({ timeout: T });
			await expect(box()).toHaveValue("");
			assert.equal((await strip()).tabs.length, before + 1);
			assert.deepEqual(world.faults, []);
			failed = false;
		} finally {
			await dispose(world, { failed });
		}
	});

test("New pressed by its keys while a project without a chat is being opened: New comes", { timeout: 300000 }, async () => {
	const { world, ids, box, strip } = await twoTabs({
		seed: (w) => writeFileSync(join(w.home, "config.yaml"), "coordinator:\n  enabled: false\n"),
	});
	let failed = true;
	try {
		const draft = await holdFirst(world, "namzu:newConversation");
		await world.page.locator("[data-project-group]").first().getByText("project", { exact: true }).click();
		await draft.asked();
		await world.page.keyboard.press("ControlOrMeta+n");
		await expect(box()).not.toHaveAttribute("data-draft-owner", ids.beta, { timeout: T });
		await expect(box()).toBeEditable({ timeout: T });
		await expect.poll(async () => (await strip()).front, { timeout: T }).not.toBe(ids.beta);
		const made = (await strip()).front;
		await expect(box()).toHaveAttribute("data-draft-owner", made, { timeout: T });
		await box().fill("written here");
		await draft.release();
		assert.equal((await strip()).front, made);
		await expect(box()).toHaveAttribute("data-draft-owner", made);
		await expect(box()).toHaveValue("written here");
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

for (const back of [false, true])
	test(`a terminal${back ? " and then the conversation behind it" : ""} chosen while a project's chat is on its way: it stays in front`, { timeout: 300000 }, async () => {
		const { world, ids, box, strip, press } = await twoTabs();
		let failed = true;
		try {
			await world.page.getByRole("button", { name: "New terminal tab" }).click();
			const terminal = world.page.locator("section.terminal-pane");
			await expect(terminal).toBeVisible({ timeout: T });
			const shell = (await strip()).front;
			const from = world.model.requests.length;
			if (!back) {
				await press(ids.beta);
				await expect(box()).toBeEditable({ timeout: T });
			}
			const chat = await holdFirst(world, "namzu:openOverview");
			await world.page.locator("[data-project-group]").first().getByText("project", { exact: true }).click();
			await chat.asked();
			await press(back ? ids.beta : shell);
			if (back) {
				await expect(box()).toBeEditable({ timeout: T });
				await box().click();
				await world.page.keyboard.type("beta question again");
				await world.page.keyboard.press("Enter");
				await expect.poll(() => world.model.requests.length, { timeout: T }).toBeGreaterThan(from);
			} else await expect(terminal).toBeVisible({ timeout: T });
			await chat.release();
			assert.equal((await strip()).front, back ? ids.beta : shell);
			if (back) {
				await expect(box()).toHaveAttribute("data-draft-owner", ids.beta);
				await expect(world.page.getByText("beta question again", { exact: true })).toBeVisible({ timeout: T });
			} else await expect(terminal).toBeVisible();
			assert.deepEqual(world.faults, []);
			failed = false;
		} finally {
			await dispose(world, { failed });
		}
	});

/** The folder of a second project, whose engine does not answer before its gate is taken away. */
const holdSecond = (w) => {
	const gates = join(w.root, "gates");
	mkdirSync(gates);
	mkdirSync(join(w.root, "second"));
	writeFileSync(join(gates, "second.connect.hold"), "");
	w.env = { ...w.env, NAMZU_E2E_GATE_DIR: gates };
};

test("a terminal chosen while a project just added still connects: it stays in front", { timeout: 300000 }, async () => {
	const { world, ids, box, strip, press } = await twoTabs({ seed: holdSecond });
	const asks = (id) => world.page.evaluate(async (id) => (await window.namzu.projects()).find((item) => item.name === id)?.status, id);
	let failed = true;
	try {
		await world.page.getByRole("button", { name: "New terminal tab" }).click();
		const terminal = world.page.locator("section.terminal-pane");
		await expect(terminal).toBeVisible({ timeout: T });
		const shell = (await strip()).front;
		await press(ids.beta);
		await expect(box()).toBeEditable({ timeout: T });
		await addFolderFromSearch(world, join(world.root, "second"));
		await expect(world.page.getByText("Opening…", { exact: true })).toBeVisible({ timeout: T });
		await press(shell);
		await expect(terminal).toBeVisible({ timeout: T });
		rmSync(join(world.root, "gates", "second.connect.hold"));
		await expect.poll(() => asks("second"), { timeout: T }).toBe("ready");
		await world.page.evaluate(async () => {
			await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
			await window.namzu.projects();
		});
		assert.equal((await strip()).front, shell);
		await expect(terminal).toBeVisible();
		await press(ids.beta);
		await expect(world.page.getByText("beta answer", { exact: true })).toBeVisible({ timeout: T });
		await expect(box()).toHaveAttribute("data-draft-owner", ids.beta, { timeout: T });
		await expect(box()).toBeEditable({ timeout: T });
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

for (const chats of [true, false])
	test(`a connecting project's name pressed with a terminal in front: its ${chats ? "chat" : "draft"} opens once it is ready`, { timeout: 300000 }, async () => {
		const { world, ids, box, strip, press } = await twoTabs({
			seed: (w) => {
				holdSecond(w);
				if (!chats) writeFileSync(join(w.home, "config.yaml"), "coordinator:\n  enabled: false\n");
			},
		});
		let failed = true;
		try {
			await world.page.getByRole("button", { name: "New terminal tab" }).click();
			const terminal = world.page.locator("section.terminal-pane");
			await expect(terminal).toBeVisible({ timeout: T });
			const shell = (await strip()).front;
			await press(ids.beta);
			await expect(box()).toBeEditable({ timeout: T });
			await addFolderFromSearch(world, join(world.root, "second"));
			await expect(world.page.getByText("Opening…", { exact: true })).toBeVisible({ timeout: T });
			// The terminal is chosen first, and the project after it.
			await press(shell);
			await expect(terminal).toBeVisible({ timeout: T });
			await world.page.locator("[data-project-group]").getByText("second", { exact: true }).first().click();
			assert.equal((await strip()).front, shell);
			rmSync(join(world.root, "gates", "second.connect.hold"));
			await expect(terminal).toHaveCount(0, { timeout: T });
			await expect(box()).toBeEditable({ timeout: T });
			const { front } = await strip();
			assert.ok(![shell, ids.alpha, ids.beta].includes(front));
			await expect(box()).toHaveAttribute("data-draft-owner", front, { timeout: T });
			assert.deepEqual(world.faults, []);
			failed = false;
		} finally {
			await dispose(world, { failed });
		}
	});
