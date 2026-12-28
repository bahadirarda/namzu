// Dead ends: what Namzu shows must lead somewhere. Real Electron, real CLI host, scripted model.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test packages/desktop/e2e/ux-honest-dead-ends.test.mjs
// Screenshots are taken only when NAMZU_E2E_SHOTS names a folder or NAMZU_E2E_PICTURES=1 is set (then in a temp folder); they are looked at, not asserted.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DiskSessionLog, asSessionId, createUserMessage, generateMessageId, generateTurnId } from "@namzu/sdk";
import { answerDialogs, closeNamzu, createWorld, dialogsSeen, dispose, expect, launch, openProject, openProjectHome, peekSidebar, picture, pictureDir, relaunch, send } from "./harness.mjs";

const T = 60000;
const SHOTS = pictureDir(process.env.NAMZU_E2E_SHOTS, join(tmpdir(), "namzu-dead-ends"));
const shot = (w, name) => picture(w.page, { path: join(SHOTS, `${name}.png`) });

function flow(name, options, body) {
	test(name, { timeout: 180000 }, async () => {
		// With the tray on (the default) closing the last window leaves Namzu running, so the flows that close Namzu
		// to cut a reply off would wait for an exit that never comes. They turn the tray off, as a person who quits does.
		const world = await createWorld({
			seed: (w) =>
				writeFileSync(
					join(w.userData, "desktop-settings.json"),
					JSON.stringify({ version: 1, showConversationTabs: true, systemTray: false }),
				),
			...options,
		});
		let failed = true;
		try {
			await launch(world);
			await body(world);
			assert.deepEqual(world.faults, [], "the renderer raised no uncaught errors");
			failed = false;
		} finally {
			await dispose(world, { failed });
		}
	});
}

const TICKETS = `import { createInterface } from "node:readline";
const send = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
createInterface({ input: process.stdin }).on("line", (l) => {
	let m; try { m = JSON.parse(l); } catch { return; }
	if (m.method === "initialize") return send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "tickets", version: "1.0.0" } } });
	if (m.method === "tools/list") return send({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "ticket_lookup", description: "Look up a ticket", inputSchema: { type: "object", properties: { id: { type: "string" } } } }] } });
	if (m.id !== undefined) send({ jsonrpc: "2.0", id: m.id, result: {} });
});
`;

flow("the navigation controls offer only places that exist, open and collapsed", {}, async (w) => {
	await openProject(w);
	// Open, the rail is not drawn: its controls are the foot of the sidebar, and Home is the New conversation row.
	const nav = w.page.getByRole("navigation", { name: "Main navigation" });
	await expect(nav.getByRole("button", { name: "Settings" })).toBeVisible({ timeout: T });
	assert.equal(await w.page.locator(".navigation-rail").count(), 0, "no rail while the sidebar is open");
	// Added programs are listed in Plugins; there is no Extensions button (navigation-rail.tsx).
	assert.equal(await nav.getByRole("button", { name: "Extensions" }).count(), 0, "Extensions is a list inside Plugins, not a button");
	const names = () => nav.getByRole("button").evaluateAll((buttons) => buttons.map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim()));
	await expect(nav.getByRole("button", { name: "Computer Use", exact: true })).toBeVisible({ timeout: T });
	assert.deepEqual(
		(await names()).sort(),
		["Computer Use", "Settings"],
		"Settings and Computer Use only: Home is the New conversation row, Plugins is a row under Scheduled",
	);
	await expect(w.page.locator("aside.sidebar").getByRole("button", { name: "Plugins", exact: true })).toBeVisible();
	await expect(w.page.locator("aside.sidebar").getByRole("button", { name: "New conversation" }).first()).toBeVisible();
	await shot(w, "foot");
	// Closed, the sidebar takes no room and no strip of icons is left behind, so nothing of it is offered until it
	// is brought back over the page from its button.
	await w.page.getByRole("button", { name: "Toggle sidebar" }).click();
	await expect(nav).toHaveCount(0);
	assert.equal(await w.page.locator(".navigation-rail").count(), 0, "no rail while the sidebar is closed");
	const sidebar = await peekSidebar(w);
	await expect(nav.getByRole("button", { name: "Settings" })).toBeVisible({ timeout: T });
	// Everything offered there is a place that exists: New conversation, search, Projects (the Projects page),
	// Scheduled, Plugins, Computer Use and Settings.
	for (const place of ["New conversation", "Search", "Projects page", "Scheduled", "Plugins"])
		await expect(sidebar.getByRole("button", { name: place, exact: true }).first()).toBeVisible();
	assert.deepEqual((await names()).sort(), ["Computer Use", "Settings"], "the foot is the same over the page");
	for (const gone of ["Spaces", "Extensions"])
		assert.equal(await sidebar.getByRole("button", { name: gone }).count(), 0, `${gone} is not offered`);
	await shot(w, "peek");
});

