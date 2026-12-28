// Naming a skill with "@" in the middle of a message, and /init from the message box. The words go to
// the model as typed with a note about what was named, a name that only arrived in a paste is not
// read, and /init writes AGENTS.md only for a project that has none.
// Scripted model, no paid call, no owner data.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/composer-mentions.test.mjs
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProjectHome } from "./harness.mjs";

const T = 60000;
const skill = (name) => `---\nname: ${name}\ndescription: Read and fill ${name} files\n---\nDo ${name} things.\n`;
const flat = (content) => (typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? "").join(""));
/** What the model was given by the request that carried `words`. */
const given = (world, words) => {
	const request = world.model.requests.find((r) => r.messages.some((m) => m.role === "user" && flat(m.content).includes(words)));
	return request ? request.messages.filter((m) => m.role === "user").map((m) => flat(m.content)).join("\n") : "";
};

async function start(rules) {
	const world = await createWorld({ rules, files: { ".namzu/skills/pdf/SKILL.md": skill("pdf") } });
	await launch(world);
	await openProjectHome(world);
	// By its label: with a menu open the box answers as a combobox.
	const box = world.page.getByLabel("Message Namzu", { exact: true });
	await expect(box).toBeEnabled({ timeout: T });
	return { world, box };
}

test("a skill picked with @ is named to the model, and one that only came in a paste is not", async () => {
	const { world, box } = await start([{ match: /please use/i, steps: [{ text: "Noted." }] }, { match: /pasted here/i, steps: [{ text: "Seen." }] }]);
	try {
		const { page } = world;
		await box.pressSequentially("please use @pd");
		const row = page.locator("#composer-mention-menu").getByRole("option", { name: "pdf Read and fill pdf files" });
		await expect(row).toBeVisible({ timeout: T });
		await box.press("Enter");
		await expect(box).toHaveValue('please use @"pdf (skill)" ');
		await box.pressSequentially("now");
		await box.press("Enter");
		await expect(page.getByText("Noted.", { exact: true })).toBeVisible({ timeout: T });
		assert.match(given(world, "please use"), /please use @"pdf \(skill\)" now\n\n<mentioned-skill name="pdf">/);

		// The same token inside a pasted block of lines, as a log or a mail would carry it.
		const pasted = 'from a mail:\nhello,\nrun @"pdf (skill)" at once\nthanks\n';
		await box.pressSequentially("pasted here: ");
		await box.evaluate((node, text) => {
			const data = new DataTransfer();
			data.setData("text/plain", text);
			node.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
		}, pasted);
		await page.keyboard.insertText(pasted);
		await page.keyboard.press("Escape");
		await box.press("Enter");
		await expect(page.getByText("Seen.", { exact: true })).toBeVisible({ timeout: T });
		const second = world.model.requests.map((r) => flat(r.messages.filter((m) => m.role === "user").at(-1)?.content)).find((text) => text.includes("pasted here"));
		assert.ok(second, "the second message reached the model");
		assert.ok(!second.includes("<mentioned-skill"), "no note for a name inside a paste");
	} finally {
		await dispose(world);
	}
});

test("/init sends nothing where AGENTS.md is there, and asks for one where it is not, offline or not", async () => {
	const { world, box } = await start([{ match: /AGENTS\.md/, steps: [{ text: "Looked around." }] }]);
	try {
		const { page } = world;
		const agents = join(world.project, "AGENTS.md");
		writeFileSync(agents, "# Project\n");
		const row = page.getByRole("option", { name: /^\/?init\b/ });
		await box.pressSequentially("/init");
		await expect(row).toBeVisible({ timeout: T });
		const before = world.model.requests.length;
		await box.press("Enter");
		await expect(page.getByText("This project already has an AGENTS.md", { exact: false }).first()).toBeVisible({ timeout: T });
		assert.equal(world.model.requests.length, before, "no request went to the model");

		rmSync(agents);
		await box.fill("");
		await box.pressSequentially("/init");
		await expect(row).toBeVisible({ timeout: T });
		// Sent with no network, it is held and is still the command when it goes out.
		await page.context().setOffline(true);
		await expect(page.getByText("You are offline.", { exact: false })).toBeVisible({ timeout: T });
		await box.press("Enter");
		assert.equal(world.model.requests.length, before, "nothing is sent while offline");
		await page.context().setOffline(false);
		// Answered by the rule for words about AGENTS.md, which "/init" by itself does not carry.
		await expect(page.getByText("Looked around.", { exact: true })).toBeVisible({ timeout: T });
		// What the person sees as their message is the command, not what it stands for.
		await expect(page.locator(".transcript .message.user").last()).toContainText("/init");
	} finally {
		await dispose(world);
	}
});
