// The Pal panel header (idle shows a dot in the slot, working the spinner): the spinner beside "Working" keeps a gap from the word, is centred on the
// line, and the words do not move when the spinner comes and goes. No paid model, no owner data.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && xvfb-run -a node --test e2e/ux-pal-working-gap.test.mjs
// Set PAL_GAP_SHOTS to a directory to keep same-size crops (idle and working, 1280 and 760 wide).
// Set PAL_GAP_BEFORE=1 to draw the old layout (no slot, no gap) for the "before" pictures.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject } from "./harness.mjs";

const SHOTS = process.env.PAL_GAP_SHOTS;
const BEFORE = process.env.PAL_GAP_BEFORE === "1";
const PREFIX = process.env.PAL_GAP_PREFIX ?? (BEFORE ? "before" : "after");
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

async function size(world, width, height) {
	await world.app.evaluate(
		({ BrowserWindow }, [w, h]) => {
			for (const window of BrowserWindow.getAllWindows()) window.setSize(w, h);
		},
		[width, height],
	);
	await world.page.waitForTimeout(300);
}

async function createKiro(world, name = "Kiro") {
	const page = world.page;
	await expect(async () => {
		await page.getByRole("button", { name: "Create your first Pal" }).click({ timeout: 2000 });
		await expect(page.getByRole("region", { name: "Meet your Pal" })).toBeVisible({ timeout: 2000 });
	}).toPass({ timeout: 60000 });
	await expect(async () => {
		const dialog = page.getByRole("dialog", { name: "Customize your Pal" });
		if (
			!(await dialog.isVisible()) &&
			!(await page.getByRole("button", { name: "Customize your Pal" }).isVisible())
		)
			await page.getByRole("button", { name: "Create your first Pal" }).click({ timeout: 2000 });
		if (!(await dialog.isVisible()))
			await page.getByRole("button", { name: "Customize your Pal" }).click({ timeout: 2000 });
		await expect(page.getByRole("dialog", { name: "Customize your Pal" })).toBeVisible({
			timeout: 2000,
		});
	}).toPass({ timeout: 60000 });
	const customize = page.getByRole("dialog", { name: "Customize your Pal" });
	await customize.getByRole("textbox", { name: "Pal name" }).fill(name);
	await customize.getByRole("textbox", { name: "Pal name" }).press("Enter");
	await expect(page.getByRole("tab", { name })).toBeVisible({ timeout: 60000 });
}

/** Where the words and the spinner sit, in page pixels. */
const measure = (identity) =>
	identity.evaluate((root) => {
		const rest = root.querySelector(".pal-status-rest");
		const label = rest.querySelector(":scope > span:not(.pal-status-mark)");
		const range = document.createRange();
		range.selectNodeContents(label);
		const text = range.getBoundingClientRect();
		const svg = rest.querySelector("svg");
		const s = svg?.getBoundingClientRect();
		const dot = rest.querySelector(".pal-status-dot");
		const d = dot?.getBoundingClientRect();
		return {
			dot: d
				? { mid: d.top + d.height / 2, center: d.left + d.width / 2, width: d.width, color: getComputedStyle(dot).backgroundColor }
				: null,
			textLeft: text.left,
			textMid: text.top + text.height / 2,
			svg: s ? { right: s.right, mid: s.top + s.height / 2, left: s.left } : null,
		};
	});

const crop = async (world, identity, name) => {
	if (!SHOTS) return;
	const rect = await identity.boundingBox();
	assert.ok(rect);
	await world.page.mouse.move(0, 0);
	await world.page.screenshot({
		path: join(SHOTS, `${PREFIX}-${name}.png`),
		clip: { x: Math.max(0, rect.x - 12), y: Math.max(0, rect.y - 8), width: 300, height: 64 },
	});
};

