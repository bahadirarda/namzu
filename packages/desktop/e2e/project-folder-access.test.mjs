// "Give access to a folder", in the real Electron app, the real CLI host and the scripted model: a project
// with no folder is given folders on its settings' Environment page, each with the plain consent; the first
// folder becomes the default and a new conversation works in it; another folder can be set as default; a
// folder inside a given one is already covered; removing a folder and turning "Your computer" off revoke; the
// record keeps the states across a restart and the older files stay in step.
// Pictures (opt in): FOLDER_ACCESS_SHOTS=<folder>.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/project-folder-access.test.mjs
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, picture, pictureDir, relaunch, repoRoot, send } from "./harness.mjs";

const T = 90_000;
const SHOTS = pictureDir(process.env.FOLDER_ACCESS_SHOTS, resolve(repoRoot, "e2e-pictures/project-folder-access"));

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
	await expect(w.page.locator(".new-project-dialog")).toBeVisible({ timeout: T });
	await w.page.getByLabel("Project name").fill(name);
	await w.page.getByRole("button", { name: "Create project" }).click();
	await expect(w.page.locator("[data-project-group]").first()).toContainText(name, { timeout: T });
	await w.page.getByRole("button", { name: new RegExp(`^Open ${name}`) }).first().click();
}

/** Project settings, Environment, from the project's row: the one place its folders are listed. */
async function openEnvironment(w) {
	await w.page.locator("[data-project-group]").first().getByRole("button", { name: /^Open / }).first().click({ button: "right" });
	await w.page.getByRole("menuitem", { name: "Edit", exact: true }).click();
	const settings = w.page.locator("[data-project-settings]");
	await settings.getByRole("navigation", { name: "Project settings sections" }).getByRole("button", { name: "Environment" }).click();
	await expect(settings.locator("[data-project-environment]")).toBeVisible({ timeout: T });
}
async function closeSettings(w) {
	await w.page.keyboard.press("Escape");
	await expect(w.page.locator("[data-project-settings]")).toHaveCount(0, { timeout: T });
}
/** A conversation of its own, beside the project's. */
async function newConversation(w) {
	await w.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
	await expect(w.page.locator("[data-composer-home]")).toBeVisible({ timeout: T });
}
/** What the home screen and the message box no longer say about folders. */
async function assertNoFolderControls(w) {
	await expect(w.page.getByRole("textbox", { name: "Message Namzu" })).toBeVisible({ timeout: T });
	await expect(w.page.locator("[data-project-folder-strip]")).toHaveCount(0);
	await expect(w.page.locator("[data-no-folder-card]")).toHaveCount(0);
	await expect(w.page.getByText(/No folder/)).toHaveCount(0);
}

const rules = [
	{ match: /hello garden/i, steps: [{ text: "Hello from the garden." }] },
	{ match: /more garden/i, steps: [{ text: "More from the garden." }] },
	{ match: /hello field/i, steps: [{ text: "Hello from the field." }] },
	{ match: /hello barn/i, steps: [{ text: "Hello from the barn." }] },
];

