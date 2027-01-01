// The keys a person may give to raising and lowering the effort and to plan mode: none is set at the
// start, each acts with words in the box and leaves them there.
// Real Electron, real CLI host, scripted model. No paid call, no owner data.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/effort-plan-keys.test.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const T = 60000;

/** The second service's list is held until the flow lets it go (`globalThis.__heldModels`). */
const holdSecondList = (w) =>
	w.app.evaluate(({ ipcMain }) => {
		const read = ipcMain._invokeHandlers.get("namzu:models");
		const held = { asked: 0 };
		held.done = new Promise((release) => {
			held.release = release;
		});
		globalThis.__heldModels = held;
		ipcMain.removeHandler("namzu:models");
		ipcMain.handle("namzu:models", async (event, ...args) => {
			if (args[1] === "anthropic") {
				held.asked += 1;
				await held.done;
			}
			return read(event, ...args);
		});
	});
const KEYS = [["Raise effort", "Control+F9", "Ctrl+F9"], ["Lower effort", "Control+F10", "Ctrl+F10"], ["Toggle plan mode", "Control+F8", "Ctrl+F8"]];

test("effort and plan mode have no key until one is given, then act without touching the words", { timeout: 360000 }, async () => {
	// A model with effort levels, named by the provider that knows them.
	const w = await createWorld({
		providers: [{ id: "anthropic", model: "claude-sonnet-5-5" }],
		messagesRules: [{ match: /first words/, steps: [{ text: "Ready." }] }],
	});
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		await send(w, "first words");
		const page = w.page;
		await expect(page.getByText("Ready.", { exact: true })).toBeVisible({ timeout: T });

		await page.keyboard.press("ControlOrMeta+,");
		await page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Keyboard", exact: true }).click();
		for (const [label, chord, shown] of KEYS) {
			await page.getByRole("searchbox", { name: "Search command shortcuts" }).fill(label);
			const change = page.getByRole("button", { name: new RegExp(`^${label}: .*Press to change`) });
			await expect(change).not.toHaveAccessibleName(/Ctrl|⌘|⌃/);
			await change.click();
			await page.keyboard.press(chord);
			await expect(page.getByRole("button", { name: `${label}: ${shown}. Press to change.` })).toBeEnabled();
		}
		await page.keyboard.press("Escape");

		const box = page.getByRole("textbox", { name: "Message Namzu" });
		const model = page.getByRole("button", { name: /^Model: / }).first();
		const permissions = page.getByRole("button", { name: /^Permissions: / }).first();
		await expect(model).toBeEnabled({ timeout: T });
		await box.fill("words still being written");
		// The model's levels are read after the box opens; a press before that does nothing.
		await expect
			.poll(async () => {
				const label = await model.getAttribute("aria-label");
				if (/effort: /.test(label)) return true;
				await box.press("Control+F9");
				return false;
			}, { timeout: T })
			.toBe(true);
		const raised = await model.getAttribute("aria-label");
		await box.press("Control+F10");
		await expect(model).not.toHaveAttribute("aria-label", raised);
		const lowered = await model.getAttribute("aria-label");
		assert.match(lowered, /effort: /);
		await box.press("Control+F9");
		await expect(model).toHaveAttribute("aria-label", raised);
		// The lowest level is the end: another press changes nothing.
		await box.press("Control+F10");
		await box.press("Control+F10");
		await expect(model).toHaveAttribute("aria-label", lowered);

		const before = await permissions.getAttribute("aria-label");
		assert.doesNotMatch(before, /Plan/);
		await box.press("Control+F8");
		await expect(permissions).toHaveAttribute("aria-label", /Plan/);
		await box.press("Control+F8");
		await expect(permissions).toHaveAttribute("aria-label", before);
		await expect(box).toHaveValue("words still being written");

		await page.keyboard.press("ControlOrMeta+/");
		const sheet = page.getByRole("dialog", { name: "Keyboard shortcuts" });
		for (const [label] of KEYS) await expect(sheet.getByText(label, { exact: true })).toBeVisible();
		assert.equal(w.messages.requests.length, 1, "no key sent anything");
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("during a reply effort, speed and the model are chosen for the next message, and nothing typed as a command is sent", { timeout: 360000 }, async () => {
	const fast = "gpt-5.5";
	const other = "gpt-e2e-1";
	const w = await createWorld({
		model: fast,
		models: [fast, other],
		rules: [
			{ match: /hold this reply/, steps: [{ hold: "reply", text: "First reply finished." }] },
			{ match: /carry the level/, steps: [{ hold: "second", text: "Second reply finished." }] },
			{ match: /carry the model/, steps: [{ text: "Third reply finished." }] },
			{ match: /nonesuch/, steps: [{ text: "Fourth reply finished." }] },
		],
	});
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		const page = w.page;
		// Its role changes while the list of commands is open.
		const box = page.locator('textarea[aria-label="Message Namzu"]');
		const model = page.getByRole("button", { name: /^Model: / }).first();
		const speed = page.getByRole("button", { name: /^Speed:/ });
		const menu = page.getByRole("dialog", { name: "Model picker" });
		const stop = page.getByRole("button", { name: "Stop reply" });
		const type = async (line) => {
			await box.fill(line);
			await box.press("Enter");
		};
		// What the conversation itself asked the model, without the requests that name it or the like.
		const asked = (words) => w.model.requests.filter((request) => JSON.stringify(request).includes(words));

		await expect(speed).toHaveAccessibleName("Speed: Standard", { timeout: T });
		await send(w, "hold this reply");
		await expect(stop).toBeVisible({ timeout: T });

		await type("/effort high");
		await expect(model).toHaveAccessibleName(/effort: High/i);
		await expect(box).toHaveValue("");
		// Enter picks the row, which waits for a level; Enter again opens the slider.
		await type("/effort");
		await expect(box).toHaveValue("/effort ");
		await box.press("Enter");
		const slider = menu.getByRole("slider");
		await expect(slider).toBeEnabled();
		await slider.press("ArrowLeft");
		await expect(model).not.toHaveAccessibleName(/effort: High/i);
		await slider.press("ArrowRight");
		await expect(model).toHaveAccessibleName(/effort: High/i);
		await page.keyboard.press("Escape");
		await expect(menu).toHaveCount(0);
		await box.press("ControlOrMeta+Shift+E");
		await expect(slider).toBeFocused();
		await page.keyboard.press("Escape");
		await speed.click();
		await page.getByRole("dialog", { name: "Speed" }).getByRole("radio", { name: /^Fast/ }).click();
		await expect(speed).toHaveAccessibleName("Speed: Fast");

		await type("/fork");
		await expect(page.getByText("Wait for the reply to finish.", { exact: true })).toBeVisible();
		await expect(box).toHaveValue("/fork");
		await type("/model no-such-model");
		await expect(page.getByText(/No model is named “no-such-model”/)).toBeVisible();
		await expect(box).toHaveValue("/model no-such-model");
		await box.fill("");
		await expect(stop).toBeVisible();

		w.model.release("reply");
		await expect(page.getByText("First reply finished.", { exact: true })).toBeVisible();
		await expect(stop).toHaveCount(0);
		await send(w, "carry the level");
		await expect(stop).toBeVisible({ timeout: T });
		await expect.poll(() => asked("carry the level").length, { timeout: T }).toBeGreaterThan(0);
		const carried = asked("carry the level").find((request) => request.model === fast && request.service_tier === "priority");
		assert.match(JSON.stringify(carried), /"effort":"high"/);
		// Everything the person sent so far, as the model has it: no command is among it.
		const said = carried.input.filter(({ role, content }) => role === "user" && !content.startsWith("<system-reminder")).map(({ content }) => content).join("\n");
		assert.match(said, /hold this reply/);
		assert.doesNotMatch(said, /\/effort|\/fork|\/model/);
		assert.equal(asked("hold this reply").some((request) => !JSON.stringify(request).includes("carry the level") && request.service_tier === "priority"), false);

		// By name, while the reply runs: it starts with the next message.
		await type(`/model ${other}`);
		await expect(model).toHaveAccessibleName(new RegExp(other));
		await expect(page.getByText(/^Your new model starts after this reply/)).toBeVisible();
		w.model.release("second");
		await expect(page.getByText("Second reply finished.", { exact: true })).toBeVisible();
		await expect(stop).toHaveCount(0);
		await send(w, "carry the model");
		await expect(page.getByText("Third reply finished.", { exact: true })).toBeVisible({ timeout: T });
		assert.ok(asked("carry the model").some((request) => request.model === other));

		// Idle, by name too; and a line that names no command is a message, as it was.
		await expect(stop).toHaveCount(0);
		await type(`/model ${fast}`);
		await expect(model).toHaveAccessibleName(new RegExp(fast.replace(".", "\\.")));
		await type("/nonesuch now");
		await expect(page.getByText("Fourth reply finished.", { exact: true })).toBeVisible({ timeout: T });
		assert.ok(asked("/nonesuch now").some((request) => request.model === fast));
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("a model picked by hand is kept when a name asked for before it is found later", { timeout: 360000 }, async () => {
	const picked = "gpt-e2e-0";
	const named = "claude-haiku-5-5";
	const w = await createWorld({
		providers: [
			{ id: "openai", model: "gpt-e2e-1" },
			{ id: "anthropic", model: "claude-sonnet-5-5" },
		],
		messagesRules: [],
	});
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		const page = w.page;
		const box = page.locator('textarea[aria-label="Message Namzu"]');
		const model = page.getByRole("button", { name: /^Model: / }).first();
		await expect(model).toHaveAccessibleName(/gpt-e2e-1/, { timeout: T });
		await expect(model).toBeEnabled({ timeout: T });
		await holdSecondList(w);
		await box.fill(`/model ${named}`);
		await box.press("Enter");
		await expect.poll(() => w.app.evaluate(() => globalThis.__heldModels.asked), { timeout: T }).toBe(1);
		await expect(box).toHaveValue(`/model ${named}`);
		await model.click();
		await page.getByRole("dialog", { name: "Model picker" }).getByRole("radio", { name: new RegExp(picked) }).click();
		await expect(model).toHaveAccessibleName(new RegExp(picked));
		await w.app.evaluate(() => globalThis.__heldModels.release());
		// The same list, read by the page after the held answer, comes back behind it.
		await page.evaluate(async () => {
			await window.namzu.localSpeechState();
			await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		});
		await page.keyboard.press("Escape");
		await model.click();
		await expect(page.getByRole("dialog", { name: "Model picker" })).toBeVisible();
		await expect(model).toHaveAccessibleName(new RegExp(picked));
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("a message sent after the /model line is taken out goes to the model that line names", { timeout: 360000 }, async () => {
	const named = "claude-haiku-5-5";
	const words = "written after the line was taken out";
	const w = await createWorld({
		providers: [
			{ id: "openai", model: "gpt-e2e-1" },
			{ id: "anthropic", model: "claude-sonnet-5-5" },
		],
		messagesRules: [{ match: /written after the line/, steps: [{ text: "Ready." }] }],
	});
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		const page = w.page;
		const box = page.locator('textarea[aria-label="Message Namzu"]');
		const model = page.getByRole("button", { name: /^Model: / }).first();
		await expect(model).toHaveAccessibleName(/gpt-e2e-1/, { timeout: T });
		await expect(model).toBeEnabled({ timeout: T });
		await holdSecondList(w);
		await box.fill(`/model ${named}`);
		await box.press("Enter");
		await expect.poll(() => w.app.evaluate(() => globalThis.__heldModels.asked), { timeout: T }).toBe(1);
		await box.fill(words);
		await box.press("Enter");
		// The send button says it was taken, and the words wait in the box: neither service is asked.
		await expect(page.getByRole("button", { name: "Sending" })).toBeVisible();
		await page.evaluate(async () => {
			await window.namzu.localSpeechState();
			await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		});
		await expect(box).toHaveValue(words);
		assert.equal(w.model.requests.length, 0, "the old model was not asked");
		await w.app.evaluate(() => globalThis.__heldModels.release());
		await expect(page.getByText("Ready.", { exact: true })).toBeVisible({ timeout: T });
		await expect(model).toHaveAccessibleName(/Haiku/i);
		await expect(box).toHaveValue("");
		assert.equal(w.model.requests.length, 0, "the old model was not asked");
		assert.ok(w.messages.requests.length >= 1, "the named model was asked");
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});

test("a message held for a name does not go once the person decides otherwise, and a command is not held", { timeout: 360000 }, async () => {
	const picked = "gpt-e2e-0";
	const named = "claude-haiku-5-5";
	const w = await createWorld({
		providers: [
			{ id: "openai", model: "gpt-e2e-1" },
			{ id: "anthropic", model: "claude-sonnet-5-5" },
		],
		rules: [
			{ match: /keep this reply open/, steps: [{ text: "Never finished.", hold: "open" }] },
			{ match: /picked by hand after all/, steps: [{ text: "Picked." }] },
			{ match: /made-by-shell/, steps: [{ text: "Made it." }] },
		],
		messagesRules: [],
		env: { SHELL: "/bin/sh" },
	});
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		const page = w.page;
		const box = page.locator('textarea[aria-label="Message Namzu"]');
		const model = page.getByRole("button", { name: /^Model: / }).first();
		const held = page.getByRole("button", { name: "Sending" });
		const stop = page.getByRole("button", { name: "Stop reply" });
		const notSent = page.getByText(/^Not sent: this changed while Namzu was getting ready/);
		const asked = (words) => w.model.requests.filter((request) => JSON.stringify(request).includes(words));
		const askName = async () => {
			await box.fill(`/model ${named}`);
			await box.press("Enter");
		};
		await expect(model).toHaveAccessibleName(/gpt-e2e-1/, { timeout: T });
		await expect(model).toBeEnabled({ timeout: T });
		await holdSecondList(w);
		await askName();
		await expect.poll(() => w.app.evaluate(() => globalThis.__heldModels.asked), { timeout: T }).toBe(1);

		// A command has nothing to do with the model: it runs at once, while the list is still out.
		await box.fill("");
		await box.click();
		await page.keyboard.type("!touch made-by-shell");
		await page.keyboard.press("Enter");
		await expect(page.getByText("Made it.", { exact: true })).toBeVisible({ timeout: T });
		assert.ok(existsSync(join(w.project, "made-by-shell")), "the command ran");

		// A model picked by hand while a message waits: nothing goes, and the box says so.
		await askName();
		await box.fill("picked by hand after all");
		await box.press("Enter");
		await expect(held).toBeVisible();
		await model.click();
		await page.getByRole("dialog", { name: "Model picker" }).getByRole("radio", { name: new RegExp(picked) }).click();
		await expect(notSent).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(box).toHaveValue("picked by hand after all");
		assert.equal(asked("picked by hand after all").length, 0, "nothing was sent by itself");
		// Pressed again, it goes to the model picked.
		await box.press("Enter");
		await expect(page.getByText("Picked.", { exact: true })).toBeVisible({ timeout: T });
		assert.ok(asked("picked by hand after all").some((request) => request.model === picked));

		// While a reply runs: words for it join it at once, whatever is being looked up.
		await send(w, "keep this reply open");
		await expect(stop).toBeVisible({ timeout: T });
		await askName();
		await box.fill("joins the running reply");
		await box.press("Enter");
		await expect(box).toHaveValue("");
		// One kept for after the reply waits for the name, and Escape takes it back.
		await box.fill("queued behind the reply");
		await box.press("ControlOrMeta+Enter");
		await expect(held).toBeVisible();
		await box.press("Escape");
		await expect(held).toHaveCount(0);
		await expect(box).toHaveValue("queued behind the reply");
		// Held again, and the reply is stopped: nothing starts a new one.
		await box.press("ControlOrMeta+Enter");
		await expect(held).toBeVisible();
		await box.press("Escape");
		await box.press("Escape");
		await expect(stop).toHaveCount(0);

		await w.app.evaluate(() => globalThis.__heldModels.release());
		// The name still chooses its model.
		await expect(model).toHaveAccessibleName(/Haiku/i, { timeout: T });
		await page.evaluate(async () => {
			await window.namzu.localSpeechState();
			await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		});
		await expect(box).toHaveValue("queued behind the reply");
		assert.equal(w.messages.requests.length, 0, "no reply started by itself");
		assert.equal(asked("queued behind the reply").length, 0, "the kept message did not go");
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
