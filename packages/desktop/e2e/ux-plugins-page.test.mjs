// The Plugins page and Settings, Plugins against the real Electron app, the real CLI host and the scripted
// model: one list of plugins, skills, connectors and added programs, the chips, the menus, the details,
// the compact list in Settings and the way in from the sidebar.
// Pictures go to $NAMZU_UX_OUT (default e2e-pictures/ux-plugins-page/), at 1440x960 and 900x900, in both themes.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/ux-plugins-page.test.mjs
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, picture, pictureDir, repoRoot, send } from "./harness.mjs";

const T = 60000;
const OUT = pictureDir(process.env.NAMZU_UX_OUT, resolve(repoRoot, "e2e-pictures/ux-plugins-page"));
const SIZES = [
	{ name: "1440", width: 1440, height: 960 },
	{ name: "900", width: 900, height: 900 },
];

const resize = (w, width, height) =>
	w.app.evaluate(
		({ BrowserWindow }, size) => {
			for (const win of BrowserWindow.getAllWindows()) win.setSize(size.width, size.height);
		},
		{ width, height },
	);

async function theme(w, mode) {
	await w.page.evaluate((value) => {
		localStorage.setItem("namzu.appearance", value);
		window.dispatchEvent(new StorageEvent("storage", { key: "namzu.appearance", newValue: value }));
	}, mode);
	if (mode === "dark") await expect(w.page.locator("html")).toHaveClass(/dark/);
	else await expect(w.page.locator("html")).not.toHaveClass(/dark/);
}

/** One picture per size and theme of whatever is on screen. */
async function shoot(w, name) {
	mkdirSync(OUT, { recursive: true });
	for (const size of SIZES) {
		await resize(w, size.width, size.height);
		for (const mode of ["dark", "light"]) {
			await theme(w, mode);
			await w.page.evaluate(async () => {
				document.querySelector(".customize-page")?.scrollTo(0, 0);
				await Promise.allSettled(document.getAnimations().map((animation) => animation.finished));
				await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
			});
			await picture(w.page, { path: join(OUT, `${name}-${size.name}-${mode}.png`) });
		}
	}
	await resize(w, 1440, 960);
	await theme(w, "dark");
}

/** Nothing the page draws may spill past the column or leave the window sideways. */
async function noOverflow(w, label) {
	const bad = await w.page.evaluate(() => {
		const page = document.querySelector(".customize-page");
		if (!page) return ["no page"];
		const frame = page.getBoundingClientRect();
		const out = [];
		if (page.scrollWidth > page.clientWidth + 1) out.push(`page scrolls sideways (${page.scrollWidth} > ${page.clientWidth})`);
		for (const el of page.querySelectorAll(".customize-content *")) {
			const box = el.getBoundingClientRect();
			if (box.width === 0 || box.height === 0) continue;
			if (box.right > frame.right + 1 || box.left < frame.left - 1)
				out.push(`${el.className || el.tagName} leaves the page (${Math.round(box.left)}..${Math.round(box.right)})`);
		}
		return out.slice(0, 5);
	});
	assert.deepEqual(bad, [], `${label}: nothing overflows`);
}

/** The page column sits in the middle of the pane: equal gaps left and right, sidebar open and collapsed, wide and narrow. */
async function centred(w, label) {
	const gaps = () =>
		w.page.evaluate(() => {
			const page = document.querySelector(".customize-page");
			const col = document.querySelector(".customize-page .customize-content");
			const frame = page.getBoundingClientRect();
			const box = col.getBoundingClientRect();
			return { left: box.left - frame.left, right: frame.left + page.clientWidth - box.right, width: box.width };
		});
	for (const size of SIZES) {
		await resize(w, size.width, size.height);
		for (let pass = 0; pass < 2; pass++) {
			await w.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
			await w.page.waitForTimeout(400);
			const g = await gaps();
			assert.ok(Math.abs(g.left - g.right) <= 2, `${label}: centred at ${size.name} px (left ${g.left}, right ${g.right}, pass ${pass})`);
			if (size.width >= 1400) assert.ok(g.left > 0, `${label}: gaps at ${size.name} px`);
			mkdirSync(OUT, { recursive: true });
			await picture(w.page, { path: join(OUT, `centred-${size.name}-pass${pass}.png`) });
			await w.page.getByRole("button", { name: "Toggle sidebar" }).click();
		}
		// two toggles bring the sidebar back to where it began
	}
	await resize(w, 1440, 960);
}

