// What only the app can show of a reply's end: the newest reply's buttons are in view without the pointer,
// one copy is said by one region, and a stop before anything came offers "Edit message" beside "Stopped."
// while the message's own pencil stands down; it opens the editor where the message stands. Real Electron app, real CLI host, scripted provider.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && xvfb-run -a node --test e2e/ux-reply-end.test.mjs
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const T = 60000;

function flow(name, body) {
	test(name, { timeout: 280000 }, async () => {
		const world = await createWorld({
			rules: [
				{ match: /birinci-soru/, steps: [{ text: "Birinci cevap." }] },
				{ match: /ikinci-soru/, steps: [{ text: "Ikinci cevap." }] },
				// Held before the model has said anything, so a stop comes before the reply began.
				{ match: /durdurulan-soru/, steps: [{ text: "Gec cevap.", hold: "s" }] },
			],
		});
		let failed = true;
		try {
			await launch(world);
			await openProject(world);
			await body(world);
			failed = false;
		} finally {
			await dispose(world, { failed });
		}
	});
}

const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });
const replyRow = (w, text) =>
	w.page.locator(".normal-transcript [data-reply-column]", { hasText: text }).locator(".message-footer");
const opacity = (locator) => locator.evaluate((element) => getComputedStyle(element).opacity);

flow("the newest reply's buttons stay in view, earlier ones wait for the pointer, and a copy is said once", async (w) => {
	await send(w, "birinci-soru");
	await expect(w.page.getByText("Birinci cevap.", { exact: true })).toBeVisible({ timeout: T });
	await send(w, "ikinci-soru");
	await expect(w.page.getByText("Ikinci cevap.", { exact: true })).toBeVisible({ timeout: T });
	// The pointer is away from the conversation and the keyboard is in the box.
	await box(w).click();
	await w.page.mouse.move(2, 2);
	await expect.poll(() => opacity(replyRow(w, "Ikinci cevap.")), { timeout: T }).toBe("1");
	await expect.poll(() => opacity(replyRow(w, "Birinci cevap.")), { timeout: T }).toBe("0");
	// Its time still waits for the pointer.
	await expect.poll(() => opacity(replyRow(w, "Ikinci cevap.").locator(".message-time")), { timeout: T }).toBe("0");
	const region = w.page.locator("[data-copy-announcement]");
	await expect(region).toHaveCount(1);
	await expect(region).toHaveText("");
	await replyRow(w, "Ikinci cevap.").getByRole("button", { name: "Copy reply" }).click();
	await expect(region).toHaveText("Copied to clipboard.", { timeout: T });
	await expect(region).toHaveCount(1);
});

// With a message waiting behind it the stopped one stays where it is (with none it goes back to the box by
// itself), so this is where the edit is offered.
flow("a stop before anything came offers the edit beside it, and it opens on the words", async (w) => {
	await send(w, "durdurulan-soru");
	await expect.poll(() => w.model.requests.length, { timeout: T }).toBeGreaterThanOrEqual(1);
	await box(w).fill("bekleyen-soru");
	await expect(w.page.getByRole("button", { name: "Send to current reply" })).toBeEnabled({ timeout: T });
	await box(w).press("Tab");
	await expect(box(w)).toHaveValue("", { timeout: T });
	await w.page.getByRole("button", { name: "Stop reply" }).click();
	const beside = w.page.locator(".normal-transcript .stopped-edit");
	await expect(beside).toBeVisible({ timeout: T });
	// One way to edit: the words beside the stop, and no pencil under the message meanwhile.
	await expect(w.page.locator(".normal-transcript").getByRole("button", { name: "Edit message" })).toHaveCount(1);
	await beside.getByRole("button", { name: "Edit message" }).click();
	await expect(w.page.getByRole("textbox", { name: "Edit your message" })).toHaveValue("durdurulan-soru", { timeout: T });
	await expect(box(w)).toHaveValue("");
});