flow(
	"a reply cut off by closing Namzu can be carried on, in words that say it is a new message",
	{
		rules: [
			{ match: /hello first/, steps: [{ text: "Hello back." }] },
			{ match: /look around/, steps: [{ tool: "read", args: { path: "package.json" } }, { hold: "slow", text: "Slow reply done." }] },
			{ match: /continue from where you stopped/, steps: [{ text: "Carrying on from the stop." }] },
		],
		files: { "package.json": '{"name":"shop"}\n' },
	},
	async (w) => {
		await openProjectHome(w);
		await send(w, "hello first");
		await expect(w.page.getByText("Hello back.", { exact: true })).toBeVisible({ timeout: T });
		await send(w, "look around the project");
		await expect(w.page.getByRole("button", { name: "Stop reply" })).toBeVisible({ timeout: T });
		// Close only once the reply is parked at the model: the first message, the tool call and the
		// request that carries its result have all been asked. A close in the first instant of a
		// turn, before the host has written anything to stop it with, is not the case under test.
		await expect.poll(() => w.model.requests.length, { timeout: T }).toBeGreaterThanOrEqual(3);
		await answerDialogs(w, 1);
		await closeNamzu(w);
		// The next start reads what the old one left, so wait for the old one to be gone.
		const old = w.app.process();
		if (old.exitCode === null && old.signalCode === null) await once(old, "exit");
		await relaunch(w);
		await w.page.getByRole("button", { name: /hello first/ }).first().click();
		await expect(w.page.getByText("Stopped because Namzu was closed.")).toBeVisible({ timeout: T });
		const carryOn = w.page.getByRole("button", { name: "Ask Namzu to continue" });
		await expect(carryOn).toBeVisible();
		await expect(w.page.getByText("This sends a new message. The stopped reply cannot be resumed.")).toBeVisible();
		await shot(w, "stopped-with-continue");
		await carryOn.click();
		await expect(w.page.getByText("Carrying on from the stop.", { exact: true })).toBeVisible({ timeout: T });
		assert.equal(await w.page.getByText("Stopped because Namzu was closed.").count(), 0, "the old stop is settled");
		assert.equal(await carryOn.count(), 0, "nothing left to press");
		await shot(w, "continued");
	},
);

flow(
	"closing Namzu while the first request of a reply is still parked at the model leaves a reply that can be carried on",
	{
		rules: [
			{ match: /hello first/, steps: [{ text: "Hello back." }] },
			{ match: /ask the model once/, steps: [{ hold: "first", text: "Never delivered." }] },
			{ match: /continue from where you stopped/, steps: [{ text: "Carrying on from the stop." }] },
		],
	},
	async (w) => {
		await openProjectHome(w);
		await send(w, "hello first");
		await expect(w.page.getByText("Hello back.", { exact: true })).toBeVisible({ timeout: T });
		await send(w, "ask the model once");
		await expect(w.page.getByRole("button", { name: "Stop reply" })).toBeVisible({ timeout: T });
		// The scripted model has the request and holds it: the turn is begun and nothing else has happened.
		await expect.poll(() => w.model.requests.filter((r) => JSON.stringify(r).includes("ask the model once")).length, { timeout: T }).toBeGreaterThanOrEqual(1);
		await answerDialogs(w, 1);
		await closeNamzu(w);
		const old = w.app.process();
		if (old.exitCode === null && old.signalCode === null) await once(old, "exit");
		await relaunch(w);
		await w.page.getByRole("button", { name: /hello first/ }).first().click();
		await expect(w.page.getByText("Stopped because Namzu was closed.")).toBeVisible({ timeout: T });
		const carryOn = w.page.getByRole("button", { name: "Ask Namzu to continue" });
		await expect(carryOn).toBeVisible();
		await carryOn.click();
		await expect(w.page.getByText("Carrying on from the stop.", { exact: true })).toBeVisible({ timeout: T });
		assert.equal(await w.page.getByText(/still finishing the last reply/).count(), 0, "no refusal to carry on");
		assert.equal(await w.page.getByText("Stopped because Namzu was closed.").count(), 0, "the old stop is settled");
	},
);

/** The pids below `pid`, read from the process table, so each can be stopped by its own number. */
function descendantsOf(pid) {
	const rows = execFileSync("ps", ["-eo", "pid=,ppid="], { encoding: "utf8" })
		.split("\n")
		.map((line) => line.trim().split(/\s+/).map(Number))
		.filter(([a, b]) => Number.isInteger(a) && Number.isInteger(b));
	const found = new Set([pid]);
	for (let grew = true; grew; ) {
		grew = false;
		for (const [child, parent] of rows) if (!found.has(child) && found.has(parent)) found.add(child), (grew = true);
	}
	found.delete(pid);
	return [...found];
}

