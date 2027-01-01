// A start reads the conversation on screen before it starts anything else: the engines of the other
// projects and the one for the app's own settings, Pals and schedule wait until it is read. Pressing something ends that wait at once, typing does not, and
// after eight seconds nothing waits, whatever the window does. A project that waits looks as it does
// while it connects, and its remembered rows can be pressed.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/front-first.test.mjs
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { addFolderFromSearch, closeNamzu, createWorld, dispose, expect, launch, openProject, openProjectHome, relaunch, send } from "./harness.mjs";

const T = 60000;
const HOLD = resolve(dirname(fileURLToPath(import.meta.url)), "hold-front.cjs");
const NAMES = ["alpha", "beta", "gamma"];
const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });
const main = (w, name) => w.app.evaluate((_electron, name) => globalThis[name](), name);
/** The app-wide engine by the name of the folder it runs in. */
const APP = "userdata";
const ALL = [...NAMES, APP];
/** The folders whose engine was started, sorted: the projects' and the app's own. No folder ever has two. */
const started = async (w) => {
	const engines = await w.app.evaluate(() => globalThis.__engines);
	assert.equal(engines.some((engine) => engine.beside), false, "no folder has two engines");
	return [...new Set(engines.map((engine) => basename(engine.folder)))].sort();
};
const row = (w, title) =>
	w.page.locator("[data-project-group]").getByRole("button", { name: title, exact: true });
const statuses = (w) =>
	w.page.evaluate(async () => Object.fromEntries((await window.namzu.projects()).map((item) => [item.name, item.status])));

/** Three projects with a conversation each; the one of gamma is on screen when the app closes. */
async function threeProjects() {
	const w = await createWorld({
		tabs: "hidden",
		mainPreload: HOLD,
		rules: NAMES.map((name) => ({ match: new RegExp(`${name} chat`), steps: [{ text: `Reply ${name}.` }] })),
	});
	await launch(w);
	for (const name of NAMES) {
		const folder = join(w.root, name);
		mkdirSync(join(folder, ".git"), { recursive: true });
		await addFolderFromSearch(w, folder);
		await expect(w.page.locator("[data-project-welcome]")).toContainText(`Welcome to ${name}.`, { timeout: T });
		await w.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await expect(w.page.locator("[data-composer-home]")).toBeVisible({ timeout: T });
		await send(w, `${name} chat`);
		await expect(w.page.getByText(`Reply ${name}.`, { exact: true })).toBeVisible({ timeout: T });
	}
	for (const name of NAMES) await expect(row(w, `${name} chat`)).toBeVisible({ timeout: T });
	return w;
}
/** Starts again with the conversation on screen unread, as far as the window's ask for it. */
async function startHeld(w) {
	w.env = { ...w.env, NAMZU_E2E_HOLD_FRONT: "1" };
	await relaunch(w);
	await expect.poll(() => main(w, "__frontAsked"), { timeout: T }).toBe(true);
	assert.deepEqual(await started(w), ["gamma"], "only the project on screen has an engine");
}