/** At 760 wide the card is a bar that opens the same body in a popover; measure and shoot that body too. */
const narrow = async (world, name, check) => {
	await size(world, 760, 900);
	const page = world.page;
	const trigger = page.getByRole("button", { name: /^Show Kiro details/ });
	if ((await trigger.count()) > 0) {
		if (SHOTS) {
			const bar = page.locator(".pal-context-compact-bar");
			await page.mouse.move(0, 0);
			const rect = await bar.boundingBox();
			await page.screenshot({
				path: join(SHOTS, `${PREFIX}-${name}-760-bar.png`),
				clip: { x: Math.max(0, rect.x - 12), y: Math.max(0, rect.y - 8), width: 340, height: 64 },
			});
		}
		await trigger.click();
		const inside = page.locator(".pal-context-popup .pal-context-identity");
		await expect(inside).toBeVisible({ timeout: 60000 });
		await crop(world, inside, `${name}-760`);
		await check?.(inside);
		await page.keyboard.press("Escape");
	} else {
		const inside = page.locator(".pal-context-body").first().locator(".pal-context-identity");
		await crop(world, inside, `${name}-760`);
		await check?.(inside);
	}
	await size(world, 1280, 900);
};

test(
	"Kiro's status line: the spinner keeps a gap from Working and the words do not jump",
	{ timeout: 280000 },
	async () => {
		const world = await createWorld({
			rules: [{ match: /hold-the-reply/, steps: [{ text: "Done.", hold: "gap" }] }],
			env: { NAMZU_E2E_PAL_COMPUTER: "fake" },
		});
		let failed = true;
		try {
			await launch(world);
			await size(world, 1280, 900);
			await openProject(world);
			const page = world.page;
			await createKiro(world);
			if (BEFORE)
				await page.addStyleTag({
					content:
						".pal-status-mark{display:contents}.pal-status-rest,.pal-status-hover,.pal-context-status{gap:0!important}.pal-status-mark:empty{display:none}",
				});
			const identity = page.locator(".pal-context-body").first().locator(".pal-context-identity");
			await expect(identity).toBeVisible({ timeout: 60000 });
			await expect(identity.locator(".pal-status-rest")).toHaveText("Ready to chat");
			const idle = await measure(identity);
			assert.equal(idle.svg, null, "no spinner when idle");
			assert.ok(idle.dot, "a dot fills the slot when idle");
			assert.ok(Math.abs(idle.dot.mid - idle.textMid) <= 1.5, "the dot is centred on the text line");
			await crop(world, identity, "idle-1280");
			await narrow(world, "idle");

			const box = page.getByRole("textbox", { name: /Message Kiro|Message Namzu/ });
			await box.fill("hold-the-reply");
			await page.getByRole("button", { name: "Send message" }).click();
			await expect(identity.locator(".pal-status-rest")).toHaveText("Working", { timeout: 60000 });
			const working = await measure(identity);
			assert.ok(working.svg, "the spinner shows while working");
			assert.equal(working.dot, null, "no dot while working");
			if (!BEFORE) {
				assert.ok(
					working.textLeft - working.svg.right >= 4,
					`the spinner and the word do not touch (gap ${working.textLeft - working.svg.right})`,
				);
				assert.ok(Math.abs(working.svg.mid - working.textMid) <= 1.5, "the spinner is centred on the text");
				assert.equal(working.textLeft, idle.textLeft, "the words stay where they were");
			} else {
				assert.ok(working.textLeft - working.svg.right < 1, "old layout: the spinner touches the word");
			}
			await crop(world, identity, "working-1280");
			await narrow(world, "working", async (inside) => {
				const m = await measure(inside);
				assert.equal(m.dot, null, "narrow: no dot while working");
				assert.ok(m.svg, "the spinner shows in the narrow card too");
				if (!BEFORE) assert.ok(m.textLeft - m.svg.right >= 4, "narrow: the spinner and the word do not touch");
			});

			world.model.release("gap");
			await expect(identity.locator(".pal-status-rest")).toHaveText("Ready to chat", { timeout: 60000 });
			const after = await measure(identity);
			assert.equal(after.svg, null);
			assert.ok(after.dot, "the dot is back when idle");
			if (BEFORE) assert.notEqual(after.textLeft, working.textLeft, "old layout: the words jump");
			else assert.equal(after.textLeft, working.textLeft, "the words stay put when the spinner goes");
			assert.deepEqual(world.faults, []);
			failed = false;
		} finally {
			await dispose(world, { failed });
		}
	},
);