flow(
	"stopping Namzu hard while the first request of a reply is parked at the model leaves a conversation that takes the next message",
	{
		rules: [
			{ match: /hello first/, steps: [{ text: "Hello back." }] },
			{ match: /ask the model once/, steps: [{ hold: "first", text: "Never delivered." }] },
			{ match: /carry on please/, steps: [{ text: "Carrying on." }] },
		],
	},
	async (w) => {
		await openProjectHome(w);
		await send(w, "hello first");
		await expect(w.page.getByText("Hello back.", { exact: true })).toBeVisible({ timeout: T });
		await send(w, "ask the model once");
		await expect.poll(() => w.model.requests.filter((r) => JSON.stringify(r).includes("ask the model once")).length, { timeout: T }).toBeGreaterThanOrEqual(1);
		// The host is killed, not asked to stop: it gives nothing back, and its writer lease stays
		// unexpired in the journal. A lease whose process is gone reads as free at once. Every process of the
		// app is ended by its own pid.
		const app = w.app.process();
		const [log] = journals(w);
		assert.equal((await log.activeTurn())?.state, "running", "the lease is still held when the app is stopped");
		// All are frozen first, so that none sees another die and settles the reply before its own turn comes.
		const pids = [app.pid, ...descendantsOf(app.pid)];
		for (const signal of ["SIGSTOP", "SIGKILL"])
			for (const pid of pids) {
				try {
					process.kill(pid, signal);
				} catch {}
			}
		if (app.exitCode === null && app.signalCode === null) await once(app, "exit");
		// A kill has only been asked for when it returns: the host can still be ending, or not yet reaped,
		// when the app's own exit is seen, and a process that is still there holds its reply.
		const there = (pid) => {
			try {
				process.kill(pid, 0);
				return true;
			} catch (error) {
				return error.code !== "ESRCH";
			}
		};
		await expect.poll(() => pids.filter(there), { timeout: T, message: "every stopped process is gone" }).toEqual([]);
		assert.equal((await log.activeTurn())?.state, "interrupted", "nothing settled the turn, and no process holds it any more");
		await relaunch(w);
		await w.page.getByRole("button", { name: /hello first/ }).first().click();
		await send(w, "carry on please");
		await expect(w.page.getByText("Carrying on.", { exact: true })).toBeVisible({ timeout: T });
		assert.equal(await w.page.getByText(/still finishing the last reply/).count(), 0, "no refusal");
		// The reply's text is on screen before the turn is written down as ended.
		await expect.poll(async () => (await log.activeTurn())?.state, { timeout: T, message: "nothing is left unsettled" }).toBe(undefined);
	},
);

/** Every conversation journal of the world's project, as the SDK's own log handle. */
function journals(w) {
	const projects = join(w.home, "projects");
	const found = [];
	for (const slug of readdirSync(projects))
		for (const name of readdirSync(join(projects, slug)))
			if (name.endsWith(".jsonl")) {
				const sessionId = name.slice(0, -".jsonl".length);
				found.push(
					new DiskSessionLog({
						sessionId: asSessionId(sessionId),
						file: join(projects, slug, name),
						sessionDir: join(projects, slug, sessionId),
					}),
				);
			}
	return found;
}

flow(
	"a conversation whose host went away in the first instant of a reply takes the next message at once",
	{
		rules: [
			{ match: /hello first/, steps: [{ text: "Hello back." }] },
			{ match: /carry on please/, steps: [{ text: "Carrying on." }] },
		],
	},
	async (w) => {
		await openProjectHome(w);
		await send(w, "hello first");
		await expect(w.page.getByText("Hello back.", { exact: true })).toBeVisible({ timeout: T });
		await answerDialogs(w, 1);
		await closeNamzu(w);
		const old = w.app.process();
		if (old.exitCode === null && old.signalCode === null) await once(old, "exit");
		// What a host leaves when it goes away right after writing a reply's start and the message:
		// those two records, no pause, no settling, and the writer lease given back.
		const [log] = journals(w);
		assert.ok(log, "the first conversation left a journal");
		const turnId = generateTurnId();
		const userMessageId = generateMessageId();
		const lease = await log.claim({ holder: "host-that-is-gone", ttlMs: 60_000 });
		assert.ok(lease, "the dead host's lease is free");
		try {
			await log.beginTurn(lease, {
				turnId,
				userMessageId,
				config: { model: "gpt-e2e-1", tokenBudget: 0, timeoutMs: 0, maxIterations: 0 },
			});
			await log.append(lease, {
				type: "message",
				turnId,
				messageId: userMessageId,
				role: "user",
				kind: "prompt",
				content: createUserMessage("look around the project"),
			});
		} finally {
			await log.release(lease);
		}
		assert.equal((await log.activeTurn())?.state, "interrupted", "the turn is left with no host");
		await relaunch(w);
		await w.page.getByRole("button", { name: /hello first/ }).first().click();
		await send(w, "carry on please");
		await expect(w.page.getByText("Carrying on.", { exact: true })).toBeVisible({ timeout: T });
		assert.equal(await w.page.getByText(/still finishing the last reply/).count(), 0, "no refusal");
		// The reply's text is on screen before the turn is written down as ended.
		await expect.poll(async () => (await log.activeTurn())?.state, { timeout: T, message: "nothing is left unsettled" }).toBe(undefined);
	},
);

