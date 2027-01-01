// A project's name, or New conversation in it, is pressed while it still connects, and the person types on without a pause:
// the page that waits has the message box, every letter ends up in the box of what the project opens, and no
// other conversation is drawn on the way. With projects that open on a new conversation and on their own chat.
// The engine is held until the flow lets it go. Scripted model, no paid call.
// Run: pnpm --filter @namzu/desktop build && node --test --test-concurrency=1 e2e/project-press-typing.test.mjs
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
	createWorld,
	dispose,
	expect,
	launch,
	relaunch,
	send,
} from "./harness.mjs";

const T = 60000;
const OFF = "coordinator:\n  enabled: false\n";
const ON = "coordinator:\n  firstTurn: false\n";
const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });
const gate = (w, name) => join(w.root, "gates", name);

/** Notes, frame by frame, which conversation's messages are drawn and whose box is there. */
const watchPane = (w) =>
	w.page.evaluate(() => {
		const seen = { older: 0, owners: [], off: 0, offFor: 0 };
		window.__pane = seen;
		let offSince;
		const look = () => {
			if (
				document
					.querySelector(".chat-stage")
					?.textContent?.includes("older chat")
			)
				seen.older++;
			const field = document.querySelector('[aria-label="Message Namzu"]');
			const owner = field ? field.getAttribute("data-draft-owner") : "none";
			if (seen.owners.at(-1) !== owner) seen.owners.push(owner);
			if (!field || field.disabled || document.activeElement !== field) {
				seen.off++;
				offSince ??= performance.now();
				seen.offFor = Math.max(seen.offFor, performance.now() - offSince);
			} else offSince = undefined;
			requestAnimationFrame(look);
		};
		look();
	});

/** A project with an older conversation, after a start at which its engine waits for `go`. */
const flow = (name, setting, home, body) =>
	test(name, { timeout: 300_000 }, async () => {
		const w = await createWorld({
			answerHistory: true,
			tabs: "hidden",
			rules: [
				{ match: /older chat/, steps: [{ text: "Older answer." }] },
				{ match: /first words/, steps: [{ text: "First answer." }] },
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
			await w.page
				.getByRole("button", { name: "New project", exact: true })
				.first()
				.click();
			await w.page.getByLabel("Project name").fill("Garden");
			await w.page.getByRole("button", { name: "Create project" }).click();
			await expect(
				w.page.locator("[data-project-group]").first(),
			).toContainText("Garden", { timeout: T });
			await expect(box(w)).toHaveAttribute(
				"data-draft-owner",
				/^(?!project:)/,
				{ timeout: T },
			);
			await w.page
				.getByRole("button", { name: "New conversation", exact: true })
				.first()
				.click();
			await expect(w.page.locator("[data-composer-home]")).toBeVisible({
				timeout: T,
			});
			await expect(box(w)).toBeEnabled({ timeout: T });
			await send(w, "older chat");
			await expect(
				w.page.getByText("Older answer.", { exact: true }),
			).toBeVisible({ timeout: T });
			await expect(
				w.page.getByRole("button", { name: "Stop reply" }),
			).toHaveCount(0, { timeout: T });
			if (home)
				await w.page.evaluate(() =>
					window.namzu.setSettings({ startup: "home" }),
				);

			mkdirSync(gate(w, ""), { recursive: true });
			writeFileSync(gate(w, "files.connect.hold"), "");
			w.env = { ...w.env, NAMZU_E2E_GATE_DIR: gate(w, "") };
			await relaunch(w);
			if (home)
				await expect(w.page.locator("[data-composer-home]")).toBeVisible({
					timeout: T,
				});
			else
				await expect(
					w.page.getByText("Older answer.", { exact: true }),
				).toBeVisible({ timeout: T });
			await expect
				.poll(() => existsSync(gate(w, "files.connect.held")), { timeout: T })
				.toBe(true);
			await body(w, () => rmSync(gate(w, "files.connect.hold")));
			assert.deepEqual(w.faults, []);
			failed = false;
		} finally {
			await dispose(w, { failed });
		}
	});

const pressName = (w) =>
	w.page
		.getByRole("button", { name: /^Open Garden/ })
		.first()
		.click();

const pressNew = (w) =>
	w.page.getByRole("button", { name: "New conversation" }).first().click();
/** What is pressed, and where: on the home screen, or with a conversation of the project in front. */
const STARTS = [
	["its name pressed on the home screen", true, pressName],
	["its name pressed in a conversation", false, pressName],
	["New conversation pressed in a conversation", false, pressNew],
];
const SETTINGS = [
	["with no chat of its own", OFF],
	["with its own chat", ON],
];

for (const [kind, setting] of SETTINGS)
	for (const [where, home, press] of STARTS)
		flow(
			`letters typed without a pause while a project ${kind} connects are all in the box it opens, ${where}`,
			setting,
			home,
			async (w, go) => {
				await press(w);
				await watchPane(w);
				let typed = "";
				const letter = async () => {
					const next = String.fromCharCode(97 + (typed.length % 26));
					typed += next;
					await w.page.keyboard.type(next);
				};
				while (typed.length < 20) await letter();
				go();
				// On until the box is the one of what the project opened, and a little further in that box.
				const arrived = () =>
					w.page.evaluate(() =>
						/^(?!project:|typed-ahead:|none)/.test(window.__pane.owners.at(-1)),
					);
				while (!(await arrived())) await letter();
				for (let more = 0; more < 20; more++) await letter();
				const pane = await w.page.evaluate(() => window.__pane);
				console.log(
					`the pane on the way: ${JSON.stringify(pane)}, ${typed.length} letters`,
				);
				await expect(box(w)).toBeEditable({ timeout: T });
				await expect(box(w)).toBeFocused({ timeout: T });
				await expect(box(w)).toHaveValue(typed);
				assert.equal(
					pane.older,
					0,
					"no older conversation is drawn on the way",
				);
				// A new conversation is made first: its box takes what was typed once it is there.
				if (press === pressName)
					assert.equal(pane.off, 0, "the box has the cursor in every frame");
			},
		);

for (const [kind, setting] of SETTINGS)
	for (const [where, home, press] of STARTS)
		flow(
			`Enter pressed while a project ${kind} connects goes in what it opens, ${where}`,
			setting,
			home,
			async (w, go) => {
				await press(w);
				await w.page.keyboard.type("first words");
				await w.page.keyboard.press("Enter");
				go();
				await expect(
					w.page.getByText("First answer.", { exact: true }),
				).toBeVisible({ timeout: T });
				await expect(
					w.page.getByText("Older answer.", { exact: true }),
				).toHaveCount(0);
				await expect(
					w.page.locator("[data-project-threads-panel]"),
				).toHaveCount(setting === ON && press === pressName ? 1 : 0);
				await expect(box(w)).toHaveValue("");
			},
		);
