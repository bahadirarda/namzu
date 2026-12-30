// The conversation a start brings back is opened once. A window busy with its first drawing learns from
// the list of projects that the engine is up and opens the conversation; the event that says the same
// arrives after that and does not open it again. A name changed later does not either, while an engine
// that was started again, asked for or after it ended by itself, is another connection, and the
// conversation is read again from it.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/restore-opens-once.test.mjs
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createWorld, dispose, expect, launch, openProjectHome, relaunch, send } from "./harness.mjs";

const T = 60000;
const HOLD = resolve(dirname(fileURLToPath(import.meta.url)), "hold-connection-event.cjs");
const main = (w, name) => w.app.evaluate((_electron, name) => (typeof globalThis[name] === "function" ? globalThis[name]() : globalThis[name]), name);
const read = (w) =>
	expect(w.page.locator('.transcript[data-history-state="authoritative"]')).toContainText("alpha answer", { timeout: T });
/** Counts, in the page, the "ready" events it has heard, so a flow can wait for one to be taken in. */
const listen = (w) =>
	w.page.evaluate(() => {
		window.heardReady = 0;
		window.namzu.onEvent((event) => {
			if (event.kind === "connection" && event.project.status === "ready") window.heardReady++;
		});
	});
const heard = async (w, count) => {
	await expect.poll(() => w.page.evaluate(() => window.heardReady), { timeout: T }).toBeGreaterThanOrEqual(count);
	// What the page makes of it is drawn, and its effects have run.
	await w.page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done)))));
	await read(w);
};

test("the restored conversation is opened once, and again only from a new connection", { timeout: 300000 }, async () => {
	const world = await createWorld({
		tabs: "hidden",
		mainPreload: HOLD,
		rules: [{ match: /alpha question/, steps: [{ text: "alpha answer" }] }],
	});
	let failed = true;
	try {
		await launch(world);
		await openProjectHome(world);
		await send(world, "alpha question");
		await expect(world.page.getByText("alpha answer", { exact: true })).toBeVisible({ timeout: T });

		world.env = { ...world.env, NAMZU_E2E_HOLD_CONNECTION: "1" };
		await relaunch(world);
		await read(world);
		await listen(world);
		assert.deepEqual(await main(world, "__opened"), { openConversation: 1, readyConversation: 1 });
		assert.ok((await main(world, "__releaseConnections")) > 0);
		await heard(world, 1);
		assert.deepEqual(await main(world, "__opened"), { openConversation: 1, readyConversation: 1 });

		// The project's shown name is changed: the event is the same connection's.
		const id = await world.page.evaluate(async () => {
			const project = (await window.namzu.projects()).find((item) => !item.isChat);
			await window.namzu.renameProject(project.id, "Renamed");
			return project.id;
		});
		await heard(world, 2);
		await expect(world.page.getByRole("button", { name: "Open Renamed", exact: true })).toBeVisible({ timeout: T });
		assert.deepEqual(await main(world, "__opened"), { openConversation: 1, readyConversation: 1 });

		// Its engine starts again: this one is a new connection.
		await world.page.evaluate((id) => window.namzu.restartProject(id), id);
		await expect.poll(async () => (await main(world, "__opened")).openConversation, { timeout: T }).toBe(2);
		await expect.poll(async () => (await main(world, "__opened")).readyConversation, { timeout: T }).toBe(2);
		await heard(world, 3);

		// And it ends by itself: the app connects again, and reads again.
		const folder = await world.page.evaluate(async (id) => (await window.namzu.projects()).find((item) => item.id === id).path, id);
		// With nothing asked of it under way: a question cut off by its end is an error the app logs.
		await expect
			.poll(() => world.app.evaluate((_electron, folder) => globalThis.__unanswered === 0 && globalThis.__endEngine(folder), folder), { timeout: T })
			.toBe(true);
		await expect.poll(async () => (await main(world, "__opened")).openConversation, { timeout: T }).toBe(3);
		await expect.poll(async () => (await main(world, "__opened")).readyConversation, { timeout: T }).toBe(3);
		await heard(world, 4);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