function skill(folder, name, description, files = {}) {
	const body = ["---", `name: ${name}`, `description: ${description}`, "---", `# ${name}`, "", `Steps for ${name}.`, ""].join("\n");
	for (const [path, text] of Object.entries({ "SKILL.md": body, ...files })) {
		mkdirSync(dirname(join(folder, name, path)), { recursive: true });
		writeFileSync(join(folder, name, path), text);
	}
}

const STUB = `import { createInterface } from "node:readline";
const send = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
createInterface({ input: process.stdin }).on("line", (l) => {
	let m; try { m = JSON.parse(l); } catch { return; }
	if (m.method === "initialize") return send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "stub", version: "1.0.0" } } });
	if (m.method === "tools/list") return send({ jsonrpc: "2.0", id: m.id, result: { tools: [] } });
	if (m.id !== undefined) send({ jsonrpc: "2.0", id: m.id, result: {} });
});
`;

// The same server, but once broken.flag exists it connects and then cannot list its tools.
const BROKEN = STUB.replace(
	'return send({ jsonrpc: "2.0", id: m.id, result: { tools: [] } });',
	'return existsSync(new URL("./broken.flag", import.meta.url)) ? send({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "The server could not list its tools." } }) : send({ jsonrpc: "2.0", id: m.id, result: { tools: [] } });',
).replace('import { createInterface }', 'import { existsSync } from "node:fs";\nimport { createInterface }');

const WORLD = {
	rules: [
		{ match: /greet me politely/, steps: [{ text: "Hi there." }] },
		{ match: /take your time/, steps: [{ hold: "slow", text: "Done at last." }] },
	],
	files: {
		"namzu.config.json": JSON.stringify({
			sandbox: { enabled: false },
			plugins: { enabled: true },
			skills: { overrides: { "half-sure": "name-only" } },
			mcpServers: {
				"notes-bridge": { command: process.execPath, args: ["./stub-mcp.mjs"] },
				"legacy-sync": { command: process.execPath, args: ["./broken-mcp.mjs"] },
			},
		}),
		"stub-mcp.mjs": STUB,
		"broken-mcp.mjs": BROKEN,
		".mcp.json": JSON.stringify({ mcpServers: { tickets: { command: process.execPath, args: ["./stub-mcp.mjs"] } } }),
	},
	seed: (w) => {
		const mine = join(w.home, "skills");
		skill(mine, "trip-planner", "Plan a trip: places, days, and a packing list for the season.", {
			"README.md": "# Trip planner\n\nSome **notes** about the skill.\n",
			"scripts/pack.sh": "#!/bin/sh\necho packing\n",
		});
		skill(mine, "half-sure", "Offered by name only in this project.");
		skill(mine, "old-helper", "An older helper kept around for now.");
		skill(join(w.project, ".namzu/skills"), "release-notes", "Write release notes from the merged changes since the last tag.");
		const plugins = join(w.project, ".namzu/plugins");
		for (const [name, version, extra] of [
			["acme-tools", "1.2.0", { skills: ["skills/deploy"], mcpServers: [{ name: "acme-api", command: process.execPath, args: [join(w.project, ".namzu/plugins/acme-tools/server.mjs")] }], author: "Acme Labs" }],
			["quiet-pack", "0.4.1", {}],
		]) {
			mkdirSync(join(plugins, name), { recursive: true });
			writeFileSync(
				join(plugins, name, "plugin.json"),
				JSON.stringify({ name, version, description: `${name} for the e2e project.`, ...extra }),
			);
		}
		writeFileSync(join(plugins, "acme-tools/server.mjs"), STUB);
		skill(join(plugins, "acme-tools/skills"), "deploy", "Ship the current branch to the staging site.");
	},
};

