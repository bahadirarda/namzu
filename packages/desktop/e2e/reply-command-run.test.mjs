// A command in a reply is run from its box: it starts in a terminal of its own, what it prints stands
// under the box, and while it runs the button stops it. Nothing runs until the button is pressed.
// Real Electron, real CLI host, a real shell, scripted model. No paid call, no owner data.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/reply-command-run.test.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const T = 60000;
const REPLY = [
	"Try this:",
	"```bash\ntouch ran-here; echo run-$((40+2)); pwd\n```",
	"Then leave this running:",
	"```sh\necho begun-$((1+1)); sleep 120; echo never-$((1+1))\n```",
	"```text\nAll done.\n```",
].join("\n\n");
const RULES = [{ match: /how do I/, steps: [{ text: REPLY }] }];

for (const shell of ["/bin/zsh", "/bin/bash"])
	test(`a reply's command runs from its box in ${shell}`, { timeout: 360000, skip: !existsSync(shell) }, async () => {
		const w = await createWorld({ rules: RULES, tabs: "hidden", env: { SHELL: shell } });
		let failed = true;
		try {
			await launch(w);
			await openProject(w);
			await send(w, "how do I check it");
			const boxes = w.page.locator(".chat-markdown-codeblock");
			const runs = w.page.getByRole("button", { name: "Run in a new terminal" });
			await expect(runs).toHaveCount(2, { timeout: T });
			assert.equal(existsSync(join(w.project, "ran-here")), false, "nothing ran by itself");
			await expect(w.page.locator(".command-output")).toHaveCount(0);

			await boxes.nth(0).getByRole("button", { name: "Run in a new terminal" }).click();
			const first = w.page.locator(".command-output").first();
			await expect(first.locator("pre")).toContainText("run-42", { timeout: T });
			await expect(first.locator("pre")).toContainText(w.project.split("/").at(-1));
			await expect(first.locator("pre")).not.toContainText("$ touch");
			assert.ok(existsSync(join(w.project, "ran-here")), "it ran in the project folder");
			await expect(runs).toHaveCount(2, { timeout: T });

			// While one runs its button stops it, and the other box waits.
			await boxes.nth(1).getByRole("button", { name: "Run in a new terminal" }).click();
			const second = w.page.locator(".command-output").nth(1);
			await expect(second.locator("pre")).toContainText("begun-2", { timeout: T });
			await expect(boxes.nth(0).getByRole("button", { name: "Run in a new terminal" })).toBeDisabled();
			await boxes.nth(1).getByRole("button", { name: "Stop command" }).click();
			await expect(w.page.getByRole("button", { name: "Stop command" })).toHaveCount(0, { timeout: T });
			await expect(boxes.nth(0).getByRole("button", { name: "Run in a new terminal" })).toBeEnabled();
			await expect(second.locator("pre")).not.toContainText("never-2");

			// What was run stays under its box after another conversation has been on screen.
			await w.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
			await expect(w.page.locator(".command-output")).toHaveCount(0, { timeout: T });
			await w.page.getByRole("button", { name: "Go back", exact: true }).click();
			await expect(first.locator("pre")).toContainText("run-42", { timeout: T });
			await expect(second.locator("pre")).toContainText("begun-2");

			await first.getByRole("button", { name: "Show in terminal" }).click();
			await expect(w.page.locator(".xterm").first()).toBeVisible({ timeout: T });
			if (process.env.NAMZU_E2E_PICTURE)
				await w.page.screenshot({ path: `${process.env.NAMZU_E2E_PICTURE}-${shell.split("/").at(-1)}.png` });
			failed = false;
		} finally {
			await dispose(w, failed);
		}
	});