test("give access to a folder: consent, default, set as default, covered folders, revoke, restart", { timeout: 800_000 }, async () => {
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
		let page, settings, consent, give;
		// The window is a new one after a restart: the locators follow it.
		const bind = () => {
			page = w.page;
			settings = page.locator("[data-project-settings]");
			consent = page.getByRole("dialog", { name: "Give this project access to a folder?" });
			give = settings.getByRole("button", { name: "Give access to a folder" });
		};
		bind();
		await assertNoFolderControls(w);
		await shot(w, "1-no-folder-home-dark");

		// A conversation that exists before any folder does: it stays in the project's files.
		await send(w, "hello garden");
		await expect(page.getByText("Hello from the garden.", { exact: true })).toBeVisible({ timeout: T });
		assert.doesNotMatch(lastRequest(w), /Work folder:/);

		// Environment starts the grant. Cancel gives nothing.
		await openEnvironment(w);
		await expect(settings.locator("[data-project-folders-empty]")).toHaveText("No folder yet.");
		await pick(w, field);
		await give.click();
		await expect(consent).toBeVisible({ timeout: T });
		// A long path is cut in the middle where it is shown; all of it is there to be read in full.
		await expect(consent.locator(".grant-folder-path")).toHaveAttribute("title", field);
		await expect(consent.locator(".grant-folder-path")).toContainText("/field");
		await expect(consent).toContainText("can read and edit files here and run commands, including in folders inside it");
		await expect(consent).toContainText("sending, merging, pushing, publishing and deleting still ask you");
		await expect(consent).toContainText("remove it any time in Project settings, Environment");
		assert.doesNotMatch(await consent.innerText(), /\bnamzu (?:[a-z-]+ )+--?\w|worktree/i, "no terminal commands, no worktree switch yet");
		await shot(w, "2-consent-dark");
		await assertFits(w, ["[data-grant-folder-dialog]"], "consent, dark 1280");
		await consent.getByRole("button", { name: "Cancel" }).click();
		await expect(consent).toHaveCount(0);
		assert.deepEqual(records(w).folders, []);

		// Give access grants it, and the first folder becomes the default.
		await give.click();
		await expect(consent).toBeVisible({ timeout: T });
		await consent.getByRole("button", { name: "Give access" }).click();
		await expect(consent).toHaveCount(0, { timeout: T });
		await expect(settings.locator(".project-folders li")).toHaveCount(1, { timeout: T });
		await expect(settings.locator(".project-folders li").first()).toContainText("field");
		await expect(settings.locator(".project-folders li").first()).toContainText("Default");
		const granted = records(w);
		assert.deepEqual(granted.folders, [{ path: field, state: "active" }]);
		assert.equal(granted.startIn, field);
		assert.ok(granted.filesFolder, "the files area is kept");
		// The older files are kept in step: the extra folder, the project key is the files area.
		assert.deepEqual(olderFile(w, "project-folders.json")[granted.filesFolder].extra, [field]);
		await shot(w, "3-after-grant-environment-dark");
		await closeSettings(w);
		await assertNoFolderControls(w);

		// The conversation that already had a message stays in the files, and is told about the folder
		// with its next message.
		await send(w, "more garden");
		await expect(page.getByText("More from the garden.", { exact: true })).toBeVisible({ timeout: T });
		assert.doesNotMatch(lastRequest(w), /Work folder:/, "an earlier conversation stays in the files area");
		assert.ok(lastRequest(w).includes(field), "an open conversation is told about the folder");

		// A new one works in the folder marked Default.
		await newConversation(w);
		await send(w, "hello field");
		await expect(page.getByText("Hello from the field.", { exact: true })).toBeVisible({ timeout: T });
		assert.match(lastRequest(w), /Work folder:/);
		assert.ok(lastRequest(w).includes(field), "the model is told the folder");
		assert.deepEqual(Object.values(records(w).conversationFolders ?? {}), [field]);

		// A second folder is given on the same page; the default stays the first.
		await openEnvironment(w);
		await pick(w, barn);
		await give.click();
		await expect(consent).toBeVisible({ timeout: T });
		await consent.getByRole("button", { name: "Give access" }).click();
		await expect(settings.locator(".project-folders li")).toHaveCount(2, { timeout: T });
		await expect(settings.locator(".project-folders li").first()).toContainText("Default");
		await shot(w, "4-environment-two-folders-dark");
		await assertFits(w, ["[data-project-settings]"], "environment, dark 1280");

		// A folder inside a given one is already covered, in words.
		await pick(w, join(field, "inner"));
		await give.click();
		await expect(settings.getByRole("alert")).toContainText("already covers that folder", { timeout: T });
		await expect(consent).toHaveCount(0);

		// Set as default: the next new conversation works there, without being asked.
		await settings.getByRole("button", { name: `Set ${barn} as default` }).click();
		await expect.poll(() => records(w).startIn, { timeout: T }).toBe(barn);
		await expect(settings.locator(".project-folders li").filter({ hasText: "barn" })).toContainText("Default");
		await expect(settings.locator(".project-folders li").filter({ hasText: "field" })).not.toContainText("Default");
		await shot(w, "5-environment-barn-default-dark");
		await closeSettings(w);
		await newConversation(w);
		await send(w, "hello barn");
		await expect(page.getByText("Hello from the barn.", { exact: true })).toBeVisible({ timeout: T });
		assert.match(lastRequest(w), /Work folder:/);
		assert.ok(lastRequest(w).includes(barn), "the model is told the folder marked Default");
		const inBarn = Object.entries(records(w).conversationFolders).find(([, path]) => path === barn);
		assert.ok(inBarn, "the folder is kept with the conversation");
		assert.ok(Object.values(records(w).conversationFolders).includes(field), "the earlier one keeps its folder");

		// Remove the folder the conversation works in: it is forgotten, and the list is the other folder.
		await openEnvironment(w);
		await settings.getByRole("button", { name: `Remove ${barn}` }).click();
		const removing = page.getByRole("dialog", { name: "Remove this folder?" });
		await expect(removing).toContainText("stop now");
		await shot(w, "7-remove-folder-dark");
		await removing.getByRole("button", { name: "Remove" }).click();
		await expect(settings.locator(".project-folders li")).toHaveCount(1, { timeout: T });
		assert.equal(records(w).conversationFolders?.[inBarn[0]], undefined, "work started in it is forgotten");
		assert.deepEqual(records(w).folders.map((item) => item.path), [field]);

		// Turning "Your computer" off revokes every folder; On does not bring them back until allowed.
		await pick(w, barn);
		await give.click();
		await consent.getByRole("button", { name: "Give access" }).click();
		await expect(settings.locator(".project-folders li")).toHaveCount(2, { timeout: T });
		await settings.getByRole("combobox", { name: "Your computer" }).click();
		await page.getByRole("option", { name: "Off", exact: true }).click();
		await page.getByRole("dialog", { name: "Turn off access to your computer?" }).getByRole("button", { name: "Turn off" }).click();
		await expect(settings.locator('.project-folders li[data-state="revoked"]')).toHaveCount(2, { timeout: T });
		assert.deepEqual(records(w).folders.map((item) => item.state), ["revoked", "revoked"]);
		assert.equal(olderFile(w, "project-access.json").projects[records(w).id].computer, false);
		assert.deepEqual(olderFile(w, "project-folders.json")[records(w).filesFolder]?.extra ?? [], []);
		// While the computer is off nothing can be given, and the button says why.
		await expect(give).toBeDisabled();
		await expect(give).toHaveAttribute("title", "Turn on “Your computer” first.");
		await shot(w, "8-computer-off-dark");
		await closeSettings(w);
		await assertNoFolderControls(w);

		// Restart: the states are kept. Turn the computer on and allow one folder.
		await relaunch(w);
		bind();
		await expect(page.locator("[data-project-group]").first()).toContainText("Garden", { timeout: T });
		assert.deepEqual(records(w).folders.map((item) => item.state), ["revoked", "revoked"]);
		await openEnvironment(w);
		await expect(give).toBeDisabled();
		await settings.getByRole("combobox", { name: "Your computer" }).click();
		await page.getByRole("option", { name: "On", exact: true }).click();
		await expect(settings.getByRole("button", { name: `Allow ${field}` })).toBeEnabled({ timeout: T });
		await settings.getByRole("button", { name: `Allow ${field}` }).click();
		await expect(settings.locator('.project-folders li[data-state="active"]')).toHaveCount(1, { timeout: T });
		assert.deepEqual(records(w).folders.map((item) => item.state), ["active", "revoked"]);
		assert.equal(records(w).computer, undefined);
		await shot(w, "9-allowed-again-dark");
		await closeSettings(w);

		// Light, and a narrow window: nothing overflows or overlaps on the screens this adds.
		await setAppearance(w, "light");
		await openEnvironment(w);
		await shot(w, "10-environment-light");
		await resize(w, 900, 820);
		await shot(w, "11-environment-900-light");
		await assertFits(w, ["[data-project-settings]"], "environment, light 900");
		const rows = await settings.locator(".project-folders li").evaluateAll((items) =>
			items.map((item) => ({ scroll: item.scrollWidth - item.clientWidth })),
		);
		assert.ok(rows.length > 0 && rows.every((row) => row.scroll <= 1), `no folder row overflows ${JSON.stringify(rows)}`);
		const meadow = join(w.root, "meadow");
		mkdirSync(meadow, { recursive: true });
		await pick(w, meadow);
		await give.click();
		await expect(consent).toBeVisible({ timeout: T });
		await shot(w, "12-consent-900-light");
		await assertFits(w, ["[data-grant-folder-dialog]"], "consent, light 900");
		await consent.getByRole("button", { name: "Cancel" }).click();
		await closeSettings(w);
		await setAppearance(w, "dark");
		await resize(w, 1280, 820);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("a folder project: its own folder and a folder given besides it, listed in Environment", { timeout: 400_000 }, async () => {
	const w = await createWorld({ answerHistory: true, tabs: "hidden", rules, seed: seedOverviewOff });
	const extra = join(w.root, "extra-folder");
	mkdirSync(extra, { recursive: true });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		const page = w.page;
		await assertNoFolderControls(w);
		const settings = page.locator("[data-project-settings]");
		const consent = page.getByRole("dialog", { name: "Give this project access to a folder?" });
		await openEnvironment(w);
		await expect(settings.locator(".project-folders li")).toHaveCount(1);
		await expect(settings.locator(".project-folders li").first()).toContainText("project");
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
		await closeSettings(w);
		await assertNoFolderControls(w);
		// A new conversation starts in the project's own folder: the model is told no other work folder.
		await newConversation(w);
		await send(w, "hello garden");
		await expect(page.getByText("Hello from the garden.", { exact: true })).toBeVisible({ timeout: T });
		assert.doesNotMatch(lastRequest(w), /Work folder:/);
		assert.ok(lastRequest(w).includes(extra), "the model is told about the further folder");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
