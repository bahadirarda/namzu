// Settings, Usage: what the conversations on this machine cost, read by the real host from a seeded
// record: the Cost and Tokens views, the period buttons, the breakdown tabs, a model with no known price
// shown as such and never as zero, and the footer that says the figures are an estimate.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/settings-usage-report.test.mjs
// Pictures go to $NAMZU_PICTURES_DIR (default e2e-pictures/settings-usage-report/).
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, picture, pictureDir, repoRoot } from "./harness.mjs";

const T = 60000;
const SHOTS = pictureDir(process.env.NAMZU_PICTURES_DIR, resolve(repoRoot, "e2e-pictures/settings-usage-report"));

async function theme(w, mode) {
	await w.page.evaluate((value) => {
		localStorage.setItem("namzu.appearance", value);
		window.dispatchEvent(new StorageEvent("storage", { key: "namzu.appearance", newValue: value }));
	}, mode);
	if (mode === "dark") await expect(w.page.locator("html")).toHaveClass(/dark/);
	else await expect(w.page.locator("html")).not.toHaveClass(/dark/);
	// A picture waits until every transition has ended, so it never shows a theme half way.
	await expect.poll(() => w.page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running" && a.effect?.getTiming().iterations !== Number.POSITIVE_INFINITY).length), { timeout: T }).toBe(0);
}

/** The same screen in both themes, under one name. */
async function shootBoth(w, name) {
	for (const mode of ["dark", "light"]) {
		await theme(w, mode);
		await picture(w.page, { path: join(SHOTS, `${name}-${mode}.png`) });
	}
	await theme(w, "dark");
}

/** One finished turn, written the way the kernel's recorder writes it (what the spend record reads). */
function log({ id, at, provider, model, prompt, completion, cost, unpriced = 0 }) {
	const lines = [];
	const push = (record) => lines.push(JSON.stringify({ v: 1, id: `r-${lines.length + 1}`, sessionId: id, seq: lines.length + 1, ts: at, prev: null, gen: 1, ...record }));
	const usage = { promptTokens: prompt, completionTokens: completion, totalTokens: prompt + completion, cachedTokens: 0, cacheWriteTokens: 0 };
	const costs = { totalCost: cost, cacheDiscount: 0, unpricedTokens: unpriced };
	push({ type: "session_started", projectId: "p", cwd: "/work/seeded", agent: { id: "a", name: "agent" } });
	push({ type: "turn_started", turnId: "t1", userMessageId: "m", config: { model, tokenBudget: 1, timeoutMs: 1 } });
	push({ type: "message", turnId: "t1", messageId: "a1", role: "assistant", content: { role: "assistant", content: "ok", source: { type: "model", providerId: provider, model, chainIndex: 0 } } });
	push({ type: "token_usage_updated", turnId: "t1", usage, cost: costs });
	push({ type: "turn_completed", turnId: "t1", result: "ok", settlement: { status: "completed", iterations: 1, usage, cost: costs, durationMs: 1, resultSource: "model", servingProvider: provider, abandonedTaskIds: [], abandonedJobIds: [] } });
	return `${lines.join("\n")}\n`;
}

function seed(world) {
	// Midday of a local calendar day, `back` days ago: the page buckets by the person's local day, so each
	// seeded conversation sits well inside its own day in any zone the suite runs in.
	const local = new Date();
	const middayAgo = (back) => new Date(local.getFullYear(), local.getMonth(), local.getDate() - back, 12).toISOString();
	const dir = join(world.home, "projects", "seeded");
	mkdirSync(dir, { recursive: true });
	const files = [
		{ id: "11111111-aaaa-4aaa-8aaa-000000000001", at: middayAgo(1), provider: "google", model: "gemini-4-neon", prompt: 900_000, completion: 100_000, cost: 1.5 },
		{ id: "11111111-aaaa-4aaa-8aaa-000000000002", at: middayAgo(2), provider: "zen", model: "made-up-model", prompt: 300_000, completion: 100_000, cost: 0, unpriced: 400_000 },
		{ id: "11111111-aaaa-4aaa-8aaa-000000000003", at: middayAgo(45), provider: "google", model: "gemini-4-neon", prompt: 150_000, completion: 50_000, cost: 0.5 },
	];
	for (const file of files) writeFileSync(join(dir, `${file.id}.jsonl`), log(file));
}

test("Settings, Usage reads the record: totals, toggles, breakdowns and the unknown-price note", { timeout: 280000 }, async () => {
	const w = await createWorld({ seed });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await w.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((win) => win.setSize(1280, 800)));
		await w.page.getByRole("button", { name: "Settings", exact: true }).click();
		await w.page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Usage", exact: true }).click();
		const report = w.page.getByTestId("usage-report");
		await expect(report).toBeVisible({ timeout: T });
		const hero = report.getByTestId("usage-hero");
		// 30 days: 1.5 dollars known, 400,000 tokens with no price, so the total is a floor and says so.
		await expect(hero).toHaveText("At least $1.50", { timeout: T });
		await expect(report.getByTestId("usage-partial")).toContainText("leaves out 400K tokens that have no known price");
		await expect(report.getByTestId("usage-asof")).toHaveText(/^Prices as of \d{4}-\d{2}-\d{2}\. An estimate from list prices, not a bill\.$/);
		// The model with no price reads "Price not known" and is never a zero.
		const table = report.locator(".usage-table");
		await expect(table.getByRole("row", { name: /made-up-model/ })).toContainText("Price not known");
		await expect(table.getByRole("row", { name: /4-neon/ })).toContainText("$1.50");
		await expect(table).not.toContainText("$0.00");
		await expect(report.locator(".usage-bar")).toHaveCount(30);
		await shootBoth(w, "usage-cost-30d");

		// Tokens view.
		await report.getByRole("button", { name: "Tokens", exact: true }).click();
		await expect(hero).toHaveText("1.4M");
		await expect(table.getByRole("row", { name: /made-up-model/ })).toContainText("400K");
		await expect(report.getByTestId("usage-partial")).toHaveCount(0);
		await report.getByRole("button", { name: "Cost", exact: true }).click();

		// 90 days adds the older conversation (weekly bars), 7 days drops the day-old one's neighbours.
		await report.getByRole("button", { name: "90d", exact: true }).click();
		await expect(hero).toHaveText("At least $2.00", { timeout: T });
		await expect(report.locator(".usage-bar")).toHaveCount(13);
		await report.getByRole("button", { name: "7d", exact: true }).click();
		await expect(hero).toHaveText("At least $1.50", { timeout: T });
		await expect(report.locator(".usage-bar")).toHaveCount(7);
		await report.getByRole("button", { name: "90d", exact: true }).click();
		await expect(hero).toHaveText("At least $2.00", { timeout: T });

		// Breakdown tabs.
		await report.getByRole("button", { name: "Conversation", exact: true }).click();
		await expect(report.locator('.usage-table[data-group="conversation"] tbody tr')).toHaveCount(3, { timeout: T });
		await report.getByRole("button", { name: "Project", exact: true }).click();
		await expect(report.locator('.usage-table[data-group="project"] tbody tr')).toHaveCount(1, { timeout: T });
		await expect(report.locator('.usage-table[data-group="project"]')).toContainText("/work/seeded");
		await report.getByRole("button", { name: "Day", exact: true }).click();
		await expect(report.locator('.usage-table[data-group="day"] tbody tr')).toHaveCount(3, { timeout: T });
		await report.getByRole("button", { name: "Model", exact: true }).click();
		await expect(report.locator('.usage-table[data-group="model"] tbody tr')).toHaveCount(2, { timeout: T });

		// The disclosure lists the model with no price.
		await report.getByRole("button", { name: "About these estimates" }).click();
		await expect(report.getByTestId("usage-unpriced")).toContainText("made-up-model");
		await expect(report.getByTestId("usage-unpriced")).toContainText("400K tokens");
		await report.scrollIntoViewIfNeeded();
		await shootBoth(w, "usage-about");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
