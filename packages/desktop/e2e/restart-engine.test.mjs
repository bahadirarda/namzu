import assert from "node:assert/strict";
import { existsSync, watch, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, historySeenBy, launch, openProject, send } from "./harness.mjs";
import { ALLOWED } from "./log-allowlist.mjs";

const T = 60_000;
const EARLIER = "Remember the blue notebook.";
const RETRY = "What did I ask you to remember?";

test("a stuck project is restarted by itself after the wait, and reads its earlier history", { timeout: 180_000 }, async () => {
	const world = await createWorld({
		rules: [
			{ match: /what did i ask/i, steps: [{ text: "The blue notebook." }] },
			{ match: /remember the blue notebook/i, steps: [{ text: "I will remember it." }] },
		],
	});
	const hold = join(world.root, "hang-host");
	world.env = { NAMZU_E2E_HANG_HOST_FILE: hold };
	let watcher;
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		await send(world, EARLIER);
		await expect(world.page.getByText("I will remember it.", { exact: true })).toBeVisible({ timeout: T });
		await expect(world.page.getByRole("button", { name: "Copy reply" })).toBeVisible({ timeout: T });

		await world.page.locator(".project-row").first().click({ button: "right" });
		// Restart engine is offered for an engine that failed to start or was lost, not for a working one.
		await expect(world.page.getByRole("menuitem", { name: "Remove project…" })).toBeVisible();
		await expect(world.page.getByRole("menuitem", { name: "Restart engine" })).toHaveCount(0);
		await world.page.keyboard.press("Escape");

		// Advance just the model-selection request's two waits, after the host receives that request: 30 seconds
		// until it is slow, then 90 more until it is given up. The clock is the test's, not the machine's.
		await world.app.evaluate(() => {
			const set = globalThis.setTimeout;
			const clear = globalThis.clearTimeout;
			globalThis.setTimeout = (callback, delay, ...args) => {
				if (delay !== 30_000 || !new Error().stack.includes("Operator.selectProvider"))
					return set(callback, delay, ...args);
				const slow = set(() => {}, 2 ** 31 - 1);
				globalThis.expireRestartTestSlow = () => {
					clear(slow);
					// The slow stage starts the second wait from inside its callback: take that one too.
					globalThis.setTimeout = (next, nextDelay, ...nextArgs) => {
						if (nextDelay !== 90_000) return set(next, nextDelay, ...nextArgs);
						globalThis.setTimeout = set;
						const give = set(() => {}, 2 ** 31 - 1);
						globalThis.expireRestartTestGiveUp = () => {
							clear(give);
							next(...nextArgs);
						};
						return give;
					};
					callback(...args);
					globalThis.setTimeout = set;
				};
				globalThis.setTimeout = set;
				return slow;
			};
		});
		writeFileSync(hold, "");
		const hung = new Promise((resolve) => {
			watcher = watch(world.root, () => {
				if (!existsSync(hold)) resolve();
			});
		});
		await send(world, RETRY);
		await hung;
		watcher.close();
		await world.page.evaluate(() => {
			window.restartTestSlow = new Promise((resolve) => {
				const unsubscribe = window.namzu.onEvent((event) => {
					if (event.kind !== "project-request-timeout" || event.state !== "slow") return;
					unsubscribe();
					resolve();
				});
			});
		});
		await world.app.evaluate(() => {
			globalThis.expireRestartTestSlow();
			delete globalThis.expireRestartTestSlow;
		});
		await world.page.evaluate(() => window.restartTestSlow);

		// Slow is quiet: nothing failed and the engine is not restarted yet. The message on its way says in
		// its own line that it waits, so no notice says it a second time.
		await expect(world.page.locator("output.working")).toContainText(/Sending|Still waiting for a reply/);
		await expect(world.page.locator(".toast-title")).toHaveCount(0);
		await world.page.evaluate(() => {
			window.restartTestReady = new Promise((resolve) => {
				const unsubscribe = window.namzu.onEvent((event) => {
					if (event.kind !== "connection" || event.project.name !== "project" || event.project.status !== "ready")
						return;
					unsubscribe();
					resolve();
				});
			});
		});
		// Given up with nothing heard from the engine: it is stuck, and the app restarts that project's engine by
		// itself, with no red banner and no button to press.
		await world.app.evaluate(() => {
			globalThis.expireRestartTestGiveUp();
			delete globalThis.expireRestartTestGiveUp;
		});
		await world.page.evaluate(() => window.restartTestReady);
		await expect(world.page.locator(".message-text", { hasText: EARLIER })).toBeVisible();
		await send(world, RETRY);
		await expect(world.page.getByText("The blue notebook.", { exact: true })).toBeVisible({ timeout: T });
		assert.equal(historySeenBy(world.model.requests.at(-1), EARLIER).copies, 1);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		watcher?.close();
		await dispose(world, {
			failed,
			allow: [
				...ALLOWED,
				{
					source: "main",
					pattern: /Error occurred in handler for 'namzu:selectProvider': EngineNotAnsweringError: Namzu stopped responding, so it is reconnecting\. Your conversation is safe\./,
					reason: "The deliberately unanswered request is given up and delivered to the window as the stuck-engine error.",
				},
			],
		});
	}
});
