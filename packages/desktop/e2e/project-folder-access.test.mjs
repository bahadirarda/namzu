// "Give access to a folder", in the real Electron app, the real CLI host and the scripted model: a project
// with no folder is given folders from the chip, the card and the Environment page, each with the plain
// consent; the first folder becomes the default; with "Ask every time" a new conversation asks which folder
// to use and the model is told; a folder inside a given one is already covered; removing a folder and turning
// "Your computer" off revoke; the record keeps the states across a restart and the older files stay in step.
// Pictures (opt in): FOLDER_ACCESS_SHOTS=<folder>.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/project-folder-access.test.mjs
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, picture, pictureDir, relaunch, repoRoot, send } from "./harness.mjs";

const T = 90_000;
const SHOTS = pictureDir(process.env.FOLDER_ACCESS_SHOTS, resolve(repoRoot, "research/project-folder-access"));

const settled = (w) =>
	w.page.evaluate(async () => {
		const ending = document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
		await Promise.all(ending.map((a) => a.finished.catch(() => undefined)));
		await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
	});
const shot = async (w, name) => {
	await settled(w);
	await picture(w.page, { path: join(SHOTS, `${name}.png`) });
};
async function resize(w, width, height) {
	await w.app.evaluate(
		({ BrowserWindow }, size) => {
			for (const win of BrowserWindow.getAllWindows()) win.setSize(size.width, size.height);
		},
		{ width, height },
	);
	await expect.poll(() => w.page.evaluate(() => window.innerWidth)).toBeLessThanOrEqual(width);
}
async function setAppearance(w, value) {
	await w.page.evaluate((next) => {
		localStorage.setItem("namzu.appearance", next);
		window.dispatchEvent(new StorageEvent("storage", { key: "namzu.appearance", newValue: next }));
	}, value);
	await expect(w.page.locator("html")).toHaveClass(value === "dark" ? /dark/ : /^(?!.*dark)/);
}
/** What no part of the picture may do: scroll sideways, or put a box outside the window. */
async function assertFits(w, selectors, label) {
	const fit = await w.page.evaluate((list) => {
		const boxes = list.map((s) => [s, document.querySelector(s)?.getBoundingClientRect().toJSON()]);
		return { scroll: document.documentElement.scrollWidth - document.documentElement.clientWidth, boxes, width: window.innerWidth, height: window.innerHeight };
	}, selectors);
	assert.ok(fit.scroll <= 0, `${label}: nothing scrolls sideways`);
	for (const [selector, box] of fit.boxes) {
		assert.ok(box, `${label}: ${selector} is drawn`);
		assert.ok(box.left >= 0 && box.right <= fit.width && box.top >= 0 && box.bottom <= fit.height, `${label}: ${selector} is inside the window ${JSON.stringify(box)}`);
	}
}
const records = (w) => JSON.parse(readFileSync(join(w.userData, "project-records.json"), "utf8")).projects[0];
const olderFile = (w, name) => JSON.parse(readFileSync(join(w.userData, name), "utf8"));
const lastRequest = (w) => JSON.stringify(w.model.requests.at(-1)?.messages ?? []);
const pick = (w, folder) =>
	w.app.evaluate((_e, path) => {
		globalThis.__e2eDialog.open = [path];
	}, folder);

const seedOverviewOff = (w) => {
	mkdirSync(w.home, { recursive: true });
	writeFileSync(join(w.home, "config.yaml"), "coordinator:\n  enabled: false\n");
};

async function createFolderless(w, name) {
	await w.page.getByRole("button", { name: "New project", exact: true }).first().click();
	await expect(w.page.locator(".new-project-page")).toBeVisible({ timeout: T });
	await w.page.getByLabel("Project name").fill(name);
	await w.page.getByRole("button", { name: "Create project" }).click();
	await expect(w.page.locator("[data-project-group]").first()).toContainText(name, { timeout: T });
	// This flow is about the project's home (its draft conversation and folder strip), which the project's own
	// chat replaces while the Overview is on; the chat has its own flows, so the Overview is off here.
	await w.page.getByRole("button", { name: new RegExp(`^Open ${name}`) }).first().click();
}

