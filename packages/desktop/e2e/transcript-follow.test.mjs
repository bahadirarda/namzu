// The transcript follows a reply after a turn that had a tool call, and a reader who scrolled up,
// however little, keeps their place. After a finished turn re-lays-out, Chromium's scroll anchoring
// moves the scroller by itself; that scroll is not the reader's and must not end following. The button
// to the newest words takes the view there at once, and a sent message is drawn with the room of the
// box it left behind.
// Scripted model, no paid call, no owner data.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/transcript-follow.test.mjs
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const T = 60000;
const NEAR = 48;
const long = (tag, n) =>
	Array.from(
		{ length: n },
		(_, i) =>
			`${tag} paragraph ${i + 1}. Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.`,
	).join("\n\n");

// Anchored: a project's own chat carries notes of its own to the model, and these words are in them.
const rules = [
	{ match: /^fill/i, steps: [{ text: long("Fill", 8) }] },
	{
		match: /^first/i,
		steps: [
			{ tool: "bash", args: { command: "echo one" } },
			{ tool: "bash", args: { command: "echo two" } },
			{ text: long("First final", 10) },
		],
	},
	{
		match: /^hold/i,
		// The command waits for a file the test writes, so the step lasts exactly as long as the test
		// lets it, with no clock involved.
		steps: [{ tool: "bash", args: { command: "__GATE__" } }, { text: long("Held final", 6) }],
	},
];

/** Sends the held request and answers its approval, so the step is live. */
async function sendHeld(world) {
	await send(world, "hold go");
	// A command's card has no region name; Allow once ignores a click for its first 400 ms.
	const accept = world.page.getByRole("button", { name: "Allow once", exact: true });
	await expect(accept).toBeVisible({ timeout: T });
	await expect(accept).not.toHaveAttribute("aria-disabled", "true", { timeout: T });
	await accept.click();
	// A single running step is drawn as its own row, which is the live line of the turn.
	await expect(world.page.locator(".turn-activity-lone[data-live]")).toContainText(/Running/, { timeout: T });
}
const release = (world) => writeFileSync(world.gate, "go\n");

async function wheel(page, by) {
	const box = await page.locator(".transcript").boundingBox();
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
	await page.mouse.wheel(0, by);
}
/** The place, read once it has stopped moving for a few frames: the wheel scrolls smoothly. */
const restingTop = (page) =>
	page.evaluate(
		() =>
			new Promise((resolve) => {
				const el = document.querySelector(".transcript");
				let last = el.scrollTop;
				let still = 0;
				const frame = () => {
					still = el.scrollTop === last ? still + 1 : 0;
					last = el.scrollTop;
					if (still >= 10) resolve(last);
					else requestAnimationFrame(frame);
				};
				requestAnimationFrame(frame);
			}),
	);

const gap = (page) =>
	page.evaluate(() => {
		const t = document.querySelector(".transcript");
		return t.scrollHeight - t.clientHeight - t.scrollTop;
	});

async function start() {
	const world = await createWorld({ answerHistory: true, tabs: "hidden", rules });
	world.gate = join(world.root, "gate");
	world.model.rules.find((rule) => rule.match.test("hold")).steps[0].args.command =
		`while [ ! -f ${world.gate} ]; do sleep 0.1; done`;
	await launch(world);
	await openProject(world);
	await world.app.evaluate(({ BrowserWindow }) => {
		for (const w of BrowserWindow.getAllWindows()) {
			w.setContentSize(1280, 833);
			w.center();
		}
	});
	for (let i = 0; i < 3; i++) {
		await send(world, `fill ${i}`);
		await expect(world.page.getByText(`Fill paragraph 8.`).nth(i)).toBeVisible({ timeout: T });
	}
	return world;
}

