// Send now on a waiting message hands that message, and no other, to the running reply at its next step; it
// does not stop the reply. Split out of
// ux-pending-messages.test.mjs.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && xvfb-run -a node --test e2e/ux-send-now.test.mjs
// Pictures go to $NAMZU_E2E_SHOTS when set.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const T = 60000;
const SHOTS = process.env.NAMZU_E2E_SHOTS;
const flat = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => p.text ?? "").join("") : "");
/** The messages a request carried that this flow typed. */
const typed = (request) =>
	(request.messages ?? [])
		.filter((m) => m.role === "user")
		.map((m) => flat(m.content))
		.filter((t) => /(^|\n)(ilk|ikinci|ucuncu|dorduncu|besinci|altinci)/.test(t));

async function shot(w, name) {
	if (!SHOTS) return;
	mkdirSync(SHOTS, { recursive: true });
	await w.page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

function flow(name, body, extra = {}) {
	test(name, { timeout: 280000 }, async () => {
		const world = await createWorld({
			...extra,
			// A turn that starts after the first asks the host's history lookup too; it is answered apart so
			// the requests counted here are the model's own.
			answerHistory: true,
			rules: [
				// The first message of a conversation carries a "[Sent at ...]" line before it, so this rule is not anchored.
				{ match: /ilk-mesaj/, steps: [{ tool: "bash", args: { command: "echo birinci" }, hold: "h" }, { text: "Ilk cevap." }] },
				{ match: /^ikinci/, steps: [{ text: "Ikinci cevap." }] },
				{ match: /^ucuncu/, steps: [{ text: "Ucuncu cevap." }] },
				{ match: /^dorduncu/, steps: [{ text: "Dorduncu cevap." }] },
				{ match: /^besinci/, steps: [{ text: "Besinci cevap." }] },
				{ match: /^altinci/, steps: [{ text: "Altinci cevap." }] },
			],
		});
		// Full access is offered only after the person opts in (Allow bypass permissions mode), and only the
		// user's own file can say so.
		writeFileSync(join(world.home, "config.yaml"), "permissions:\n  allowBypassMode: true\n");
		let failed = true;
		try {
			await launch(world);
			await openProject(world);
			await world.page.getByRole("button", { name: /^Permissions/ }).click();
			await world.page.getByRole("menuitemradio", { name: /Full access/ }).click();
			await world.page.getByRole("alertdialog", { name: "Allow Namzu full access?" }).getByRole("button", { name: "Enable full access" }).click();
			await expect(world.page.getByRole("button", { name: /Permissions: Full access/ })).toBeVisible({ timeout: T });
			await send(world, "ilk-mesaj");
			await expect.poll(() => world.model.requests.length, { timeout: T }).toBeGreaterThanOrEqual(1);
			await body(world);
			failed = false;
		} finally {
			await dispose(world, { failed });
		}
	});
}

const rows = (w) => w.page.locator("[data-pending-tail] [data-pending-message-id]");
const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });

async function steer(w, text) {
	await box(w).fill(text);
	await box(w).press("Enter");
}
async function hold(w, text) {
	// Tab queues only once the message before it has reached the app; until then it moves on to the next
	// control, so it is pressed when nothing is still on its way.
	await expect(w.page.locator('[data-pending-kind="sending"]')).toHaveCount(0, { timeout: T });
	await box(w).fill(text);
	await box(w).press("Tab");
	await expect(box(w)).toHaveValue("", { timeout: T });
}

