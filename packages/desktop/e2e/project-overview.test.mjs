// The project Overview and its threads, in the real Electron app, the real CLI host and the scripted model.
// With "Project overview and threads" on, a project has a pinned Overview row; opening it makes the
// project's one Overview conversation, which starts two threads through the scripted model. Both are
// teammates of the Overview and carry the project's id. With the setting off the row is not there.
// Pictures (opt in): OVERVIEW_SHOTS=<folder>.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/project-overview.test.mjs
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, picture, pictureDir, relaunch, repoRoot, send } from "./harness.mjs";

const T = 90_000;
const SHOTS = pictureDir(process.env.OVERVIEW_SHOTS, resolve(repoRoot, "research/project-overview"));

const settled = (w) =>
	w.page.evaluate(async () => {
		const ending = document
			.getAnimations()
			.filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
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
const records = (w) => JSON.parse(readFileSync(join(w.userData, "project-records.json"), "utf8"));

async function createFolderless(w, name) {
	await w.page.getByRole("button", { name: "New project", exact: true }).first().click();
	await expect(w.page.locator(".new-project-page")).toBeVisible({ timeout: T });
	await w.page.getByLabel("Project name").fill(name);
	await w.page.getByRole("button", { name: "Create project" }).click();
	await expect(w.page.locator("[data-project-group]").first()).toContainText(name, { timeout: T });
}

/** The teams the engine keeps while the Overview is open, as written to disk. */
function teams(w) {
	const root = join(w.home, "teams");
	if (!existsSync(root)) return [];
	return readdirSync(root)
		.map((name) => join(root, name, "config.json"))
		.filter((file) => existsSync(file))
		.map((file) => JSON.parse(readFileSync(file, "utf8")));
}

const rules = [
	{
		match: /two threads for the garden/i,
		steps: [
			{ tool: "start_thread", args: { title: "Weed the beds", prompt: "Weeding thread brief: pull the weeds from the front beds." } },
			{ tool: "start_thread", args: { title: "Water the herbs", prompt: "Watering thread brief: water the herbs on the sill." } },
			{ tool: "list_threads", args: {} },
			{ text: "Started two threads: weeding and watering." },
		],
	},
	{ match: /Weeding thread brief/, steps: [{ text: "The beds are weeded." }] },
	{ match: /Watering thread brief/, steps: [{ text: "The herbs are watered." }] },
];

const seedOn = (w) => {
	mkdirSync(w.home, { recursive: true });
	writeFileSync(join(w.home, "config.yaml"), "coordinator:\n  enabled: true\n");
};

test("with the setting on, the Overview starts two threads that are teammates carrying the project id", { timeout: 400_000 }, async () => {
	const w = await createWorld({ answerHistory: true, tabs: "hidden", rules, seed: seedOn, env: { NAMZU_NETWORK: "off" } });
	let failed = true;
	try {
		await launch(w);
		await createFolderless(w, "Garden");
		const project = records(w).projects[0];
		// Open the project; its pinned Overview row is the first row in its list.
		await w.page.getByRole("button", { name: /^Open Garden/ }).first().click();
		const group = w.page.locator("[data-project-group]").first();
		const overviewRow = group.getByRole("button", { name: "Overview", exact: true });
		await expect(overviewRow).toBeVisible({ timeout: T });
		await shot(w, "overview-row");
		await overviewRow.click();
		await expect(w.page.getByRole("textbox", { name: "Message Namzu" })).toBeEnabled({ timeout: T });
		await settled(w);
		// The box may be redrawn once as the new conversation takes over: type again until the send button is there.
		await expect
			.poll(
				async () => {
					await w.page.getByRole("textbox", { name: "Message Namzu" }).fill("Please run two threads for the garden.");
					return await w.page.getByRole("button", { name: "Send message" }).count();
				},
				{ timeout: T },
			)
			.toBeGreaterThan(0);
		await w.page.getByRole("button", { name: "Send message" }).click();
		// Starting a thread asks like any action; one "Allow for this conversation" covers both threads.
		await w.page.getByRole("button", { name: "Allow for this conversation" }).click({ timeout: T });
		await expect(w.page.getByText("Started two threads: weeding and watering.", { exact: true }).first()).toBeVisible({ timeout: T });
		// Both threads are teammates of the Overview, and the team carries the project's id.
		await expect
			.poll(() => teams(w).flatMap((team) => team.members.map((member) => member.name)).sort(), { timeout: T })
			.toEqual(["water-the-herbs", "weed-the-beds"]);
		const [team] = teams(w);
		assert.equal(team.project, project.id);
		// The Overview is one conversation of the project and has its own row, not a second one in the list.
		assert.equal(await group.getByRole("button", { name: "Overview", exact: true }).count(), 1);
		await shot(w, "overview-two-threads");
		for (const width of [1280, 900]) {
			await resize(w, width, 820);
			for (const scheme of ["dark", "light"]) {
				await setAppearance(w, scheme);
				await settled(w);
				const fit = await w.page.evaluate(() => ({
					scroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
				}));
				assert.ok(fit.scroll <= 0, `nothing scrolls sideways at ${width}px`);
				await shot(w, `overview-${width}-${scheme}`);
			}
		}
		await resize(w, 1280, 820);
		await setAppearance(w, "dark");
		// After a restart the same Overview is found: a project never has two.
		await relaunch(w);
		await w.page.getByRole("button", { name: /^Open Garden/ }).first().click();
		await expect(w.page.locator("[data-project-group]").first().getByRole("button", { name: "Overview", exact: true })).toBeVisible({ timeout: T });
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("with the setting off there is no Overview row and the list is the ordinary one", { timeout: 300_000 }, async () => {
	const w = await createWorld({ answerHistory: true, tabs: "hidden", rules, env: { NAMZU_NETWORK: "off" } });
	let failed = true;
	try {
		await launch(w);
		await createFolderless(w, "Garden");
		await w.page.getByRole("button", { name: /^Open Garden/ }).first().click();
		await expect(w.page.getByRole("heading", { name: "What should we work on in Garden?" })).toBeVisible({ timeout: T });
		await settled(w);
		assert.equal(await w.page.locator("[data-project-group]").first().getByRole("button", { name: "Overview", exact: true }).count(), 0);
		assert.equal(await w.page.locator(".sidebar-overview-list").count(), 0);
		await shot(w, "setting-off");
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