test("the other projects start behind the conversation on screen", { timeout: 600000 }, async () => {
	const w = await threeProjects();
	let failed = true;
	try {
		await startHeld(w);
		// The window asks for the conversation while its project still connects.
		await expect.poll(() => statuses(w), { timeout: T }).toEqual({ alpha: "connecting", beta: "connecting", gamma: "ready" });
		for (const name of NAMES) await expect(row(w, `${name} chat`)).toBeVisible();
		// Words can be written meanwhile, and writing is no press.
		await expect(box(w)).toBeEditable({ timeout: T });
		await box(w).pressSequentially("half a Thought!");
		await w.page.keyboard.press("Backspace");
		assert.deepEqual(await started(w), ["gamma"]);
		await main(w, "__releaseFront");
		await expect(w.page.getByText("Reply gamma.", { exact: true })).toBeVisible({ timeout: T });
		await expect.poll(() => started(w), { timeout: T }).toEqual(ALL);
		await expect.poll(() => statuses(w), { timeout: T }).toEqual({ alpha: "ready", beta: "ready", gamma: "ready" });
		await expect(box(w)).toHaveValue("half a Thought");

		// A press on a remembered row of a project that waits starts it, and opens the conversation.
		await startHeld(w);
		await row(w, "alpha chat").click();
		await expect.poll(() => started(w), { timeout: T }).toEqual(ALL);
		await main(w, "__releaseFront");
		await expect(w.page.getByText("Reply alpha.", { exact: true })).toBeVisible({ timeout: T });
		await expect.poll(() => statuses(w), { timeout: T }).toEqual({ alpha: "ready", beta: "ready", gamma: "ready" });
		assert.deepEqual(await started(w), ALL);
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("a Pal's conversation on screen is read before the engine that keeps the Pals starts", { timeout: 300000 }, async () => {
	const w = await createWorld({
		mainPreload: HOLD,
		rules: [{ match: /./, steps: [{ text: "an answer" }] }],
	});
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		const { page } = w;
		const dialog = page.getByRole("dialog", { name: "Customize your Pal" });
		await expect(async () => {
			await page.getByRole("button", { name: "Create your first Pal" }).click({ timeout: 2000 });
			await expect(page.getByRole("region", { name: "Meet your Pal" })).toBeVisible({ timeout: 2000 });
		}).toPass({ timeout: T });
		await expect(async () => {
			if (await dialog.isVisible()) return;
			await page.getByRole("button", { name: "Customize your Pal" }).last().click({ timeout: 2000 });
			await expect(dialog).toBeVisible({ timeout: 2000 });
		}).toPass({ timeout: T });
		await dialog.getByRole("textbox", { name: "Pal name" }).fill("Kiro");
		await dialog.getByRole("textbox", { name: "Pal name" }).press("Enter");
		await expect(page.getByRole("tab", { name: "Kiro" })).toBeVisible({ timeout: T });
		await send(w, "hello Kiro");
		await expect(page.getByText("an answer", { exact: true })).toBeVisible({ timeout: T });

		// The time never passes by itself here: a read that needed another engine would stay unread.
		w.env = { ...w.env, NAMZU_E2E_HOLD_FRONT: "1" };
		await relaunch(w);
		await expect.poll(() => main(w, "__frontAsked"), { timeout: T }).toBe(true);
		const alone = await started(w);
		assert.equal(alone.length, 1);
		assert.ok(!alone.includes(APP) && !alone.includes("project"), `only the Pal has an engine: ${alone}`);
		await main(w, "__releaseFront");
		await expect(w.page.getByText("an answer", { exact: true })).toBeVisible({ timeout: T });
		await expect.poll(() => started(w), { timeout: T }).toEqual([...alone, "project", APP].sort());
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("a key that types nothing, the time and a call for the app each end the wait", { timeout: 600000 }, async () => {
	const w = await threeProjects();
	let failed = true;
	try {
		await startHeld(w);
		await w.page.keyboard.press("Escape");
		await expect.poll(() => started(w), { timeout: T }).toEqual(ALL);

		// The window never gets its conversation: the time passes by itself.
		await startHeld(w);
		await main(w, "__passLimit");
		await expect.poll(() => started(w), { timeout: T }).toEqual(ALL);

		// Asked for from outside its windows: the app is started a second time.
		await startHeld(w);
		await w.app.evaluate(({ app }) => app.emit("second-instance", {}, [], ""));
		await expect.poll(() => started(w), { timeout: T }).toEqual(ALL);

		// The project on screen cannot be read: the others do not wait for it.
		await w.app.close();
		renameSync(join(w.root, "gamma"), join(w.root, "elsewhere"));
		await launch(w);
		await expect.poll(() => started(w), { timeout: T }).toEqual(["alpha", "beta", APP]);
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("the settings, Quick Entry, a chosen conversation and a quit do not wait for the conversation on screen", { timeout: 600000 }, async () => {
	const KEYS = "Ctrl+Alt+Shift+Q";
	const w = await createWorld({
		tabs: "hidden",
		mainPreload: HOLD,
		// With the icon in the tray, closing the last window leaves the app running on Windows and Linux.
		seed: (world) =>
			writeFileSync(join(world.userData, "desktop-settings.json"), JSON.stringify({ version: 1, systemTray: false })),
		rules: [{ match: /./, steps: [{ text: "an answer" }] }],
	});
	const ONE = ["project"];
	const BOTH = ["project", APP];
	const startAgain = async () => {
		await relaunch(w);
		await expect.poll(() => main(w, "__frontAsked"), { timeout: T }).toBe(true);
		assert.deepEqual(await started(w), ONE, "with one project, one engine reads the conversation");
	};
	let failed = true;
	try {
		await launch(w);
		await openProjectHome(w);
		await send(w, "alpha chat");
		await expect(w.page.getByText("an answer", { exact: true })).toBeVisible({ timeout: T });
		await w.page.evaluate((keys) => window.namzu.setSettings({ quickEntryShortcut: keys }), KEYS);
		w.env = { ...w.env, NAMZU_E2E_HOLD_FRONT: "1" };

		// What the window asks the app's own engine at a start is answered later, not refused.
		await startAgain();
		const asked = w.page.evaluate(async () => (await window.namzu.configSettings()).settings.length > 0);
		await main(w, "__releaseFront");
		await expect(w.page.getByText("an answer", { exact: true })).toBeVisible({ timeout: T });
		assert.equal(await asked, true);
		assert.deepEqual(await started(w), BOTH);

		// Settings opens on what the engine says, with the conversation still unread.
		await startAgain();
		await w.page.getByRole("button", { name: "Settings", exact: true }).click();
		await expect(w.page.getByRole("navigation", { name: "Settings sections" })).toBeVisible({ timeout: T });
		assert.equal(await w.page.evaluate(async () => (await window.namzu.configSettings()).settings.length > 0), true);
		assert.deepEqual(await started(w), BOTH);

		await startAgain();
		await w.app.evaluate((_electron, keys) => globalThis.__pressShortcut(keys), KEYS);
		await expect.poll(() => started(w), { timeout: T }).toEqual(BOTH);

		// A conversation chosen outside the windows, as a notice's click does.
		if (process.platform === "darwin") {
			await startAgain();
			const choose = () =>
				w.app.evaluate(({ app }) => {
					const item = app.dock.getMenu()?.items.find((row) => row.label === "alpha chat");
					item?.click();
					return !!item;
				});
			await expect.poll(choose, { timeout: T }).toBe(true);
			await expect.poll(() => started(w), { timeout: T }).toEqual(BOTH);
		}

		// A quit is not held up, and starts nothing for its own sake.
		const engines = join(w.root, "engines.txt");
		w.env = { ...w.env, NAMZU_E2E_ENGINES_FILE: engines };
		rmSync(engines, { force: true });
		await startAgain();
		const gone = w.app.waitForEvent("close");
		await closeNamzu(w);
		await gone;
		if (process.platform !== "win32")
			assert.deepEqual(readFileSync(engines, "utf8").trim().split("\n").map((folder) => basename(folder)), ONE);
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
