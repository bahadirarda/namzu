// A chat without a project: a file the agent made in the conversation's own folders is still there for
// the next message, and for the message after Desktop restarts. Each command writes what it sees to a
// log outside the conversation, so the test reads the engine's own answer.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/conversation-files-followup.test.mjs
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { addFolderFromSearch, createWorld, dispose, expect, launch, relaunch, send } from "./harness.mjs";
import { ALLOWED } from "./log-allowlist.mjs";

const T = 90000;

async function answer(w, doneText) {
	const done = w.page.getByText(doneText).first();
	for (let i = 0; i < 60 && !(await done.isVisible().catch(() => false)); i++) {
		const accept = w.page.getByRole("button", { name: "Allow once", exact: true });
		if (await accept.isVisible().catch(() => false)) await accept.click({ timeout: 2000 }).catch(() => undefined);
		else await w.page.waitForTimeout(500);
	}
	await expect(done).toBeVisible({ timeout: T });
	await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
}

test("a chat's own files are still there on the next message and after a restart", { timeout: 400000 }, async () => {
	const probe = (name) => `echo "${name}|cwd=$(pwd)|scratch=$NAMZU_SCRATCH|work=$(cat ./work.txt 2>&1)|temp=$(cat "$NAMZU_SCRATCH/temp.txt" 2>&1)" >> "$PROBE"`;
	const world = await createWorld({
		answerHistory: true,
		rules: [
			{ match: /first turn/i, steps: [{ tool: "bash", args: { command: `echo made > ./work.txt; echo made > "$NAMZU_SCRATCH/temp.txt"; ${probe("one")}` } }, { text: "First done." }] },
			{ match: /second turn/i, steps: [{ tool: "bash", args: { command: `echo changed >> ./work.txt; ${probe("two")}` } }, { text: "Second done." }] },
			{ match: /third turn/i, steps: [{ tool: "bash", args: { command: probe("three") } }, { text: "Third done." }] },
		],
	});
	let failed = true;
	try {
		const log = join(world.root, "probe.log");
		writeFileSync(log, "");
		world.env = { ...(world.env ?? {}), PROBE: log };
		const chats = join(world.userData, "chats");
		mkdirSync(chats, { recursive: true, mode: 0o700 });
		writeFileSync(join(chats, ".desktop-chat.json"), '{"version":1,"kind":"namzu-desktop-chat"}\n', { mode: 0o600 });
		await launch(world);
		await addFolderFromSearch(world, chats);
		await expect(world.page.getByRole("textbox", { name: "Message Namzu" })).toBeEnabled({ timeout: 60000 });
		await send(world, "First turn");
		await answer(world, "First done.");
		await send(world, "Second turn");
		await answer(world, "Second done.");
		await relaunch(world);
		await expect(world.page.getByText("Second done.").first()).toBeVisible({ timeout: T });
		await expect(world.page.getByRole("textbox", { name: "Message Namzu" })).toBeEnabled({ timeout: 60000 });
		await send(world, "Third turn");
		await answer(world, "Third done.");
		const lines = readFileSync(log, "utf8").split(/\n(?=(?:one|two|three)\|)/).map((line) => line.trim()).filter(Boolean);
		console.log(lines.join("\n"));
		assert.equal(lines.length, 3);
		for (const line of lines.slice(1)) {
			assert.match(line, /work=made/);
			assert.match(line, /temp=made/);
		}
		const folder = (line) => /cwd=([^|]*)\|/.exec(line)?.[1];
		assert.equal(folder(lines[0]), folder(lines[1]));
		assert.equal(folder(lines[0]), folder(lines[2]));
		failed = false;
	} finally {
		await dispose(world, { failed, allow: [...ALLOWED] });
	}
});
