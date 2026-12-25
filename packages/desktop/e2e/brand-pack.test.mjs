// A brand pack against the real Electron app and the real CLI host: the pack is added with the real
// `namzu extension add`, and the sidebar wordmark, the window title, Settings > About, the Plugins list and
// the agent's own words (what the model is told it is) say "DT Harness". Removing the pack brings Namzu back
// at the next start. A name too long for a narrow sidebar is cut and keeps its full name in a tooltip.
// Pictures go to BRAND_SHOTS when set. Run: pnpm --filter @namzu/desktop build &&
//   xvfb-run -a node --test e2e/brand-pack.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, pictureDir, relaunch, repoRoot } from "./harness.mjs";

const T = 60000;
const SHOTS = pictureDir(process.env.BRAND_SHOTS, join(repoRoot, "e2e-pictures", "brand-pack"));
const ID = "ai.namzu.brand.dtharness";

const fixtures = mkdtempSync(join(tmpdir(), "namzu-brand-fixture-"));
const built = JSON.parse(
	execFileSync(process.execPath, ["--import", "tsx", join(repoRoot, "packages/desktop/e2e/build-brand-fixture.ts"), fixtures], {
		cwd: repoRoot,
		encoding: "utf8",
	}),
);
const BRAND_ENV = { NAMZU_EXTENSION_DEV: "1", NAMZU_EXTENSION_TEST_PUBLIC_KEY: built.key, NAMZU_NETWORK: "off", NAMZU_BRAND_POLICY_DIR: join(fixtures, "no-policy") };

/** The real CLI in the world's own homes, so what the app shows was written by the engine. */
const cli = (w, args) =>
	execFileSync(process.execPath, [join(repoRoot, "packages/cli/dist/bin.js"), ...args], {
		cwd: w.project,
		encoding: "utf8",
		env: { PATH: process.env.PATH, HOME: w.osHome, USERPROFILE: w.osHome, NAMZU_HOME: w.home, ...BRAND_ENV },
	});

const WORLD = {
	rules: [{ match: /who are you/i, steps: [{ text: "I am DT Harness, the assistant of DT Harness Ltd. How can I help?" }] }],
	env: BRAND_ENV,
};

const shot = async (w, name) => {
	if (!process.env.BRAND_SHOTS && process.env.NAMZU_E2E_PICTURES !== "1") return;
	mkdirSync(SHOTS, { recursive: true });
	await w.page.screenshot({ path: join(SHOTS, `${name}.png`) });
};
const resize = (w, width, height) =>
	w.app.evaluate(({ BrowserWindow }, s) => { for (const win of BrowserWindow.getAllWindows()) win.setSize(s.width, s.height); }, { width, height });

/** Nothing leaves the frame sideways, and nothing is cut by the viewport. */
async function layoutAudit(w, selector) {
	const bad = await w.page.evaluate((sel) => {
		const root = document.querySelector(sel);
		if (!root) return [`no ${sel}`];
		const frame = root.getBoundingClientRect();
		const out = [];
		if (root.scrollWidth > root.clientWidth + 1) out.push(`scrolls sideways (${root.scrollWidth} > ${root.clientWidth})`);
		for (const el of root.querySelectorAll("*")) {
			const b = el.getBoundingClientRect();
			if (b.width === 0 || b.height === 0) continue;
			if (b.right > frame.right + 1 || b.left < frame.left - 1) out.push(`${el.className || el.tagName} leaves the frame`);
		}
		return out.slice(0, 5);
	}, selector);
	assert.deepEqual(bad, [], `${selector} stays inside its frame`);
}

async function openSettings(w, section) {
	const sections = w.page.getByRole("navigation", { name: "Settings sections" });
	await expect(async () => {
		if ((await sections.count()) === 0) await w.page.getByRole("button", { name: "Settings", exact: true }).click();
		await expect(sections).toBeVisible({ timeout: 5000 });
	}).toPass({ timeout: T });
	await expect(async () => {
		await sections.getByRole("button", { name: section, exact: true }).click();
		await expect(w.page.getByRole("heading", { level: 1, name: section, exact: true })).toBeVisible({ timeout: 5000 });
	}).toPass({ timeout: T });
}

const windowTitle = (w) => w.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((x) => x.getTitle()));
const sidebarWord = (w) => w.page.locator("[data-sidebar-wordmark]").first();