const rules = [
	{ match: /hello garden/i, steps: [{ text: "Hello from the garden." }] },
	{ match: /more garden/i, steps: [{ text: "More from the garden." }] },
	{ match: /hello field/i, steps: [{ text: "Hello from the field." }] },
	{ match: /hello barn/i, steps: [{ text: "Hello from the barn." }] },
];

test("give access to a folder: consent, default, ask every time, covered folders, revoke, restart", { timeout: 800_000 }, async () => {
	const w = await createWorld({ answerHistory: true, tabs: "hidden", rules, seed: seedOverviewOff });
	const field = join(w.root, "field");
	const barn = join(w.root, "barn");
	mkdirSync(join(field, "inner"), { recursive: true });
	mkdirSync(barn, { recursive: true });
	writeFileSync(join(field, "note.txt"), "grass");
	let failed = true;
	try {
		await launch(w);
		await createFolderless(w, "Garden");
		let page, strip, settings, consent, footer;
		// The window is a new one after a restart: the locators follow it.
		const bind = () => {
			page = w.page;
			strip = page.locator("[data-project-folder-strip]");
			settings = page.locator("[data-project-settings]");
			consent = page.getByRole("dialog", { name: "Give this project access to a folder?" });
			footer = page.locator(".composer-project-control").first();
		};
		bind();
		await expect(strip.getByRole("button", { name: "No folder yet" })).toBeVisible({ timeout: T });

		// The card does not say again what the chip says, and the footer says what is true.
		const card = strip.locator("[data-no-folder-card]");
		await expect(card).toContainText("Chat, research, web and documents work now");
		assert.doesNotMatch(await card.innerText(), /No folder yet/i);
		await expect(footer).toContainText("Garden");
		await expect(footer).toContainText("No folder");
		assert.doesNotMatch(await footer.innerText(), /This computer/);
		await shot(w, "1-no-folder-home-dark");

		// A conversation that exists before any folder does: it stays in the project's files.
		await send(w, "hello garden");
		await expect(page.getByText("Hello from the garden.", { exact: true })).toBeVisible({ timeout: T });
		assert.doesNotMatch(lastRequest(w), /Work folder:/);
		await page.getByRole("button", { name: /^Open Garden/ }).first().click();
		await expect(strip.getByRole("button", { name: "No folder yet" })).toBeVisible({ timeout: T });

		// The chip of a project with no folder starts the grant. Cancel gives nothing.
		await pick(w, field);
		await strip.getByRole("button", { name: "No folder yet" }).click();
		await expect(consent).toBeVisible({ timeout: T });
		await expect(consent).toContainText(field);
		await expect(consent).toContainText("can read and edit files here and run commands, including in folders inside it");
		await expect(consent).toContainText("sending, merging, pushing, publishing and deleting still ask you");
		await expect(consent).toContainText("remove it any time in Project settings, Environment");
		assert.doesNotMatch(await consent.innerText(), /\bnamzu (?:[a-z-]+ )+--?\w|worktree/i, "no terminal commands, no worktree switch yet");
		await shot(w, "2-consent-dark");
		await assertFits(w, ["[data-grant-folder-dialog]"], "consent, dark 1280");
		await consent.getByRole("button", { name: "Cancel" }).click();
		await expect(consent).toHaveCount(0);
		assert.deepEqual(records(w).folders, []);

		// The card does the same; Give access grants it, the first folder becomes the default.
		await card.getByRole("button", { name: "Give access to a folder" }).click();
		await expect(consent).toBeVisible({ timeout: T });
		await consent.getByRole("button", { name: "Give access" }).click();
		await expect(consent).toHaveCount(0, { timeout: T });
		await expect(strip.getByRole("button", { name: "field" })).toBeVisible({ timeout: T });
		await expect(card).toHaveCount(0);
		await expect(footer).toContainText("This computer");
		const granted = records(w);
		assert.deepEqual(granted.folders, [{ path: field, state: "active" }]);
		assert.equal(granted.startIn, field);
		assert.ok(granted.filesFolder, "the files area is kept");
		// The older files are kept in step: the extra folder, the project key is the files area.
		assert.deepEqual(olderFile(w, "project-folders.json")[granted.filesFolder].extra, [field]);
		await shot(w, "3-after-grant-home-dark");

		// The conversation that already had a message stays in the files; a new one works in the folder.
		// (A project's own chat is listed under the project's name, not the first message.)
		await page.locator("[data-project-group]").first().locator("li[data-thread-item]").first().getByRole("button").click();
		await expect(page.getByText("Hello from the garden.", { exact: true })).toBeVisible({ timeout: T });
		await send(w, "more garden");
		await expect(page.getByText("More from the garden.", { exact: true })).toBeVisible({ timeout: T });
		assert.doesNotMatch(lastRequest(w), /Work folder:/, "an earlier conversation stays in the files area");
		await page.getByRole("button", { name: /^Open Garden/ }).first().click();
		await expect(strip.getByRole("button", { name: "field" })).toBeVisible({ timeout: T });
		await send(w, "hello field");
		await expect(page.getByText("Hello from the field.", { exact: true })).toBeVisible({ timeout: T });
		assert.match(lastRequest(w), /Work folder:/);
		assert.ok(lastRequest(w).includes(field), "the model is told the folder");
		const conversation = Object.keys(records(w).conversationFolders ?? {});
		assert.equal(conversation.length, 1);

		// The Environment page: a second folder is given there; the default stays the first.
		await page.getByRole("button", { name: /^Open Garden/ }).first().click();
		await strip.getByRole("button", { name: "field" }).click();
		await expect(settings.locator("[data-project-environment]")).toBeVisible({ timeout: T });
		await pick(w, barn);
		await settings.getByRole("button", { name: "Give access to a folder" }).click();
		await expect(consent).toBeVisible({ timeout: T });
		await consent.getByRole("button", { name: "Give access" }).click();
		await expect(settings.locator(".project-folders li")).toHaveCount(2, { timeout: T });
		await expect(settings.locator(".project-folders li").first()).toContainText("Default");
		await shot(w, "4-environment-two-folders-dark");
		await assertFits(w, ["[data-project-settings]"], "environment, dark 1280");

		// A folder inside a given one is already covered, in words.
		await pick(w, join(field, "inner"));
		await settings.getByRole("button", { name: "Give access to a folder" }).click();
		await expect(settings.getByRole("alert")).toContainText("already covers that folder", { timeout: T });
		await expect(consent).toHaveCount(0);

		// Default folder: Ask every time. The next new conversation asks which folder.
		await settings.getByRole("combobox", { name: "Default folder" }).click();
		await page.getByRole("option", { name: "Ask every time" }).click();
		await expect.poll(() => records(w).startIn, { timeout: T }).toBe("ask");
		await shot(w, "5-environment-ask-dark");
		await page.keyboard.press("Escape");
		await page.getByRole("button", { name: /^Open Garden/ }).first().click();
		const choose = page.getByRole("dialog", { name: "Which folder should this conversation use?" });
		await page.getByRole("textbox", { name: "Message Namzu" }).fill("hello barn");
		await page.getByRole("button", { name: "Send message" }).click();
		await expect(choose).toBeVisible({ timeout: T });
		await shot(w, "6-which-folder-dark");
		await assertFits(w, ["[data-conversation-folder-dialog]"], "chooser, dark 1280");
		// Cancel sends nothing and keeps the words.
		const before = w.model.requests.length;
		await choose.getByRole("button", { name: "Cancel" }).click();
		await expect(choose).toHaveCount(0);
		assert.equal(w.model.requests.length, before);
		await expect(page.getByRole("textbox", { name: "Message Namzu" })).toHaveValue("hello barn");
		await page.getByRole("button", { name: "Send message" }).click();
		await expect(choose).toBeVisible({ timeout: T });
		await choose.getByRole("radio", { name: /barn/ }).click();
		await choose.getByRole("button", { name: "Continue" }).click();
		await expect(page.getByText("Hello from the barn.", { exact: true })).toBeVisible({ timeout: T });
		assert.ok(lastRequest(w).includes(barn), "the model is told the folder that was chosen");
		const inBarn = Object.entries(records(w).conversationFolders).find(([, path]) => path === barn);
		assert.ok(inBarn, "the choice is kept with the conversation");

		// Remove the folder the conversation works in: it is forgotten, and the list is the other folder.
		await page.getByRole("button", { name: /^Open Garden/ }).first().click();
		await strip.getByRole("button", { name: "2 folders" }).click();
		await expect(settings.locator("[data-project-environment]")).toBeVisible({ timeout: T });
		await settings.getByRole("button", { name: `Remove ${barn}` }).click();
		const removing = page.getByRole("dialog", { name: "Remove this folder?" });
		await expect(removing).toContainText("stops now");
		await shot(w, "7-remove-folder-dark");
		await removing.getByRole("button", { name: "Remove" }).click();
		await expect(settings.locator(".project-folders li")).toHaveCount(1, { timeout: T });
		assert.equal(records(w).conversationFolders?.[inBarn[0]], undefined, "work started in it is forgotten");
		assert.deepEqual(records(w).folders.map((item) => item.path), [field]);

		// Turning "Your computer" off revokes every folder; On does not bring them back until allowed.
		await pick(w, barn);
		await settings.getByRole("button", { name: "Give access to a folder" }).click();
		await consent.getByRole("button", { name: "Give access" }).click();
		await expect(settings.locator(".project-folders li")).toHaveCount(2, { timeout: T });
		await settings.getByRole("combobox", { name: "Your computer" }).click();
		await page.getByRole("option", { name: "Off", exact: true }).click();
		await page.getByRole("dialog", { name: "Turn off access to your computer?" }).getByRole("button", { name: "Turn off" }).click();
		await expect(settings.locator('.project-folders li[data-state="revoked"]')).toHaveCount(2, { timeout: T });
		assert.deepEqual(records(w).folders.map((item) => item.state), ["revoked", "revoked"]);
		assert.equal(olderFile(w, "project-access.json").projects[records(w).id].computer, false);
		assert.deepEqual(olderFile(w, "project-folders.json")[records(w).filesFolder]?.extra ?? [], []);
		await shot(w, "8-computer-off-dark");
		await page.keyboard.press("Escape");
		await expect(strip.getByRole("button", { name: "No folder yet" })).toBeVisible({ timeout: T });
		await expect(footer).toContainText("No folder");

		// Restart: the states are kept. Turn the computer on and allow one folder.
		await relaunch(w);
		bind();
		await expect(page.locator("[data-project-group]").first()).toContainText("Garden", { timeout: T });
		assert.deepEqual(records(w).folders.map((item) => item.state), ["revoked", "revoked"]);
		await page.getByRole("button", { name: /^Open Garden/ }).first().click();
		// While the computer is off the chip says why nothing can be given, and gives nothing.
		await pick(w, barn);
		await strip.getByRole("button", { name: "No folder yet" }).click();
		await expect(strip.getByRole("alert")).toContainText("Turn on", { timeout: T });
		await expect(consent).toHaveCount(0);
		await page.getByRole("button", { name: /^Open / }).first().click({ button: "right" });
		await page.getByRole("menuitem", { name: "Project settings" }).click();
		await settings.getByRole("navigation", { name: "Project settings sections" }).getByRole("button", { name: "Environment" }).click();
		await settings.getByRole("combobox", { name: "Your computer" }).click();
		await page.getByRole("option", { name: "On", exact: true }).click();
		await expect(settings.getByRole("button", { name: `Allow ${field}` })).toBeEnabled({ timeout: T });
		await settings.getByRole("button", { name: `Allow ${field}` }).click();
		await expect(settings.locator('.project-folders li[data-state="active"]')).toHaveCount(1, { timeout: T });
		assert.deepEqual(records(w).folders.map((item) => item.state), ["active", "revoked"]);
		assert.equal(records(w).computer, undefined);
		await shot(w, "9-allowed-again-dark");
		await page.keyboard.press("Escape");

		// Light, and a narrow window: nothing overflows or overlaps on the screens this adds.
		await setAppearance(w, "light");
		await page.getByRole("button", { name: /^Open Garden/ }).first().click();
		await strip.getByRole("button", { name: "field" }).click();
		await expect(settings.locator("[data-project-environment]")).toBeVisible({ timeout: T });
		await shot(w, "10-environment-light");
		await resize(w, 900, 820);
		await shot(w, "11-environment-900-light");
		await assertFits(w, ["[data-project-settings]"], "environment, light 900");
		const rows = await settings.locator(".project-folders li").evaluateAll((items) =>
			items.map((item) => ({ scroll: item.scrollWidth - item.clientWidth })),
		);
		assert.ok(rows.every((row) => row.scroll <= 1), `no folder row overflows ${JSON.stringify(rows)}`);
		const meadow = join(w.root, "meadow");
		mkdirSync(meadow, { recursive: true });
		await pick(w, meadow);
		await settings.getByRole("button", { name: "Give access to a folder" }).click();
		await expect(consent).toBeVisible({ timeout: T });
		await shot(w, "12-consent-900-light");
		await assertFits(w, ["[data-grant-folder-dialog]"], "consent, light 900");
		await consent.getByRole("button", { name: "Cancel" }).click();
		await page.keyboard.press("Escape");
		await expect(settings).toHaveCount(0, { timeout: T });
		// The chooser, narrow and light: the project asks again because the default is "Ask every time".
		await page.getByRole("button", { name: /^Open Garden/ }).first().click();
		await page.getByRole("textbox", { name: "Message Namzu" }).fill("hello field");
		await page.getByRole("button", { name: "Send message" }).click();
		const again = page.getByRole("dialog", { name: "Which folder should this conversation use?" });
		await expect(again).toBeVisible({ timeout: T });
		await shot(w, "13-which-folder-900-light");
		await assertFits(w, ["[data-conversation-folder-dialog]"], "chooser, light 900");
		await again.getByRole("button", { name: "Cancel" }).click();
		await setAppearance(w, "dark");
		await resize(w, 1280, 820);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("a folder project: its own folder, a folder given besides it, the chip counts both", { timeout: 400_000 }, async () => {
	const w = await createWorld({ answerHistory: true, tabs: "hidden", rules, seed: seedOverviewOff });
	const extra = join(w.root, "extra-folder");
	mkdirSync(extra, { recursive: true });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		const page = w.page;
		await page.getByRole("button", { name: /^Open project/ }).first().click();
		const strip = page.locator("[data-project-folder-strip]");
		const settings = page.locator("[data-project-settings]");
		const consent = page.getByRole("dialog", { name: "Give this project access to a folder?" });
		await expect(strip.getByRole("button", { name: "project", exact: true })).toBeVisible({ timeout: T });
		// The footer of a folder project says where the work runs, as it always did.
		await expect(page.locator(".composer-project-control").first()).toContainText("This computer");
		await strip.getByRole("button", { name: "project", exact: true }).click();
		await expect(settings.locator("[data-project-environment]")).toBeVisible({ timeout: T });
		await expect(settings.locator(".project-folders li")).toHaveCount(1);
		await expect(settings.locator(".project-folders li").first()).toContainText("Default");
		await expect(settings.getByRole("button", { name: /^Remove / })).toHaveCount(0);
		await pick(w, extra);
		await settings.getByRole("button", { name: "Give access to a folder" }).click();
		await expect(consent).toContainText("Conversations in project can read and edit files here");
		await consent.getByRole("button", { name: "Give access" }).click();
		await expect(settings.locator(".project-folders li")).toHaveCount(2, { timeout: T });
		// The folder given is not the default: the project's own folder still is.
		assert.equal(records(w).startIn, undefined);
		assert.deepEqual(records(w).folders.map((item) => item.state), ["active", "active"]);
		assert.deepEqual(olderFile(w, "project-folders.json")[w.project].extra, [extra]);
		await shot(w, "14-folder-project-environment-dark");
		await page.keyboard.press("Escape");
		await expect(strip.getByRole("button", { name: "2 folders" })).toBeVisible({ timeout: T });
		await shot(w, "15-folder-project-home-dark");
		// A new conversation starts in the project's own folder: the model is told no other work folder.
		await send(w, "hello garden");
		await expect(page.getByText("Hello from the garden.", { exact: true })).toBeVisible({ timeout: T });
		assert.doesNotMatch(lastRequest(w), /Work folder:/);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
