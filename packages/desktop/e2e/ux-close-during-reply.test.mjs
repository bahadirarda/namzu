// Closing the window while a reply runs asks first, and the reply later says why it stopped. Real Electron,
// real CLI host, scripted model. Split out of ux-transcript-composer.test.mjs, whose other flows run in the gate.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && xvfb-run -a node --test e2e/ux-close-during-reply.test.mjs
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { answerDialogs, closeNamzu, createWorld, dialogsSeen, dispose, expect, launch, openProjectHome, relaunch, send } from "./harness.mjs";

const T = 60000;
const SHOTS = process.env.NAMZU_E2E_SHOTS;

async function shot(w, name) {
	if (!SHOTS) return;
	mkdirSync(SHOTS, { recursive: true });
	await w.page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

function flow(name, options, body) {
	test(name, { timeout: 180000 }, async () => {
		const world = await createWorld(options);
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

flow(
	"closing the window during a reply asks first, and the reply later says why it stopped",
	{
		// The tray is on by default, and with it closing the last window leaves the app and its replies running,
		// so nothing asks. This flow is about the person who quits: the tray is off, as in ux-honest-dead-ends.
		seed: (w) =>
			writeFileSync(
				join(w.userData, "desktop-settings.json"),
				JSON.stringify({ version: 1, showConversationTabs: true, systemTray: false }),
			),
		rules: [
			{ match: /hello first/, steps: [{ text: "Hello back." }] },
			{ match: /slow/, steps: [{ hold: "slow", text: "Slow reply done." }] },
		],
	},
	async (w) => {
		await openProjectHome(w);
		await send(w, "hello first");
		await expect(w.page.getByText("Hello back.", { exact: true })).toBeVisible({ timeout: T });
		await send(w, "slow please");
		await expect(w.page.getByRole("button", { name: "Stop reply" })).toBeVisible({ timeout: T });
		await answerDialogs(w, 0);
		await closeNamzu(w);
		await expect
			.poll(async () => (await dialogsSeen(w)).map((box) => box.title), { timeout: T })
			.toContain("A reply is still running");
		assert.equal(await w.page.getByRole("button", { name: "Stop reply" }).count(), 1, "still open");
		await shot(w, "close-asks-1280");
		await answerDialogs(w, 1);
		await closeNamzu(w);
		// The last window closing ends the app; wait for that exit itself before starting it again.
		const child = w.app.process();
		if (child.exitCode === null && child.signalCode === null) await new Promise((done) => child.once("exit", done));
		await relaunch(w);
		const row = w.page.getByRole("button", { name: /hello first/ }).first();
		await expect(row).toBeVisible({ timeout: T });
		await row.click();
		await expect(w.page.getByText("Stopped because Namzu was closed.")).toBeVisible({
			timeout: T,
		});
		await shot(w, "stopped-because-closed-1280");
	},
);

const PART = "The park opens at nine, and on Sundays";
const SEEDED = (w) =>
	writeFileSync(
		join(w.userData, "desktop-settings.json"),
		JSON.stringify({ version: 1, showConversationTabs: true, systemTray: false }),
	);

flow(
	"a reply closed on while it is being written is there once on reopening, with its sources",
	{
		seed: SEEDED,
		providers: [{ id: "anthropic", model: "claude-sonnet-5-5" }],
		messagesModels: ["claude-sonnet-5-5"],
		messagesRules: [
			{
				match: /when does the park open/,
				steps: [
					{
						text: PART,
						citations: [
							{ type: "web_search_result_location", url: "https://example.org/park", title: "Park hours", cited_text: "Nine.", encrypted_index: "e" },
						],
						unfinished: true,
					},
				],
			},
		],
	},
	async (w) => {
		await openProjectHome(w);
		await send(w, "when does the park open");
				// The newest word of a reply being written is held back, so the wait is for its beginning.
		await expect(w.page.locator(".transcript")).toContainText("The park opens at nine", { timeout: T });
		await expect(w.page.getByRole("button", { name: "Stop reply" })).toBeVisible({ timeout: T });
		await answerDialogs(w, 1);
		await closeNamzu(w);
		const child = w.app.process();
		if (child.exitCode === null && child.signalCode === null) await new Promise((done) => child.once("exit", done));
		await relaunch(w);
		const row = w.page.getByRole("button", { name: /when does the park open/ }).first();
		await expect(row).toBeVisible({ timeout: T });
		await row.click();
		await expect(w.page.getByText("Stopped because Namzu was closed.")).toBeVisible({ timeout: T });
		// The window is a new one, so the reply is looked for in it.
		await expect(w.page.locator(".transcript .message.assistant").filter({ hasText: PART })).toHaveCount(1);
		await expect(w.page.locator("[data-reply-sources] .reply-sources-list > li")).toContainText(["Park hours"]);
	},
);
