// Settings, Plugins, Tool servers: "View logs" on every row, "Edit config" in the header and the empty state,
// variable names (never values), against the real Electron app and the real CLI host with a scripted model.
// Pictures go to TOOL_SERVER_SHOTS when it is set.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/tool-server-logs.test.mjs
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, pictureDir, picture, send } from "./harness.mjs";

const T = 60000;
const SHOTS = pictureDir(process.env.TOOL_SERVER_SHOTS, undefined);
const SECRET = "sk-fixture-secret-0001";

const shot = (w, name) => (SHOTS ? picture(w.page, { path: join(SHOTS, `${name}.png`) }) : undefined);

async function size(w, width, height) {
	await w.app.evaluate(
		({ BrowserWindow }, [wide, high]) => {
			for (const win of BrowserWindow.getAllWindows()) win.setSize(wide, high);
		},
		[width, height],
	);
	await expect
		.poll(() => w.page.evaluate(([x, y]) => Math.abs(window.innerWidth - x) + Math.abs(window.innerHeight - y), [width, height]), { timeout: T })
		.toBeLessThanOrEqual(4);
}

/** What the page spills past the dialog: nothing may run wider than the content column. */
const overflow = (w) =>
	w.page.evaluate(() => {
		const content = document.querySelector("#settings-content");
		const box = content.getBoundingClientRect();
		const out = [];
		for (const el of content.querySelectorAll(".mcp-server, .mcp-server *")) {
			const r = el.getBoundingClientRect();
			if (r.width > 0 && (r.right > box.right + 1 || r.left < box.left - 1)) out.push(`${el.className} ${Math.round(r.right - box.right)}`);
		}
		return out;
	});

/** The tool servers open from Settings' search, as a link to them does (docs/cli/desktop-customize.md). */
async function openTools(w) {
	const nav = w.page.getByRole("navigation", { name: "Settings sections" });
	if ((await nav.count()) === 0) await w.page.getByRole("button", { name: "Settings", exact: true }).click();
	await expect(nav).toBeVisible({ timeout: T });
	const search = w.page.getByPlaceholder("Search").first();
	await search.fill("tool servers");
	await w.page.locator("#settings-content").getByText(/^The servers that give Namzu more tools/).first().click();
	await expect(w.page.getByRole("button", { name: "Back to plugin settings" })).toBeVisible({ timeout: T });
}

/** The system's open and reveal calls, recorded instead of launching anything on the machine. */
const stubShell = (w) =>
	w.app.evaluate(({ shell }) => {
		globalThis.__opened = [];
		globalThis.__shown = [];
		shell.openPath = async (path) => {
			globalThis.__opened.push(path);
			return "";
		};
		shell.showItemInFolder = (path) => {
			globalThis.__shown.push(path);
		};
	});

// An address nothing listens on: the server fails at once with a reason, and carries a header value that must never be shown.
const brokenConfig = `network: { enabled: false }
mcpServers:
  broken:
    url: http://127.0.0.1:9/mcp
    connectTimeoutMs: 3000
    headers:
      X-Fixture-Key: ${SECRET}
`;

test("every tool server row opens its log, and the settings file opens from the header", { timeout: 240000 }, async () => {
	if (SHOTS) mkdirSync(SHOTS, { recursive: true });
	const world = await createWorld({
		answerHistory: true,
		seed: (w) => writeFileSync(join(w.home, "config.yaml"), brokenConfig),
		rules: [{ match: /hello/i, steps: [{ text: "Hi." }] }],
	});
	let failed = true;
	try {
		await launch(world);
		await stubShell(world);
		await openProject(world);
		await openTools(world);
		const list = world.page.getByRole("list", { name: "Tool server list" });
		const row = list.getByRole("listitem").filter({ hasText: "broken" });
		await expect(row).toBeVisible({ timeout: T });
		// Names of the variables, never a value.
		await expect(row.getByText("Variables: X-Fixture-Key", { exact: true })).toBeVisible();
		assert.ok(!(await world.page.locator("#settings-content").textContent()).includes(SECRET));

		// Not started yet: there is no log, and the row says so in plain words.
		await row.getByRole("button", { name: "View logs for broken" }).click();
		await expect(row.getByText("No log yet. Start the server once, then try again.")).toBeVisible({ timeout: T });
		assert.deepEqual(await world.app.evaluate(() => globalThis.__opened), []);
		await shot(world, "1-no-log-yet");

		// Close Settings, let the server start (and fail) with the first message, come back.
		await world.page.getByRole("button", { name: "Close settings" }).click();
		await send(world, "hello");
		// The message starts the project's servers; this one cannot be reached, so the reply may not finish. The row is the point here.
		await expect(world.page.getByRole("textbox", { name: "Message Namzu" })).toBeVisible({ timeout: T });
		await openTools(world);
		await expect(row.getByText("Failed", { exact: true })).toBeVisible({ timeout: T });
		await shot(world, "2-failed-with-buttons");
		await row.getByRole("button", { name: "View logs for broken" }).click();
		await expect.poll(() => world.app.evaluate(() => globalThis.__opened.length), { timeout: T }).toBe(1);
		const [opened] = await world.app.evaluate(() => globalThis.__opened);
		assert.equal(opened, join(world.home, "logs", "tool-servers", "broken.log"));
		const text = readFileSync(opened, "utf8");
		assert.match(text, /MCP (connection failed|server failed)/);
		assert.ok(!text.includes(SECRET), "the log never holds a variable value");
		assert.ok(!(await world.page.locator("#settings-content").textContent()).includes(SECRET));

		// Edit config shows the settings file in the file manager.
		await world.page.getByRole("button", { name: "Edit config", exact: true }).click();
		await expect.poll(() => world.app.evaluate(() => globalThis.__shown.length), { timeout: T }).toBe(1);
		assert.deepEqual(await world.app.evaluate(() => globalThis.__shown), [join(world.home, "config.yaml")]);

		// The narrowest supported window: nothing runs past the column.
		await size(world, 900, 700);
		await shot(world, "3-narrow-900");
		assert.deepEqual(await overflow(world), []);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("a name that is not a plain file name has no log, and an empty list offers Edit config", { timeout: 240000 }, async () => {
	if (SHOTS) mkdirSync(SHOTS, { recursive: true });
	const world = await createWorld({
		seed: (w) => writeFileSync(join(w.home, "config.yaml"), "network: { enabled: false }\n"),
		rules: [],
	});
	let failed = true;
	try {
		await launch(world);
		await stubShell(world);
		await openProject(world);
		await openTools(world);
		await expect(world.page.getByText(/No servers added\./)).toBeVisible({ timeout: T });
		await shot(world, "4-empty-state");
		// The window cannot ask for a path: names outside the plain set are refused in main.
		const refusals = await world.page.evaluate(async () => {
			const out = [];
			for (const name of ["../config", "/etc/hosts", "a/b", ".."]) {
				try {
					await window.namzu.revealToolServerLog(name);
					out.push("opened");
				} catch (error) {
					out.push(String(error.message));
				}
			}
			return out;
		});
		for (const message of refusals) assert.match(message, /has no log/);
		assert.deepEqual(await world.app.evaluate(() => globalThis.__opened), []);
		await world.page.getByRole("button", { name: "Edit config", exact: true }).first().click();
		await expect.poll(() => world.app.evaluate(() => globalThis.__shown.length), { timeout: T }).toBe(1);
		assert.ok(existsSync(join(world.home, "config.yaml")));
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