test("a message sent after a turn with tool calls is followed to the end", async () => {
	const world = await start();
	try {
		const { page } = world;
		await send(world, "first go");
		await expect(page.getByText("First final paragraph 10.")).toBeAttached({ timeout: T });
		await page.evaluate(() => {
			const t = document.querySelector(".transcript");
			t.scrollTop = t.scrollHeight;
		});
		await expect.poll(() => gap(page), { timeout: T }).toBeLessThanOrEqual(NEAR);

		// The held step is live: the finished turn above has re-laid-out by now.
		await sendHeld(world);
		// The follow lands once the sent message and the card have laid out; wait for that, not for a clock.
		await expect.poll(() => gap(page), { timeout: T, message: "pinned while the step is held" }).toBeLessThanOrEqual(NEAR);
		await expect(page.locator(".transcript-latest")).toHaveCount(0);

		release(world);
		await expect(page.getByText("Held final paragraph 6.")).toBeAttached({ timeout: T });
		await expect.poll(() => gap(page), { timeout: T }).toBeLessThanOrEqual(NEAR);
		await expect(page.locator(".transcript-latest")).toHaveCount(0);
	} finally {
		await dispose(world);
	}
});

test("a reader who scrolls up during a reply stays where they are", async () => {
	const world = await start();
	try {
		const { page } = world;
		await sendHeld(world);
		await wheel(page, -900);
		await expect(page.locator(".transcript-latest")).toBeVisible({ timeout: T });
		const top = await restingTop(page);
		release(world);
		await expect(page.getByText("Held final paragraph 6.")).toBeAttached({ timeout: T });
		assert.equal(
			await page.evaluate(() => document.querySelector(".transcript").scrollTop),
			top,
			"the view did not move",
		);
		await expect(page.locator(".transcript-latest")).toBeVisible();
	} finally {
		await dispose(world);
	}
});

test("a small scroll up stays where it was put, and the button jumps to the newest words at once", async () => {
	const world = await start();
	try {
		const { page } = world;
		await sendHeld(world);
		await expect.poll(() => gap(page), { timeout: T }).toBeLessThanOrEqual(NEAR / 2);
		const followed = await restingTop(page);
		await wheel(page, -24);
		const top = await restingTop(page);
		assert.ok(top < followed, "the view moved up");
		// Near the end still, where the view once took itself back.
		assert.ok((await gap(page)) <= NEAR, "still near the end");
		assert.equal(await page.locator(".transcript-latest").count(), 0, "the end is not out of sight");
		release(world);
		await expect(page.getByText("Held final paragraph 6.")).toBeAttached({ timeout: T });
		await expect(page.locator(".transcript-latest")).toBeVisible({ timeout: T });
		assert.equal(
			await page.evaluate(() => document.querySelector(".transcript").scrollTop),
			top,
			"the view did not move",
		);
		// Read in the same task as the press: nothing travels there.
		const after = await page.evaluate(() => {
			document.querySelector(".transcript-latest").click();
			const t = document.querySelector(".transcript");
			return t.scrollHeight - t.clientHeight - t.scrollTop;
		});
		assert.ok(after <= 1, `at the end at once, ${after} from it`);
	} finally {
		await dispose(world);
	}
});

test("a sent message is drawn with the room of the box it left, not of the tall one", async () => {
	const world = await start();
	try {
		const { page } = world;
		const box = page.getByRole("textbox", { name: "Message Namzu", exact: true });
		await box.click();
		await box.fill(Array.from({ length: 6 }, (_, i) => `line ${i + 1}`).join("\n"));
		// The room the conversation keeps, against the box's own height, as the message is first drawn.
		await page.evaluate(() => {
			const dock = document.querySelector("[data-composer-dock]");
			const read = () => ({
				room: parseFloat(getComputedStyle(document.querySelector(".transcript")).getPropertyValue("--composer-height")),
				box: dock.getBoundingClientRect().height,
			});
			const before = read();
			window.__sent = new Promise((resolve) => {
				const seen = new MutationObserver(() => {
					const mine = [...document.querySelectorAll(".transcript .message.user")];
					if (!mine.some((node) => node.textContent.includes("line 6"))) return;
					seen.disconnect();
					resolve({ before, at: read() });
				});
				seen.observe(document.querySelector(".transcript"), { childList: true, subtree: true });
			});
		});
		await box.press("Enter");
		const { before, at } = await page.evaluate(() => window.__sent);
		assert.ok(before.box - at.box > 40, "the box was taller with six lines in it");
		assert.ok(Math.abs(at.room - at.box) < 1, `the room is the box's own: ${at.room} against ${at.box}`);
	} finally {
		await dispose(world);
	}
});
