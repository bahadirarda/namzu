// A project's name is pressed while it still connects, and a file is dropped on the box that is on
// screen meanwhile: the file is in the box of what the project opens, with the words typed there.
// The engine is held until the flow lets it go. Scripted model, no paid call.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/dropped-while-opening.test.mjs
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, relaunch, send } from "./harness.mjs";

const T = 60000;
const OWN_CHAT = "coordinator:\n  firstTurn: false\n";
const NO_CHAT = "coordinator:\n  enabled: false\n";
const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });
const chip = (w) => w.page.getByText("notes.txt", { exact: true });

/** A file let go over the window, the way the window sees one from the file manager. */
const drop = (w) =>
	w.page.evaluate(() => {
		const transfer = new DataTransfer();
		transfer.items.add(new File(["plain notes"], "notes.txt", { type: "text/plain" }));
		for (const type of ["dragenter", "drop"])
			document.body.dispatchEvent(
				new DragEvent(type, { dataTransfer: transfer, bubbles: true, cancelable: true, clientX: 700, clientY: 300 }),
			);
	});

/** The project's name was pressed in a conversation of it, after a start at which its engine waits. */
async function whileConnecting(setting, body) {
	const w = await createWorld({
		answerHistory: true,
		tabs: "hidden",
		rules: [
			{ match: /older chat/, steps: [{ text: "Older answer." }] },
			{ match: /look at this/, steps: [{ text: "Looked." }] },
		],
		seed: (world) => {
			mkdirSync(world.home, { recursive: true });
			writeFileSync(join(world.home, "config.yaml"), setting);
		},
		env: { NAMZU_NETWORK: "off" },
	});
	let failed = true;
	try {
		await launch(w);
		await w.page.getByRole("button", { name: "New project", exact: true }).first().click();
		await w.page.getByLabel("Project name").fill("Garden");
		await w.page.getByRole("button", { name: "Create project" }).click();
		await expect(w.page.locator("[data-project-group]").first()).toContainText("Garden", { timeout: T });
		await expect(box(w)).toHaveAttribute("data-draft-owner", /^(?!project:)/, { timeout: T });
		await w.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await expect(w.page.locator("[data-composer-home]")).toBeVisible({ timeout: T });
		await expect(box(w)).toBeEnabled({ timeout: T });
		await send(w, "older chat");
		await expect(w.page.getByText("Older answer.", { exact: true })).toBeVisible({ timeout: T });
		await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
		const older = await box(w).getAttribute("data-draft-owner");
		const gates = join(w.root, "gates");
		mkdirSync(gates, { recursive: true });
		writeFileSync(join(gates, "files.connect.hold"), "");
		w.env = { ...w.env, NAMZU_E2E_GATE_DIR: gates };
		await relaunch(w);
		await expect(w.page.getByText("Older answer.", { exact: true })).toBeVisible({ timeout: T });
		await expect.poll(() => existsSync(join(gates, "files.connect.held")), { timeout: T }).toBe(true);
		await w.page.getByRole("button", { name: /^Open Garden/ }).first().click();
		await expect(box(w)).toHaveAttribute("data-draft-owner", /^project:/, { timeout: T });
		const home = await box(w).getAttribute("data-draft-owner");
		const letGo = async () => {
			rmSync(join(gates, "files.connect.hold"));
			await expect(box(w)).toHaveAttribute("data-draft-owner", /^(?!project:|typed-ahead:)/, { timeout: T });
			await expect(box(w)).toBeEnabled({ timeout: T });
		};
		try {
			await body(w, letGo);
		} catch (failure) {
			const shown = await box(w).getAttribute("data-draft-owner");
			const held = await w.page.evaluate(
				(boxes) =>
					Promise.all(
						boxes.map(async (id) => [id, (await window.namzu.attachments(id).catch((e) => [{ name: String(e) }])).map((f) => f.name)]),
					),
				[home, older, shown],
			);
			console.log("files by box:", JSON.stringify(held), "| said:", await w.page.locator("[data-window-drop-refusal]").allTextContents());
			throw failure;
		}
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
}

for (const [kind, setting] of [
	["with its own chat", OWN_CHAT],
	["with no chat of its own", NO_CHAT],
]) {
	test(`a file dropped while a project ${kind} connects is in the box it opens`, { timeout: 280000 }, () =>
		whileConnecting(setting, async (w, letGo) => {
			await drop(w);
			await letGo();
			await expect(chip(w)).toBeVisible({ timeout: 20000 });
			await expect(box(w)).toHaveValue("");
		}),
	);

	test(`words and a file put in while a project ${kind} connects are in the box it opens`, { timeout: 280000 }, () =>
		whileConnecting(setting, async (w, letGo) => {
			await w.page.keyboard.type("look at ");
			await drop(w);
			await w.page.keyboard.type("this");
			await letGo();
			await expect(box(w)).toHaveValue("look at this", { timeout: T });
			await expect(chip(w)).toBeVisible({ timeout: 20000 });
			await w.page.keyboard.press("Enter");
			await expect(w.page.getByText("Looked.", { exact: true })).toBeVisible({ timeout: T });
			const asked = w.model.requests.map((request) => JSON.stringify(request)).filter((text) => text.includes("look at this"));
			assert.match(asked[0], /plain notes/);
		}),
	);

	test(`a message sent with a file while a project ${kind} connects does not go without it`, { timeout: 280000 }, () =>
		whileConnecting(setting, async (w, letGo) => {
			await w.page.keyboard.type("look at this");
			await drop(w);
			await w.page.keyboard.press("Enter");
			await letGo();
			// It goes with its file, or waits in the box with it.
			const asked = () => w.model.requests.map((request) => JSON.stringify(request)).filter((text) => text.includes("look at this"));
			await expect.poll(async () => asked().length > 0 || (await chip(w).count()) > 0, { timeout: 20000 }).toBe(true);
			for (const request of asked()) assert.match(request, /plain notes/);
		}),
	);
}