flow("send now hands the message to the running reply at its next step", async (w) => {
	await hold(w, "ucuncu-mesaj");
	await hold(w, "dorduncu-mesaj");
	await expect(rows(w)).toHaveCount(2);
	await rows(w).nth(1).getByRole("button", { name: /^Send now/ }).click();
	// The click returns before the hand-over is done. The pressed message says the reply has it once the
	// engine has accepted it; only then is the held step let go, so the reply cannot end before it. The one
	// held ahead of it was not pressed and still waits for the end of the reply.
	await expect(rows(w).filter({ hasText: "dorduncu-mesaj" })).toContainText("Sending to this reply", { timeout: T });
	await expect(rows(w).filter({ hasText: "ucuncu-mesaj" })).toContainText("After this reply", { timeout: T });
	// The model is still answering with its first step, so the reply is not stopped and no second request
	// exists until the held step is let go.
	assert.equal(w.model.requests.length, 1);
	w.model.release("h");
	try {
		await expect
			.poll(() => w.model.requests.some((r) => typed(r).at(-1) === "dorduncu-mesaj"), { timeout: T })
			.toBe(true);
	} catch (error) {
		throw new Error(`${error.message}\nno request ended on the sent message; the typed messages of each request were ${JSON.stringify(w.model.requests.map((r) => typed(r)))}`);
	}
	// It went alone: the one held ahead of it is not in the request that took it.
	const carried = typed(w.model.requests.find((r) => typed(r).at(-1) === "dorduncu-mesaj"));
	assert.equal(carried.filter((text) => text.includes("ucuncu-mesaj")).length, 0);
	// The same reply carried on: the request that holds the messages also holds the tool's result, and the
	// first reply finished instead of being stopped.
	const request = w.model.requests.find((r) => typed(r).at(-1) === "dorduncu-mesaj");
	assert.ok(JSON.stringify(request.messages).includes("birinci"), "the request that took the messages continues the first reply");
	await expect(w.page.getByText("Dorduncu cevap.", { exact: true })).toBeVisible({ timeout: T });
	// The one that waited runs by itself once that reply has ended well.
	await expect(w.page.getByText("Ucuncu cevap.", { exact: true })).toBeVisible({ timeout: T });
	await expect(rows(w)).toHaveCount(0, { timeout: T });
	await expect(w.page.locator("[data-message-role=user]", { hasText: "dorduncu-mesaj" })).toHaveCount(1);
	await expect(w.page.locator("[data-message-role=user]", { hasText: "ucuncu-mesaj" })).toHaveCount(1);
	await shot(w, "pending-after-send-now");
});

// Where the engine cannot take a message into the running reply (a message with files here), Send now stops
// the reply and starts the message in its place.
flow(
	"send now stops the reply and runs the message when it carries a file",
	async (w) => {
		// A file from outside the conversation's folders is attached as a copy; one inside them would only be
		// named by its path, and words alone go into the running reply.
		const outside = join(dirname(w.project), "notes.txt");
		writeFileSync(outside, "some notes\n");
		await w.app.evaluate((_e, path) => {
			globalThis.__e2eDialog.open = [path];
		}, outside);
		await w.page.getByRole("button", { name: "Add", exact: true }).click();
		await w.page.getByRole("menuitem", { name: /Add files or photos/ }).click();
		await expect(w.page.getByText("notes.txt", { exact: true })).toBeVisible({ timeout: T });
		// A message with a file cannot be held with Tab; sent with Enter it waits for the reply to end.
		await steer(w, "ucuncu-mesaj");
		await expect(rows(w)).toHaveCount(1);
		await rows(w).first().getByRole("button", { name: /^Send now/ }).click();
		try {
			await expect
				.poll(() => w.model.requests.some((r) => typed(r).at(-1)?.startsWith("ucuncu-mesaj")), { timeout: T })
				.toBe(true); // the file's text follows the message in the same turn
		} catch (error) {
			throw new Error(`${error.message}\nno request ended on the sent message; the typed messages of each request were ${JSON.stringify(w.model.requests.map((r) => (r.messages ?? []).filter((m) => m.role !== "system").map((m) => `${m.role}:${flat(m.content).slice(0, 120)}`)))}`);
		}
		await expect(w.page.getByText("Ucuncu cevap.", { exact: true })).toBeVisible({ timeout: T });
		// The first reply was stopped, not finished.
		await expect(w.page.getByText("Ilk cevap.", { exact: true })).toHaveCount(0);
		await expect(rows(w)).toHaveCount(0, { timeout: T });
		await shot(w, "pending-after-send-now-stop");
	},
);