flow(
	"a connector's page shows the project's tool server, shows the ones waiting for approval, and approves them",
	{
		seed: (w) => {
			writeFileSync(join(w.project, "tickets-mcp.mjs"), TICKETS);
			writeFileSync(
				join(w.project, ".mcp.json"),
				JSON.stringify({ mcpServers: { tickets: { command: process.execPath, args: [join(w.project, "tickets-mcp.mjs")] } } }),
			);
		},
		rules: [{ match: /say hi/, steps: [{ text: "Hi there." }] }],
	},
	async (w) => {
		await openProject(w);
		const open = async () => {
			// The Plugins page lists the connectors; a connector's row opens that connector's page.
			await w.page.locator("aside.sidebar").getByRole("button", { name: "Plugins", exact: true }).click();
			await w.page.getByRole("button", { name: "Open tickets", exact: true }).click();
		};
		await open();
		const detail = w.page.getByRole("region", { name: "tickets details", exact: true });
		const status = detail.getByRole("region", { name: "tickets", exact: true });
		await expect(status).toBeVisible({ timeout: T });
		await expect(status.getByText("Waiting for your approval", { exact: true })).toBeVisible();
		// Where it is defined is said under the connector's name.
		await expect(detail.locator(".customize-detail-copy p")).toContainText(".mcp.json in this project");
		assert.equal(await detail.getByText("Not set").count(), 0, "no false 'Not set'");
		await shot(w, "servers-waiting");
		await detail.getByRole("button", { name: "Approve this connector", exact: true }).click();
		await expect(status.getByText("Not connected right now", { exact: true })).toBeVisible({ timeout: T });
		assert.equal(await detail.getByRole("button", { name: "Approve this connector" }).count(), 0);
		await shot(w, "servers-approved");
		await w.page.locator("aside.sidebar").getByRole("button", { name: "New conversation", exact: true }).first().click();
		await send(w, "say hi");
		await expect(w.page.getByText("Hi there.", { exact: true })).toBeVisible({ timeout: T });
		await open();
		await expect(status.getByText("Connected", { exact: true })).toBeVisible({ timeout: T });
		await shot(w, "servers-connected");
	},
);

flow(
	"searching conversations finds what a reply said, with an excerpt, not only titles",
	{
		rules: [
			{ match: /fix the total/, steps: [{ text: "I fixed total() in src/cart.js: it ignored qty, so three items at 2 gave 2." }] },
			{ match: /header wraps/, steps: [{ text: "The header now wraps on narrow screens." }] },
		],
	},
	async (w) => {
		await openProjectHome(w);
		await send(w, "Please fix the total");
		await expect(w.page.getByText("I fixed total() in src/cart.js: it ignored qty, so three items at 2 gave 2.", { exact: true })).toBeVisible({ timeout: T });
		await w.page.keyboard.press("ControlOrMeta+n");
		await send(w, "Check the header wraps");
		await expect(w.page.getByText("The header now wraps on narrow screens.", { exact: true })).toBeVisible({ timeout: T });
		await w.page.getByRole("button", { name: "Search", exact: true }).click();
		await w.page.keyboard.type("qty");
		const hit = w.page.locator("[data-command-id^='conversation:']");
		await expect(hit).toHaveCount(1, { timeout: T });
		await expect(hit.getByText("it ignored qty", { exact: false })).toBeVisible();
		await expect(hit.getByText("Please fix the total")).toBeVisible();
		await shot(w, "search-by-text");
		await w.page.keyboard.press("ArrowDown");
		await w.page.keyboard.press("Enter");
		await expect(w.page.getByText("it ignored qty").first()).toBeVisible({ timeout: T });
	},
);
