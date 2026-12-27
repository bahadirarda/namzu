// In a narrow window the conversation tab keeps its title: the strip may be short, but the tab in front is never an empty chip.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const shots = process.env.NAMZU_NARROW_SHOTS;

test("the tab in front keeps its title at 900 and 760 wide", { timeout: 180_000 }, async () => {
	const world = await createWorld({
		env: { NAMZU_NETWORK: "off" },
		rules: [{ match: /narrow window check/, steps: [{ text: "A short reply." }] }],
	});
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		await send(world, "narrow window check");
		const page = world.page;
		await expect(page.getByText("A short reply.", { exact: true })).toBeVisible({ timeout: 60_000 });
		if (shots) mkdirSync(shots, { recursive: true });
		for (const width of (process.env.NARROW_WIDTHS ?? "1280,900,760").split(",").map(Number)) {
			await world.app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setSize(w, 720), width);
			await expect.poll(() => page.evaluate(() => window.innerWidth)).toBeLessThanOrEqual(width);
			await page.mouse.move(600, 450);
			const tab = page.locator('.conversation-tab[data-active="true"]');
			await expect(tab).toBeVisible();
			// The sidebar and the title settle after the window does; wait for the title to have room.
			await expect
				.poll(() => tab.locator(".fitted-title").evaluate((el) => el.getBoundingClientRect().width))
				.toBeGreaterThanOrEqual(24);
			const box = await tab.evaluate((el) => {
				const r = el.getBoundingClientRect();
				const label = el.querySelector(".fitted-title");
				const l = label?.getBoundingClientRect();
				const list = el.closest(".conversation-tab-list").getBoundingClientRect();
				const strip = el.closest(".conversation-tabs").getBoundingClientRect();
				return { width: r.width, labelWidth: l?.width ?? 0, listWidth: list.width, stripWidth: strip.width, text: label?.textContent ?? "" };
			});
			if (process.env.NARROW_DEBUG)
				console.log(
					await tab.evaluate((el) => {
						let n = el.closest(".conversation-tabs");
						const out = [];
						for (let i = 0; i < 4 && n; i++, n = n.parentElement) {
							out.push(`${n.className.toString().slice(0, 40)} w=${Math.round(n.getBoundingClientRect().width)} disp=${getComputedStyle(n).display}`);
							for (const c of n.children) out.push(`   - ${c.className.toString().slice(0, 40)} w=${Math.round(c.getBoundingClientRect().width)} flex=${getComputedStyle(c).flex}`);
						}
						return out.join("\n");
					}),
				);
			console.log(width, JSON.stringify(box));
			if (shots) await page.screenshot({ path: join(shots, `tab-${width}.png`) });
			if (box.labelWidth < 24 || !box.text.trim()) throw new Error(`the tab lost its title at ${width} wide: ${JSON.stringify(box)}`);
			if (box.width > box.listWidth + 1) throw new Error(`the tab is wider than its strip at ${width} wide: ${JSON.stringify(box)}`);
		}
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

test("a command the rules refused reads as declined, not failed", { timeout: 180_000 }, async () => {
	const world = await createWorld({
		env: { NAMZU_NETWORK: "off" },
		// A project rule refuses this harmless command, so the refusal comes from the rules, not from a failed run.
		seed: (w) => writeFileSync(join(w.project, "namzu.config.json"), JSON.stringify({ sandbox: { enabled: false }, permissions: { bash: { "echo refused-by-rule": "deny" } } })),
		rules: [
			{
				match: /refused command check/,
				steps: [{ tool: "bash", args: { command: "echo refused-by-rule", description: "Check the server" } }, { text: "That command was refused." }],
			},
		],
	});
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		await send(world, "refused command check");
		const page = world.page;
		await expect(page.getByText("That command was refused.", { exact: true })).toBeVisible({ timeout: 60_000 });
		// The reply did one thing, so that step's own row is its line: it reads with no line to open first.
		await expect(page.locator(".activity-trigger")).toHaveCount(0);
		const row = page.locator(".turn-activity-lone .tool", { hasText: "Blocked" });
		await expect(row).toBeVisible();
		if (shots) await page.screenshot({ path: join(shots, "refused-row.png") });
		await expect(row).toHaveClass(/declined/);
		await expect(row).not.toHaveClass(/failed/);
		await expect(row.locator(".tool-status")).toHaveText("Declined");
		// The closed row names what was refused; who refused it, and the rule's words, are inside it.
		await expect(row.locator(".tool-trigger")).toContainText("echo refused-by-rule");
		await row.locator(".tool-trigger").click();
		await expect(row.getByText(/^Blocked by permissions: /)).toBeVisible();
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