function flow(name, body) {
	test(name, { timeout: 480000 }, async () => {
		const world = await createWorld(WORLD);
		let failed = true;
		try {
			await launch(world);
			await body(world);
			assert.deepEqual(world.faults, [], "the renderer raised no uncaught errors");
			failed = false;
		} catch (error) {
			// What the window says is the first thing to read when a flow stops.
			console.error("page text:", await world.page?.locator(".customize-content").innerText({ timeout: 2000 }).catch(() => "(none)"));
			mkdirSync(OUT, { recursive: true });
			await world.page?.screenshot({ path: join(OUT, "failure.png") }).catch(() => undefined);
			const said = await world.page?.locator("[role=alert], [role=dialog]").allInnerTexts().catch(() => []);
			console.error("window alerts:", JSON.stringify(said));
			throw error;
		} finally {
			await dispose(world, { failed });
		}
	});
}

const page = (w) => w.page.locator(".customize-page");
const nav = (w) => w.page.getByRole("navigation", { name: "Main navigation" });


const settings = (w) => w.page.getByRole("dialog", { name: "Settings" });
const rowOf = (w, name) => page(w).locator(".plugins-item", { has: w.page.getByRole("button", { name: `Open ${name}`, exact: true }) });

flow("Plugins: one list of plugins, skills and connectors, its chips and menus, Settings, and the way in", async (w) => {
	await openProject(w);
	await send(w, "Please greet me politely");
	await expect(w.page.getByText("Hi there.", { exact: true })).toBeVisible({ timeout: T });

	// The way in: a Plugins row under Scheduled in the open sidebar.
	await expect(w.page.getByRole("button", { name: "Plugins", exact: true })).toBeVisible({ timeout: T });
	await w.page.getByRole("button", { name: "Plugins", exact: true }).click();
	await expect(page(w).getByRole("heading", { level: 1, name: "Plugins" })).toBeVisible({ timeout: T });
	await expect(page(w).getByRole("tab")).toHaveCount(0);

	// Your plugins: six rows and Show all; opened in full, every kind is there once.
	const yours = page(w).locator('[data-section="yours"]');
	await expect(yours).toBeVisible({ timeout: T });
	await expect(yours.locator(".plugins-item")).toHaveCount(6, { timeout: T });
	await yours.getByRole("button", { name: "Show all" }).click();
	for (const name of ["acme-tools", "quiet-pack", "trip-planner", "half-sure", "old-helper", "release-notes", "notes-bridge", "legacy-sync", "tickets"])
		await expect(yours.getByRole("button", { name: `Open ${name}`, exact: true })).toHaveCount(1, { timeout: T });
	await expect(yours.locator(".plugins-item")).toHaveCount(9);
	await shoot(w, "1b-show-all");
	await page(w).getByRole("button", { name: "Back to plugins" }).click();
	// A plugin's own skill and server are in its Included line, not rows of their own.
	await expect(yours.getByRole("button", { name: "Open acme-api", exact: true })).toHaveCount(0);
	await expect(yours.getByRole("button", { name: /Open acme-tools__deploy/ })).toHaveCount(0);
	const acme = rowOf(w, "acme-tools");
	await expect(acme.locator(".plugins-included-line")).toContainText("deploy");
	await expect(acme).toContainText("Connectors & skills");
	await expect(acme).toContainText("By Acme Labs");
	await expect(acme.locator(".plugins-included-line")).toContainText("Included:");
	await expect(acme.locator(".plugins-included-line")).toContainText("acme-api");
	await acme.getByRole("button", { name: /what acme-tools includes/ }).click();
	await expect(acme.getByRole("list", { name: "Included in acme-tools" })).toBeVisible();
	// No marketplace yet: a section with nothing in it is not drawn. Add marketplace is in the Add menu.
	await expect(page(w).locator('[data-section="marketplaces"]')).toHaveCount(0);
	// A fresh machine has used nothing: the page shows what is built in instead of an empty Most used.
	await expect(page(w).getByRole("heading", { name: "Built in" })).toBeVisible({ timeout: T });
	await expect(page(w).getByRole("heading", { name: "Yours", exact: true })).toBeVisible();
	await noOverflow(w, "plugins page");
	await centred(w, "plugins page");
	await shoot(w, "1-page");

	// Chips: Connectors keeps connectors and the plugin that ships one; Skills keeps skills and plugins that ship them.
	const chips = page(w).getByRole("group", { name: "Show" });
	// Plugins keeps packages only: not a skill of your own and not a lone connector.
	await chips.getByRole("button", { name: "Plugins" }).click();
	await expect(yours.getByRole("button", { name: "Open acme-tools", exact: true })).toBeVisible();
	await expect(yours.getByRole("button", { name: "Open notes-bridge", exact: true })).toHaveCount(0);
	await expect(yours.getByRole("button", { name: "Open release-notes", exact: true })).toHaveCount(0);
	await expect(page(w).getByRole("heading", { name: "Your plugins" })).toBeVisible();
	await expect(page(w).getByText("No plugins are installed for this project.")).toHaveCount(0);
	await shoot(w, "2-plugins-chip");
	await chips.getByRole("button", { name: "Connectors" }).click();
	await expect(page(w).getByRole("heading", { name: "Your connectors" })).toBeVisible();
	await expect(yours.getByRole("button", { name: "Open notes-bridge", exact: true })).toBeVisible();
	await expect(yours.getByRole("button", { name: "Open acme-tools", exact: true })).toBeVisible();
	await expect(yours.getByRole("button", { name: "Open trip-planner", exact: true })).toHaveCount(0);
	await expect(yours.getByRole("button", { name: "Open quiet-pack", exact: true })).toHaveCount(0);
	await shoot(w, "2-connectors-chip");
	await chips.getByRole("button", { name: "Skills" }).click();
	await expect(page(w).getByRole("heading", { name: "Your skills" })).toBeVisible();
	await shoot(w, "2-skills-chip");
	await expect(yours.getByRole("button", { name: "Open trip-planner", exact: true })).toBeVisible();
	await expect(yours.getByRole("button", { name: "Open acme-tools", exact: true })).toBeVisible();
	await expect(yours.getByRole("button", { name: "Open notes-bridge", exact: true })).toHaveCount(0);
	await chips.getByRole("button", { name: "All" }).click();

	// Search finds by name and description, and says so when nothing matches.
	await page(w).getByRole("searchbox", { name: "Search plugins" }).fill("packing list");
	await expect(yours.locator(".plugins-item")).toHaveCount(1);
	await page(w).getByRole("searchbox", { name: "Search plugins" }).fill("zzzzzz");
	await expect(page(w).getByText("No plugins match your filters.")).toBeVisible();
	await shoot(w, "3-no-match");
	await page(w).getByRole("searchbox", { name: "Search plugins" }).fill("");

	// A skill's menu: turn off writes skills.disabled and the badge follows.
	await page(w).getByRole("button", { name: "Actions for old-helper" }).click();
	await w.page.getByRole("menuitem", { name: "Turn off" }).click();
	await expect(rowOf(w, "old-helper").getByText("Off", { exact: true })).toBeVisible({ timeout: T });
	await page(w).getByRole("button", { name: "Actions for old-helper" }).click();
	await w.page.getByRole("menuitem", { name: "Turn on" }).click();
	await expect(rowOf(w, "old-helper").getByText("Off", { exact: true })).toHaveCount(0, { timeout: T });

	// The filter menu keeps one badge.
	await page(w).getByRole("button", { name: "Filter", exact: true }).click();
	await w.page.getByRole("menuitem", { name: "Off", exact: true }).click();
	await expect(yours.getByRole("button", { name: "Open quiet-pack", exact: true })).toBeVisible({ timeout: T });
	await expect(yours.getByRole("button", { name: "Open trip-planner", exact: true })).toHaveCount(0);
	await page(w).getByRole("button", { name: /^Filter/ }).click();
	await w.page.getByRole("menuitem", { name: "Off", exact: true }).click();

	// A plugin a project carries switches live in the conversation, from its menu.
	await page(w).getByRole("button", { name: "Actions for quiet-pack" }).click();
	await w.page.getByRole("menuitem", { name: "Turn on" }).click();
	await expect(rowOf(w, "quiet-pack").getByText("Off", { exact: true })).toHaveCount(0, { timeout: T });
	await page(w).getByRole("button", { name: "Actions for quiet-pack" }).click();
	await w.page.getByRole("menuitem", { name: "Turn off" }).click();
	await expect(rowOf(w, "quiet-pack").getByText("Off", { exact: true })).toBeVisible({ timeout: T });

	// Details: the skill's page, and back.
	await page(w).getByRole("button", { name: "Open trip-planner", exact: true }).click();
	await expect(page(w).getByRole("heading", { name: "trip-planner" })).toBeVisible({ timeout: T });
	await w.page.keyboard.press("Escape");
	await expect(page(w).getByRole("heading", { level: 1, name: "Plugins" })).toBeVisible({ timeout: T });
	await page(w).getByRole("button", { name: "Open acme-tools", exact: true }).click();
	await expect(page(w).getByRole("heading", { name: "acme-tools" })).toBeVisible({ timeout: T });
	await shoot(w, "4-plugin-detail");
	await w.page.keyboard.press("Escape");

	// The Add menu has every way in.
	await page(w).getByRole("button", { name: "Add", exact: true }).click();
	for (const name of ["Add marketplace", "Upload plugin", "Create plugin with Namzu", "Upload skill", "Create a skill", "Create skill with Namzu", "Add connector"])
		await expect(w.page.getByRole("menuitem", { name, exact: true })).toBeVisible({ timeout: T });
	await shoot(w, "5-add-menu");
	await w.page.keyboard.press("Escape");

	// Settings' own Plugins entry is this page: from Settings on another section it closes Settings and lands here.
	await w.page.keyboard.press("ControlOrMeta+,");
	await expect(settings(w)).toBeVisible({ timeout: T });
	const sections = settings(w).getByRole("navigation", { name: "Settings sections" });
	await sections.getByRole("button", { name: "Plugins", exact: true }).click();
	await expect(settings(w)).toHaveCount(0, { timeout: T });
	await expect(page(w).getByRole("heading", { level: 1, name: "Plugins" })).toBeVisible({ timeout: T });

	// Plugin settings, from the page's More menu: only the settings; the list is not here.
	await page(w).locator(".plugins-page-more").click();
	await w.page.getByRole("menuitem", { name: "Plugin settings", exact: true }).click();
	await expect(settings(w).getByRole("heading", { level: 1, name: "Plugins" })).toBeVisible({ timeout: T });
	await expect(settings(w).getByRole("searchbox", { name: "Search plugins" })).toHaveCount(0);
	await expect(settings(w).getByRole("heading", { name: "Active", exact: true })).toHaveCount(0);
	await expect(settings(w).getByRole("button", { name: "Open quiet-pack", exact: true })).toHaveCount(0);
	await expect(settings(w).getByRole("switch", { name: /Find plugins automatically/ })).toBeVisible();
	await shoot(w, "6-settings");
	// The same entry leads back to the full page.
	await sections.getByRole("button", { name: "Plugins", exact: true }).click();
	await expect(page(w).getByRole("heading", { level: 1, name: "Plugins" })).toBeVisible({ timeout: T });
});

flow("Plugins: the line about unfinished work goes when the reply ends, without leaving the page", async (w) => {
	await openProject(w);
	await send(w, "Please take your time");
	await expect.poll(() => w.model.requests.length, { timeout: T }).toBeGreaterThan(0);
	await w.page.getByRole("button", { name: "Plugins", exact: true }).click();
	const busy = page(w).getByText("Finish the active work before changing plugins.", { exact: true });
	await expect(busy).toBeVisible({ timeout: T });
	w.model.release("slow");
	await expect(busy).toHaveCount(0, { timeout: T });
	await expect(page(w).getByRole("heading", { level: 1, name: "Plugins" })).toBeVisible();
});
