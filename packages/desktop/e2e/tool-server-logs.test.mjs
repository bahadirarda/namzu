// The Plugins page, a connector's page: "View logs" and "Edit config", with
// variable names (never values), against the real Electron app and the real CLI host with a scripted model.
// Pictures go to TOOL_SERVER_SHOTS when it is set.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/tool-server-logs.test.mjs
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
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

/** What the page spills past its column: nothing may run wider than the Plugins page. */
const overflow = (w) =>
	w.page.evaluate(() => {
		const content = document.querySelector(".customize-page");
		const box = content.getBoundingClientRect();
		const out = [];
		for (const el of content.querySelectorAll(".mcp-connector, .mcp-connector *")) {
			const r = el.getBoundingClientRect();
			if (r.width > 0 && (r.right > box.right + 1 || r.left < box.left - 1)) out.push(`${el.className} ${Math.round(r.right - box.right)}`);
		}
		return out;
	});

/** The connectors, where they are handled now: the Plugins page, showing connectors. */
async function openTools(w) {
	await w.page.locator("aside.sidebar").getByRole("button", { name: "Plugins", exact: true }).click();
	const chips = w.page.locator(".customize-page").getByRole("group", { name: "Show" });
	await chips.getByRole("button", { name: "Connectors" }).click();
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
// The second one is turned off (the switch file below), so nothing ever starts it.
const brokenConfig = `network: { enabled: false }
mcpServers:
  broken:
    url: http://127.0.0.1:9/mcp
    connectTimeoutMs: 3000
    headers:
      X-Fixture-Key: ${SECRET}
  asleep:
    url: http://127.0.0.1:9/mcp
`;
const switchedOff = JSON.stringify({ version: 1, off: { "your-config": ["asleep"] } });

test("a connector's page opens its log and the settings file", { timeout: 240000 }, async () => {
	if (SHOTS) mkdirSync(SHOTS, { recursive: true });
	const world = await createWorld({
		answerHistory: true,
		seed: (w) => {
			writeFileSync(join(w.home, "config.yaml"), brokenConfig);
			writeFileSync(join(w.home, "mcp-switches.json"), switchedOff);
		},
		rules: [{ match: /hello/i, steps: [{ text: "Hi." }] }],
	});
	let failed = true;
	try {
		await launch(world);
		await stubShell(world);
		await openProject(world);
		await openTools(world);
		const pluginsPage = world.page.locator(".customize-page");
		const openBroken = () => pluginsPage.getByRole("button", { name: "Open broken", exact: true }).click();

		// Never started, as it is off: there is no log, and its page says so in plain words.
		await pluginsPage.getByRole("button", { name: "Open asleep", exact: true }).click();
		const asleep = pluginsPage.getByRole("region", { name: "asleep", exact: true });
		await asleep.getByRole("button", { name: "View logs for asleep" }).click();
		await expect(asleep.getByText("No log yet. Start the server once, then try again.")).toBeVisible({ timeout: T });
		assert.deepEqual(await world.app.evaluate(() => globalThis.__opened), []);
		await shot(world, "1-no-log-yet");
		await pluginsPage.getByRole("button", { name: "Plugins", exact: true }).click();

		await openBroken();
		const row = pluginsPage.getByRole("region", { name: "broken", exact: true });
		await expect(row).toBeVisible({ timeout: T });
		// Names of the variables, never a value.
		await expect(row.locator("dt", { hasText: "Variables" }).locator("+ dd")).toHaveText("X-Fixture-Key");
		assert.ok(!(await pluginsPage.textContent()).includes(SECRET));

		// The page of one that is on asks it for its tools, which starts it: the page says that it failed.
		await expect(pluginsPage.getByText("MCP connection or tool discovery failed; inspect the server logs", { exact: true })).toBeVisible({ timeout: T });

		// Let the project's own servers start (and fail) with the first message, then come back to its page.
		await world.page.locator("aside.sidebar").getByRole("button", { name: "New conversation", exact: true }).first().click();
		await send(world, "hello");
		// The message starts the project's servers, and the reply comes once this one has been given up
		// on. The page reads the list when it is opened, so it is opened after that.
		await expect(world.page.getByText("Hi.", { exact: true })).toBeVisible({ timeout: T });
		await openTools(world);
		await openBroken();
		// The state stands in the Status row, with the reason under it.
		await expect(row.locator("dt", { hasText: "Status" }).locator("+ dd")).toHaveText(/^Failed\s*MCP connection or tool discovery failed/, { timeout: T });
		await shot(world, "2-failed-with-buttons");
		await row.getByRole("button", { name: "View logs for broken" }).click();
		await expect.poll(() => world.app.evaluate(() => globalThis.__opened.length), { timeout: T }).toBe(1);
		const [opened] = await world.app.evaluate(() => globalThis.__opened);
		assert.equal(opened, join(world.home, "logs", "tool-servers", "broken.log"));
		const text = readFileSync(opened, "utf8");
		assert.match(text, /MCP (connection failed|server failed)/);
		assert.ok(!text.includes(SECRET), "the log never holds a variable value");
		assert.ok(!(await pluginsPage.textContent()).includes(SECRET));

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

test("a name that is not a plain file name has no log, and an empty list says so", { timeout: 240000 }, async () => {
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
		await expect(world.page.locator(".customize-page").getByText("No connectors yet. A connector gives Namzu more tools.", { exact: true })).toBeVisible({ timeout: T });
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
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
