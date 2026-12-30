// A draft belongs to where it is typed (a conversation, or a project's New screen), not to the
// pane showing it. Typing in New, opening a past conversation, typing there, and coming back must
// bring each text back, also after a restart. Set DRAFT_SHOTS=<dir> to write a picture of each step.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/new-conversation-draft.test.mjs
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, openProjectHome, relaunch, send } from "./harness.mjs";

const T = 60000;
const SHOTS = process.env.DRAFT_SHOTS;
async function shot(w, name) {
	name = `${w.tabs}-${name}`;
	if (!SHOTS) return;
	mkdirSync(SHOTS, { recursive: true });
	await w.page.screenshot({ path: join(SHOTS, `${name}.png`) });
}
const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });
const chip = (w) => w.page.getByText("notes.txt", { exact: true });
const newConversation = (w) => w.page.getByRole("button", { name: "New conversation" }).first();
const pastRow = (w) =>
	w.page.locator("nav.conversations").getByRole("button", { name: "Drafts", exact: true }).first();

for (const tabs of ["shown", "hidden"])
test(
	`a New conversation draft and a past conversation draft each come back, also after a restart (conversation tabs ${tabs})`,
	{ timeout: 240000 },
	async () => {
		const world = await createWorld({
			tabs,
			title: "Drafts",
			files: { "notes.txt": "notes for the draft\n" },
			rules: [
				{ match: /^first question$/, steps: [{ text: "First answer." }] },
				{ match: /new text/, steps: [{ text: "Drafts answered." }] },
			],
		});
		let failed = true;
		try {
			await launch(world);
			await openProjectHome(world);
			await send(world, "first question");
			await expect(world.page.getByText("First answer.", { exact: true })).toBeVisible({ timeout: T });
			await newConversation(world).click();
			await expect(box(world)).toBeEnabled({ timeout: T });
			await box(world).click();
			await world.page.keyboard.type("new text");
			await expect(box(world)).toHaveValue("new text");
			await world.app.evaluate((_electron, path) => {
				globalThis.__e2eDialog.open = [path];
			}, join(world.project, "notes.txt"));
			await world.page.getByRole("button", { name: "Add", exact: true }).click();
			await world.page.getByRole("menuitem", { name: /Add files or photos/ }).click();
			await expect(chip(world)).toBeVisible({ timeout: T });
			await shot(world, "1-new-typed");
			await pastRow(world).click();
			await expect(world.page.getByText("First answer.", { exact: true })).toBeVisible({ timeout: T });
			await expect(box(world)).toHaveValue("");
			await expect(chip(world)).toHaveCount(0);
			await box(world).click();
			await world.page.keyboard.type("past text");
			await shot(world, "2-past-typed");
			await newConversation(world).click();
			await expect(box(world)).toHaveValue("new text", { timeout: T });
			await expect(chip(world)).toBeVisible({ timeout: T });
			await shot(world, "3-new-back");
			await pastRow(world).click();
			await expect(box(world)).toHaveValue("past text", { timeout: T });
			await shot(world, "4-past-back");

			await relaunch(world);
			await expect(box(world)).toBeVisible({ timeout: T });
			await pastRow(world).click();
			await expect(box(world)).toHaveValue("past text", { timeout: T });
			// Its words are shown before its project is connected, and New only knows the project after that.
			await expect(world.page.getByRole("button", { name: "Send message" })).toBeEnabled({ timeout: T });
			await newConversation(world).click();
			await expect(box(world)).toHaveValue("new text", { timeout: T });
			await expect(chip(world)).toBeVisible({ timeout: T });
			await shot(world, "5-restart");

			await world.page.getByRole("button", { name: "Send message" }).click();
			await expect(world.page.getByText("Drafts answered.").or(world.page.locator("[data-transcript-turn]")).first()).toBeVisible({ timeout: T });
			await newConversation(world).click();
			await expect(box(world)).toHaveValue("", { timeout: T });
			await expect(chip(world)).toHaveCount(0);
			failed = false;
		} finally {
			await dispose(world, { failed });
		}
	},
);

test("New makes a conversation here when the project's empty one is in the other pane", { timeout: 240000 }, async () => {
	const world = await createWorld({ tabs: "shown", rules: [{ match: /./, steps: [{ text: "An answer." }] }] });
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		await send(world, "first question");
		await expect(world.page.getByText("An answer.", { exact: true })).toBeVisible({ timeout: T });
		await world.page.getByRole("button", { name: "New conversation tab" }).first().click({ button: "right" });
		await world.page.getByRole("menuitem", { name: "New conversation to the right" }).click();
		const boxOf = (n) => world.page.locator(".workspace-canvas-pane").nth(n).locator("textarea");
		await expect(world.page.locator(".workspace-canvas-pane")).toHaveCount(2, { timeout: T });
		await expect(boxOf(1)).toBeEditable({ timeout: T });
		const right = await boxOf(1).getAttribute("data-draft-owner");
		const left = await boxOf(0).getAttribute("data-draft-owner");
		await boxOf(0).click();
		await newConversation(world).click();
		await expect(boxOf(0)).not.toHaveAttribute("data-draft-owner", left, { timeout: T });
		await expect(boxOf(0)).not.toHaveAttribute("data-draft-owner", right);
		await expect(boxOf(0)).toBeEditable({ timeout: T });
		await expect(boxOf(1)).toHaveAttribute("data-draft-owner", right);
		await boxOf(0).fill("written on the left");
		await expect(boxOf(1)).toHaveValue("");
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
