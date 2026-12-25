// A chat without a project works in a folder of its own: made under the app's data folder with a
// marker, trusted without a question, the model's working directory and the place it is told about,
// one folder per chat, and left alone when the app closes. Scripted model, no paid call, no owner data.
// Pictures: set NAMZU_E2E_SHOTS to a folder to keep the one of the model naming its folder.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/scratch-chat.test.mjs
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ALLOWED } from "./log-allowlist.mjs";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const T = 60000;

const lastTool = (messages) => {
	const result = [...messages].reverse().find((m) => m.role === "tool");
	const content = result?.content;
	const text = typeof content === "string" ? content : JSON.stringify(content ?? "");
	return text.match(/\/\S*scratch\/[0-9a-f-]+/)?.[0] ?? text.trim();
};

test("a chat without a project works in its own temporary folder", { timeout: 280000 }, async () => {
	const rules = [
		{
			match: /where are you working/i,
			steps: [
				{ tool: "bash", args: { command: "pwd" } },
				{ text: (messages) => `I am working in my temporary folder: ${lastTool(messages)}` },
			],
		},
		{ match: /second chat/i, steps: [{ text: "Second chat answered." }] },
	];
	const w = await createWorld({ rules });
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		const page = w.page;

		// A project's own chat has no project picker; a new conversation does.
		await page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await page.locator(".composer-project-text").first().click();
		await page.getByRole("button", { name: /Don’t work in a project/ }).click();
		await send(w, "Where are you working?");
		await expect(page.getByRole("paragraph").filter({ hasText: /I am working in my temporary folder/ })).toBeVisible({ timeout: T });

		const root = join(w.userData, "scratch");
		const folders = readdirSync(root);
		assert.equal(folders.length, 1, "one folder for the one chat");
		assert.match(folders[0], /^\d{4}-\d{2}-\d{2}-[0-9a-f]{6}$/);
		const marker = JSON.parse(readFileSync(join(root, folders[0], ".desktop-scratch.json"), "utf8"));
		assert.equal(marker.id, folders[0]);
		assert.equal(existsSync(join(w.userData, "chats", ".desktop-chat.json")), false, "the shared folder is not made");

		// The model works there, and was told it is a temporary folder.
		await expect(page.getByText(new RegExp(`temporary folder: .*scratch/${folders[0]}$`))).toBeVisible({ timeout: T });
		const told = w.model.requests.some((request) =>
			JSON.stringify(request.messages).includes("temporary folder made for this chat"),
		);
		assert.equal(told, true, "the model's context carries the temporary-folder block");
		if (process.env.NAMZU_E2E_SHOTS) {
			mkdirSync(process.env.NAMZU_E2E_SHOTS, { recursive: true });
			await page.screenshot({ path: join(process.env.NAMZU_E2E_SHOTS, "scratch-chat.png") });
		}

		// A second chat without a project gets a second folder.
		await page.getByRole("button", { name: "New conversation" }).first().click();
		await send(w, "This is the second chat");
		await expect(page.getByText("Second chat answered.", { exact: true })).toBeVisible({ timeout: T });
		await expect(async () => assert.equal(readdirSync(root).length, 2)).toPass({ timeout: T });
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed, allow: [...ALLOWED] });
	}
});
