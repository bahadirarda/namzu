// Send now on a waiting message hands that message, and no other, to the running reply at once; it does not
// stop the reply. Split out of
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

function flow(name, body, first = "ilk-mesaj") {
	test(name, { timeout: 280000 }, async () => {
		const world = await createWorld({
			// A turn that starts after the first asks the host's history lookup too; it is answered apart so
			// the requests counted here are the model's own.
			answerHistory: true,
			rules: [
				// A reply held as it ends is let finish, so a message sent into it waits for the next step. One held
				// before the model has answered is ended by such a message, which is then read at once.
				{ match: /ilk-acik/, steps: [{ say: "Bakiyorum.", tool: "bash", args: { command: "echo birinci" }, holdEnd: "e" }, { text: "Ilk cevap." }] },
				// The first message of a conversation carries a "[Sent at ...]" line before it, so this rule is not anchored.
				{ match: /ilk-mesaj/, steps: [{ tool: "bash", args: { command: "echo birinci" }, hold: "h" }, { text: "Ilk cevap." }] },
				{ match: /^ikinci/, steps: [{ text: "Ikinci cevap." }] },
				{ match: /^ucuncu/, steps: [{ text: "Ucuncu cevap." }] },
				{ match: /^dorduncu/, steps: [{ text: "Dorduncu cevap.", hold: "d" }] },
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
			await send(world, first);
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

const said = (w, text) => w.page.locator("[data-message-role=user]", { hasText: text });

function assertOnceInOrder(w, first) {
	const order = [first, "dorduncu-mesaj", "ucuncu-mesaj"];
	const last = typed(w.model.requests.at(-1));
	assert.equal(last.length, order.length, JSON.stringify(last));
	for (const [i, text] of order.entries()) assert.ok(last[i].endsWith(text), JSON.stringify(last));
}

async function steer(w, text) {
	await box(w).fill(text);
	await box(w).press("Enter");
}
async function hold(w, text) {
	await box(w).fill(text);
	// Tab queues only once the app has answered for the message before it; until then it moves on to the
	// next control. The box empties before that answer, so what says it came is the send button, which is
	// offered for these words only then.
	await expect(w.page.getByRole("button", { name: "Send to current reply" })).toBeEnabled({ timeout: T });
	await box(w).press("Tab");
	await expect(box(w)).toHaveValue("", { timeout: T });
}

flow("send now hands the message to the running reply without stopping it", async (w) => {
	await hold(w, "ucuncu-mesaj");
	await hold(w, "dorduncu-mesaj");
	await expect(rows(w)).toHaveCount(2);
	// Two or more wait folded into one bar; open, each row has its actions.
	await w.page.locator("[data-pending-tail] .pending-toggle").click();
	await rows(w).nth(1).hover();
	await rows(w).nth(1).getByRole("button", { name: /^Send now/ }).click();
	// The model is still writing its first step, so the message ends that request at once and the model is
	// asked again with it: nothing is released here. The one held ahead of it was not pressed and still waits
	// for the end of the reply.
	try {
		await expect
			.poll(() => w.model.requests.some((r) => typed(r).at(-1) === "dorduncu-mesaj"), { timeout: T })
			.toBe(true);
	} catch (error) {
		throw new Error(`${error.message}\nno request ended on the sent message; the typed messages of each request were ${JSON.stringify(w.model.requests.map((r) => typed(r)))}`);
	}
	// The model has it, so it leaves its waiting row and is one of the person's messages before any word of
	// the answer to it: that answer is still held.
	await expect(rows(w).filter({ hasText: "dorduncu-mesaj" })).toHaveCount(0, { timeout: T });
	await expect(said(w, "dorduncu-mesaj")).toHaveCount(1);
	await expect(w.page.getByText("Dorduncu cevap.", { exact: true })).toHaveCount(0);
	await expect(rows(w).filter({ hasText: "ucuncu-mesaj" })).toContainText("After this reply", { timeout: T });
	// It went alone: the one held ahead of it is not in the request that took it.
	const request = w.model.requests.find((r) => typed(r).at(-1) === "dorduncu-mesaj");
	assert.equal(typed(request).filter((text) => text.includes("ucuncu-mesaj")).length, 0);
	// The same reply carried on: the request that holds the message follows the first one, and the reply was
	// not stopped.
	assert.ok(typed(request).some((text) => text.includes("ilk-mesaj")), "the request that took the message continues the first reply");
	await expect(w.page.getByText(/^Stopped/)).toHaveCount(0);
	w.model.release("d");
	await expect(w.page.getByText("Dorduncu cevap.", { exact: true })).toBeVisible({ timeout: T });
	await expect(said(w, "dorduncu-mesaj")).toHaveCount(1);
	// The one that waited runs by itself once that reply has ended well.
	await expect(w.page.getByText("Ucuncu cevap.", { exact: true })).toBeVisible({ timeout: T });
	await expect(rows(w)).toHaveCount(0, { timeout: T });
	await expect(said(w, "dorduncu-mesaj")).toHaveCount(1);
	await expect(said(w, "ucuncu-mesaj")).toHaveCount(1);
	// Once each and in the order they were used: what the model was last asked with, and what is on screen.
	assertOnceInOrder(w, "ilk-mesaj");
	await shot(w, "pending-after-send-now");
});

flow(
	"a message sent now into the reply says so in its row until the model has it",
	async (w) => {
		// The reply is held as it ends: its words are on screen.
		await expect(w.page.getByText("Bakiyorum.", { exact: true })).toBeVisible({ timeout: T });
		await hold(w, "ucuncu-mesaj");
		await hold(w, "dorduncu-mesaj");
		await expect(rows(w)).toHaveCount(2);
		// Two or more wait folded into one bar; open, each row has its actions.
		await w.page.locator("[data-pending-tail] .pending-toggle").click();
		await rows(w).nth(1).hover();
		await rows(w).nth(1).getByRole("button", { name: /^Send now/ }).click();
		await expect(rows(w).filter({ hasText: "dorduncu-mesaj" })).toContainText("Sending to this reply", { timeout: T });
		await expect(rows(w).filter({ hasText: "ucuncu-mesaj" })).toContainText("After this reply");
		// Not yet with the model, not yet one of the person's messages, and the reply was not stopped for it.
		assert.equal(w.model.requests.filter((r) => typed(r).includes("dorduncu-mesaj")).length, 0);
		await expect(said(w, "dorduncu-mesaj")).toHaveCount(0);
		await expect(w.page.getByText(/^Stopped/)).toHaveCount(0);
		w.model.release("e");
		await expect
			.poll(() => w.model.requests.some((r) => typed(r).at(-1) === "dorduncu-mesaj"), { timeout: T })
			.toBe(true);
		await expect(rows(w).filter({ hasText: "dorduncu-mesaj" })).toHaveCount(0, { timeout: T });
		await expect(said(w, "dorduncu-mesaj")).toHaveCount(1);
		// The step under way ran to its end, and the message followed its result in the same reply.
		const request = w.model.requests.find((r) => typed(r).at(-1) === "dorduncu-mesaj");
		assert.ok(request.messages.some((m) => m.role === "tool" && flat(m.content).includes("birinci")), "the step ran before the message was read");
		w.model.release("d");
		await expect(w.page.getByText("Ucuncu cevap.", { exact: true })).toBeVisible({ timeout: T });
		await expect(rows(w)).toHaveCount(0, { timeout: T });
		await expect(said(w, "dorduncu-mesaj")).toHaveCount(1);
		await expect(said(w, "ucuncu-mesaj")).toHaveCount(1);
		assertOnceInOrder(w, "ilk-acik-mesaj");
		await shot(w, "pending-sending-to-this-reply");
	},
	"ilk-acik-mesaj",
);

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
