import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { answerDialogs, createWorld, dispose, expect, launch, openProjectHome, send } from "./harness.mjs";

const command = "tail -f /dev/null";
const question = {
	title: "A background task is still running",
	message: "A background task is still running.",
};

test("quitting with only a background task asks first and keeping working preserves it", { timeout: 120000 }, async () => {
	const world = await createWorld({
		answerHistory: true,
		env: { NAMZU_NETWORK: "off", SHELL: "/bin/sh" },
		files: {
			"namzu.config.json": JSON.stringify({
				sandbox: { enabled: false },
				permissions: { bash: { [command]: "allow" } },
			}),
		},
		rules: [{
			match: /start the job/i,
			steps: [{ tool: "bash", args: { command, run_in_background: true } }, { text: "The job runs." }],
		}],
	});
	let failed = true;
	try {
		const { app, page } = await launch(world);
		await openProjectHome(world);
		await page.evaluate(() => {
			window.backgroundTaskRunning = new Promise((resolve) => {
				const unsubscribe = window.namzu.onEvent((event) => {
					if (event.kind !== "background-work-status" || event.status.state !== "known" || event.status.runningCount !== 1) return;
					unsubscribe();
					resolve(event.sessionId);
				});
			});
		});
		await send(world, "start the job");
		await expect(page.getByText("The job runs.", { exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Stop reply" })).toHaveCount(0);
		// The Session button shows once the conversation has its first message. The Details pane the
		// project's own chat opened beside it is still open here.
		await expect(page.getByTestId("session-panel-toggle")).toHaveAttribute("aria-pressed", "true");
		const sessionId = await page.evaluate(() => window.backgroundTaskRunning);
		const running = page.getByTestId("session-jobs").locator('[data-state="running"]', { hasText: command });
		await expect(running).toBeVisible();

		await answerDialogs(world, 0);
		const exited = once(app.process(), "exit");
		// Quitting first looks at everything it would lose, so the question comes a moment after the call.
		// An app that quits without asking ends this wait with no box.
		const asked = app.evaluate(
			({ app, dialog }) =>
				new Promise((resolve) => {
					globalThis.__e2eDialog.boxes.length = 0;
					const stub = dialog.showMessageBox;
					dialog.showMessageBox = async (...args) => {
						const answer = await stub(...args);
						dialog.showMessageBox = stub;
						resolve(globalThis.__e2eDialog.boxes);
						return answer;
					};
					app.quit();
				}),
		);
		const shown = await Promise.race([asked, exited.then(() => [])]);
		assert.deepEqual(shown, [question], "quit must ask before stopping the background task");
		await expect(running).toBeVisible();
		const jobs = await page.evaluate((id) => window.namzu.jobs(id), sessionId);
		assert.ok(jobs.some((job) => job.command === command && job.status === "running"));

		await answerDialogs(world, 1);
		await app.evaluate(({ app }) => {
			setImmediate(() => app.quit());
		});
		const [code] = await exited;
		assert.equal(code, 0);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