async function openProjectAs(w, composerName, prefix = "") {
	const welcome = w.page.getByRole("button", { name: "Add new project", exact: true });
	await expect(welcome.first()).toBeVisible({ timeout: T });
	await shot(w, `${prefix}start-screen`);
	await welcome.last().click();
	await w.page.getByRole("menuitem", { name: "Use an existing folder" }).click();
	const consent = w.page.getByRole("dialog", { name: "Trust this folder?" });
	await expect(consent).toBeVisible({ timeout: T });
	await shot(w, `${prefix}dialog-trust-folder`);
	await consent.getByRole("button", { name: "Trust this folder" }).click();
	// The screen moves onto the project's own chat once it has connected; words typed before stay behind.
	await expect(w.page.locator("[data-project-welcome]")).toBeVisible({ timeout: T });
	await expect(w.page.getByRole("textbox", { name: composerName })).toBeEnabled({ timeout: T });
}

test("a brand pack: the app, About, the Plugins list and the agent say DT Harness, and removing it brings Namzu back", { timeout: 600000 }, async () => {
	const world = await createWorld(WORLD);
	let failed = true;
	try {
		// The pack is added by the real command, then the app starts and reads it.
		const added = cli(world, ["extension", "add", join(fixtures, "dt-harness.nzx")]);
		assert.match(added, /brand pack/i);
		assert.match(cli(world, ["extension", "list"]), /ai\.namzu\.brand\.dtharness\s+DT Harness\s+1\.0\.0\s+Brand pack/);
		await launch(world);
		const w = world;

		// Sidebar wordmark and window title.
		await expect(w.page.getByRole("button", { name: "Add new project", exact: true }).first()).toBeVisible({ timeout: T });
		await expect(w.page.locator("html")).toHaveAttribute("data-brand", ID, { timeout: T });
		assert.equal(await w.page.title(), "DT Harness");
		assert.ok((await windowTitle(w)).every((t) => t === "DT Harness (test: userdata)"), `window titles: ${await windowTitle(w)}`);

		await openProjectAs(w, "Message DT Harness");
		await expect(w.page.locator("[data-sidebar-wordmark]").first()).toBeVisible({ timeout: T });
		await shot(w, "sidebar-and-composer");
		const word = (await sidebarWord(w).evaluate((el) => el.outerHTML));
		assert.match(word, /DT Harness/);
		// The pack carries an accent; it is ignored: the colours are Namzu's own.
		const primary = await w.page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--primary").trim());
		assert.notEqual(primary, "#1a6dff");
		// The name is drawn in the wordmark's own typography.
		const typeOf = (el) => { const c = getComputedStyle(el); return [c.fontFamily, c.fontSize, c.fontWeight, c.color, c.letterSpacing].join("|"); };
		const brandedType = await sidebarWord(w).evaluate(typeOf);

		// The agent: the model is told it is DT Harness, and the reply the person reads says so.
		const composer = w.page.getByRole("textbox", { name: "Message DT Harness" });
		await composer.fill("Who are you?");
		await w.page.getByRole("button", { name: "Send message" }).click();
		await expect(w.page.getByRole("paragraph").filter({ hasText: /I am DT Harness, the assistant of DT Harness Ltd/ })).toBeVisible({ timeout: T });
		const told = JSON.stringify(w.model.requests);
		assert.ok(told.includes("You are DT Harness, the assistant in DT Harness Desktop."), "the model is told it is DT Harness");
		assert.ok(told.includes("Your name is DT Harness."), "and that its name is DT Harness");
		assert.ok(!told.includes("Your name is namzu"), "and not that it is namzu");
		await shot(w, "reply-agent-introduces-itself");

		// Settings > About: whose it is, who vouches for it, and that it is built on Namzu.
		await openSettings(w, "About");
		const about = w.page.locator("#setting-about");
		await expect(about.getByTestId("brand-about")).toContainText("Branded by DT Harness Ltd · verified by Namzu", { timeout: T });
		await expect(about.getByTestId("brand-about")).toContainText("Built on Namzu");
		await expect(about.getByTestId("brand-about")).toContainText("DT Harness is the assistant of DT Harness Ltd.");
		await expect(about).toContainText("DT Harness Desktop");
		// The components keep their real names, for a support person.
		await expect(about).toContainText("Namzu engine");
		await layoutAudit(w, "#setting-about");
		await shot(w, "settings-about");

		// The Plugins list names it a brand pack.
		await w.page.keyboard.press("Escape");
		await w.page.getByRole("button", { name: "Plugins", exact: true }).click();
		const page = w.page.locator(".customize-page");
		await expect(page.getByRole("heading", { level: 1, name: "Plugins" })).toBeVisible({ timeout: T });
		await page.getByRole("group", { name: "Show" }).getByRole("button", { name: "Extensions" }).click();
		await expect(page.getByRole("button", { name: "Open DT Harness", exact: true })).toBeVisible({ timeout: T });
		await expect(page).toContainText("Brand pack");
		await expect(page).toContainText("Branded by DT Harness Ltd · verified by Namzu");
		await shot(w, "plugins-brand-pack");
		assert.deepEqual(w.faults, []);

		// Removed with the real command: the app is Namzu again at the next start.
		cli(world, ["extension", "remove", ID]);
		assert.doesNotMatch(cli(world, ["extension", "list"]), /dtharness/);
		await relaunch(world);
		// The project the person opened is remembered: the window opens on it, wearing Namzu again.
		await expect(sidebarWord(w)).toHaveText("Namzu", { timeout: T });
		assert.equal(await w.page.title(), "Namzu");
		assert.ok((await windowTitle(w)).every((t) => t === "Namzu (test: userdata)"), `window titles: ${await windowTitle(w)}`);
		await expect(w.page.locator("html")).not.toHaveAttribute("data-brand", /./);
		const back = await w.page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--primary").trim());
		assert.equal(back, primary, "the colours are the same with and without the pack");
		assert.equal(await sidebarWord(w).evaluate(typeOf), brandedType, "the name has the same typography as Namzu's");
		await expect(w.page.getByRole("textbox", { name: "Message Namzu" })).toBeEnabled({ timeout: T });
		await shot(w, "removed-sidebar-and-composer");
		// A conversation already under way keeps the name its first prompt was written with; a new one is Namzu's.
		await w.page.getByRole("button", { name: "New conversation" }).first().click();
		const composer2 = w.page.getByRole("textbox", { name: "Message Namzu" });
		await composer2.fill("Who are you?");
		await w.page.getByRole("button", { name: "Send message" }).click();
		await expect(w.page.getByRole("paragraph").filter({ hasText: /I am DT Harness, the assistant of DT Harness Ltd/ }).last()).toBeVisible({ timeout: T });
		const last = JSON.stringify(w.model.requests.at(-1));
		assert.ok(last.includes("You are Namzu, the assistant in Namzu Desktop."), `with the pack removed the model is told it is Namzu: ${last.slice(0, 400)}`);
		await openSettings(w, "About");
		await expect(w.page.locator("#setting-about").getByTestId("brand-about")).toHaveCount(0);
		await expect(w.page.locator("#setting-about")).toContainText("Namzu Desktop");
		await shot(w, "removed-settings-about");
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("a long brand name is cut in a narrow sidebar and keeps its full name in a tooltip; the layout holds", { timeout: 300000 }, async () => {
	const world = await createWorld(WORLD);
	let failed = true;
	try {
		cli(world, ["extension", "add", join(fixtures, "long-name.nzx")]);
		await launch(world);
		const w = world;
		await expect(w.page.getByRole("button", { name: "Add new project", exact: true }).first()).toBeVisible({ timeout: T });
		await openProjectAs(w, "Message Denizci Teknoloji Harness Platformu", "long-name-");
		const word = sidebarWord(w);
		await expect(word).toHaveAttribute("title", "Denizci Teknoloji Harness Platformu", { timeout: T });
		assert.match(await word.innerText(), /…$/);
		for (const [width, height] of [[1280, 820], [820, 700]]) {
			await resize(w, width, height);
			await w.page.waitForTimeout(300);
			const fits = await word.evaluate((el) => {
				const b = el.getBoundingClientRect();
				const sidebar = el.closest(".sidebar")?.getBoundingClientRect();
				return { right: b.right, limit: sidebar?.right ?? window.innerWidth, scroll: el.scrollWidth <= el.clientWidth + 1 };
			});
			assert.ok(fits.right <= fits.limit + 1, `the name stays inside the sidebar at ${width}px`);
			await shot(w, `long-name-${width}`);
		}
		await openSettings(w, "About");
		await layoutAudit(w, "#setting-about");
		await shot(w, "long-name-about");
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
