// "Project overview and threads" was off at the last run, so a project's name pressed right after a start
// opens a new conversation while the settings are still being read. It works at once, and what was begun in
// it (a message, a command, words, a file) stays in front when the settings arrive, whatever they say.
// The settings, and the answers a step is about, are held until the flow lets them go. Scripted model, no paid call.
// Run: pnpm --filter @namzu/desktop build && node --test --test-concurrency=1 e2e/project-press-before-settings.test.mjs
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ALLOWED } from "./log-allowlist.mjs";
import { createWorld, dispose, expect, historySeenBy, launch, relaunch, send } from "./harness.mjs";

const T = 60000;
const HOLD = resolve(dirname(fileURLToPath(import.meta.url)), "hold-ready.cjs");
const OFF = "coordinator:\n  enabled: false\n";
const ON = "coordinator:\n  firstTurn: false\n";
const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });
const ownerOf = (w) => box(w).getAttribute("data-draft-owner");
const projectChat = (w) => w.page.locator("[data-project-threads-panel]");
const config = (w, text) => {
	mkdirSync(w.home, { recursive: true });
	writeFileSync(join(w.home, "config.yaml"), text);
};
/** The answers to one question of the window wait until `go`; `asked` waits until it has come so many times. */
async function holdAnswers(w, name) {
	await w.app.evaluate(({ ipcMain }, channel) => {
		const answer = ipcMain._invokeHandlers.get(channel);
		const held = { asked: 0 };
		const go = new Promise((done) => (held.go = done));
		globalThis.__heldAnswers = { ...globalThis.__heldAnswers, [channel]: held };
		ipcMain._invokeHandlers.set(channel, async (...args) => {
			held.asked++;
			await go;
			return answer(...args);
		});
	}, `namzu:${name}`);
	return {
		asked: (times = 1) => expect.poll(() => w.app.evaluate((_, channel) => globalThis.__heldAnswers[channel].asked, `namzu:${name}`), { timeout: T }).toBe(times),
		go: () => w.app.evaluate((_, channel) => globalThis.__heldAnswers[channel].go(), `namzu:${name}`),
	};
}
/** The window is told that a tab came to the front only at `go`; the move itself is answered as always. */
async function holdTabs(w) {
	await w.app.evaluate(({ BrowserWindow }) => {
		const go = new Promise((done) => (globalThis.__tabsGo = done));
		const { webContents } = BrowserWindow.getAllWindows()[0];
		const tell = webContents.send.bind(webContents);
		webContents.send = (channel, event, ...rest) => {
			if (channel === "namzu:event" && event?.kind === "workspace") void go.then(() => tell(channel, event, ...rest));
			else tell(channel, event, ...rest);
		};
	});
	return { go: () => w.app.evaluate(() => globalThis.__tabsGo()) };
}
/** The window has the settings, and has acted on them and on what it asked because of them. */
const settingsRead = (w) =>
	w.page.evaluate(async () => {
		await window.namzu.configSettings();
		for (let turn = 0; turn < 10; turn++) {
			await window.namzu.projects();
			await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
		}
	});
async function settingsArrive(w) {
	await w.app.evaluate(() => globalThis.__release("configSettings"));
	await settingsRead(w);
}
const sentWith = (w, words) => w.model.requests.filter((request) => historySeenBy(request, words).copies > 0).at(-1);

/** The engine's gate, named after the folder it runs in: a project made from its name alone has `files`. */
const gate = (w, name) => join(w.root, "gates", name);
/**
 * A project whose name is pressed before the settings are read, with its last conversation in front after
 * the start, or with none (`home`); `connecting` holds the project's engine back until the flow lets it go.
 */
function flow(name, body, { setting = OFF, home = false, connecting = false, draft = "", tabs = "hidden", allow } = {}) {
	test(name, { timeout: 300_000 }, async () => {
		const w = await createWorld({
			answerHistory: true,
			mainPreload: HOLD,
			tabs,
			rules: [
				{ match: /older chat/, steps: [{ text: "Older answer." }] },
				{ match: /first words/, steps: [{ text: "First answer." }] },
				{ match: /second words/, steps: [{ text: "Second answer." }] },
			],
			seed: (world) => config(world, OFF),
			env: { NAMZU_NETWORK: "off" },
		});
		let failed = true;
		try {
			await launch(w);
			// Read once, so that the next start remembers that projects have no chat.
			await settingsRead(w);
			await w.page.getByRole("button", { name: "New project", exact: true }).first().click();
			await w.page.getByLabel("Project name").fill("Garden");
			await w.page.getByRole("button", { name: "Create project" }).click();
			await expect(w.page.locator("[data-project-group]").first()).toContainText("Garden", { timeout: T });
			// The page the project opens with has a box too, which gives way to the conversation's own.
			await expect(box(w)).toHaveAttribute("data-draft-owner", /^(?!project:)/, { timeout: T });
			await expect(box(w)).toBeEnabled({ timeout: T });
			await send(w, "older chat");
			await expect(w.page.getByText("Older answer.", { exact: true })).toBeVisible({ timeout: T });
			await expect(w.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });

			if (draft) {
				await w.page.getByRole("button", { name: "New conversation" }).first().click();
				await opened(w);
				await w.page.keyboard.type(draft);
				const owner = await ownerOf(w);
				await expect.poll(() => w.page.evaluate((id) => window.namzu.draft(id), owner), { timeout: T }).toBe(draft);
			}

			config(w, setting);
			if (home) await w.page.evaluate(() => window.namzu.setSettings({ startup: "home" }));
			w.env = { ...w.env, NAMZU_E2E_HOLD_SETTINGS: "1" };
			if (connecting) {
				mkdirSync(gate(w, ""), { recursive: true });
				writeFileSync(gate(w, "files.connect.hold"), "");
				w.env = { ...w.env, NAMZU_E2E_GATE_DIR: gate(w, "") };
			}
			await relaunch(w);
			if (home) await expect(w.page.locator("[data-composer-home]")).toBeVisible({ timeout: T });
			else await expect(w.page.getByText("Older answer.", { exact: true })).toBeVisible({ timeout: T });
			if (connecting) await expect.poll(() => existsSync(gate(w, "files.connect.held")), { timeout: T }).toBe(true);
			else await expect(w.page.getByRole("button", { name: "Send message" })).toBeVisible({ timeout: T });
			await body(w);
			assert.deepEqual(w.faults, []);
			failed = false;
		} finally {
			await dispose(w, { failed, allow });
		}
	});
}
/** Enter once the box can send: any sooner it keeps the words and asks for another Enter. */
async function pressEnter(w) {
	await expect(w.page.getByRole("button", { name: "Send message" })).toBeEnabled({ timeout: T });
	await w.page.keyboard.press("Enter");
}
const pressName = (w) => w.page.getByRole("button", { name: /^Open Garden/ }).first().click();
/** The project's own new conversation is in front, and its box takes keys. */
async function opened(w) {
	await expect(w.page.getByText("Older answer.", { exact: true })).toHaveCount(0, { timeout: T });
	await expect(w.page.locator("[data-composer-home]")).toBeVisible({ timeout: T });
	await expect(box(w)).toHaveAttribute("data-draft-owner", /^(?!project:)/, { timeout: T });
	await expect(box(w)).toBeEditable({ timeout: T });
	await expect(box(w)).toBeFocused({ timeout: T });
}
/** The conversation the first words were sent in is in front, and what is written next goes to it. */
async function staysInFront(w) {
	await expect(w.page.getByText("First answer.", { exact: true })).toBeVisible({ timeout: T });
	await expect(projectChat(w)).toHaveCount(0);
	const made = await ownerOf(w);
	assert.doesNotMatch(made, /^project:/);
	await expect(box(w)).toBeEditable({ timeout: T });
	await box(w).focus();
	await w.page.keyboard.type("second words");
	await pressEnter(w);
	await expect(w.page.getByText("Second answer.", { exact: true })).toBeVisible({ timeout: T });
	await expect(w.page.getByText("First answer.", { exact: true })).toBeVisible();
	assert.equal(await ownerOf(w), made);
	assert.equal(historySeenBy(sentWith(w, "second words"), "first words").copies, 1);
}

for (const [state, setting] of [["off", OFF], ["on", ON]])
	flow(`a message sent in a project just opened stays in front when the settings arrive and say ${state}`, async (w) => {
		await pressName(w);
		await opened(w);
		await w.page.keyboard.type("first words");
		await pressEnter(w);
		await expect(w.page.getByText("First answer.", { exact: true })).toBeVisible({ timeout: T });
		await settingsArrive(w);
		await staysInFront(w);
	}, { setting, home: true });

flow("Enter typed ahead of a project's box goes, and its conversation stays in front when the settings arrive", async (w) => {
	const made = await holdAnswers(w, "newConversation");
	await pressName(w);
	await made.asked();
	await w.page.keyboard.type("first words");
	await w.page.keyboard.press("Enter");
	await made.go();
	await expect(w.page.getByText("First answer.", { exact: true })).toBeVisible({ timeout: T });
	await settingsArrive(w);
	await staysInFront(w);
});

flow("words written in a project just opened stay with their box when it turns out to have a chat", async (w) => {
	await pressName(w);
	await opened(w);
	const front = await ownerOf(w);
	await w.page.keyboard.type("first words");
	// Nor is the chat made behind it, which the list would then show.
	const chat = await holdAnswers(w, "openOverview");
	await settingsArrive(w);
	await chat.asked(0);
	await chat.go();
	assert.equal(await ownerOf(w), front);
	await expect(box(w)).toHaveValue("first words");
	await pressEnter(w);
	await staysInFront(w);
}, { setting: ON });

flow("a message on its way in a project just opened is not left when it turns out to have a chat", async (w) => {
	await pressName(w);
	await opened(w);
	const sent = await holdAnswers(w, "send");
	await w.page.keyboard.type("first words");
	await pressEnter(w);
	await sent.asked();
	await settingsArrive(w);
	await sent.go();
	await staysInFront(w);
}, { setting: ON });

for (const [what, begin, still] of [
	[
		"a file added",
		async (w) => {
			writeFileSync(join(w.root, "extra.txt"), "extra");
			await w.app.evaluate((_electron, path) => {
				globalThis.__e2eDialog.open = [path];
			}, join(w.root, "extra.txt"));
			await w.page.getByRole("button", { name: "Add", exact: true }).click();
			await w.page.getByRole("menuitem", { name: /Add files or photos/ }).click();
		},
		(w) => w.page.locator("[title='extra.txt'], .attachment-name", { hasText: "extra" }).first(),
	],
	[
		"a command run",
		async (w) => {
			await w.page.keyboard.type("!echo in the garden");
			await pressEnter(w);
		},
		(w) => w.page.locator("[data-transcript-turn]").getByText("in the garden").first(),
	],
])
	flow(`${what} in a project just opened stays in front when it turns out to have a chat`, async (w) => {
		await pressName(w);
		await opened(w);
		const front = await ownerOf(w);
		await begin(w);
		await expect(still(w)).toBeVisible({ timeout: T });
		await settingsArrive(w);
		await expect(still(w)).toBeVisible();
		await expect(projectChat(w)).toHaveCount(0);
		assert.equal(await ownerOf(w), front);
	}, { setting: ON });

flow("a project that connects before the settings are read opens at once, and its message stays in front", async (w) => {
	await pressName(w);
	await expect(w.page.getByText("Opening…", { exact: true })).toBeVisible({ timeout: T });
	rmSync(gate(w, "files.connect.hold"));
	await opened(w);
	await w.page.keyboard.type("first words");
	await pressEnter(w);
	await expect(w.page.getByText("First answer.", { exact: true })).toBeVisible({ timeout: T });
	await settingsArrive(w);
	await staysInFront(w);
}, { setting: ON, home: true, connecting: true });

flow("a message sent while a project that just connected still makes its conversation stays in front", async (w) => {
	const made = await holdAnswers(w, "newConversation");
	await pressName(w);
	await expect(w.page.getByText("Opening…", { exact: true })).toBeVisible({ timeout: T });
	rmSync(gate(w, "files.connect.hold"));
	await made.asked();
	await expect(box(w)).toBeFocused({ timeout: T });
	await expect(w.page.getByRole("button", { name: "Send message" })).toBeVisible({ timeout: T });
	await w.page.keyboard.type("first words");
	await pressEnter(w);
	await made.asked(2);
	const tabs = await holdTabs(w);
	await made.go();
	await expect(w.page.getByText("First answer.", { exact: true })).toBeVisible({ timeout: T });
	await expect(box(w)).toHaveValue("");
	await tabs.go();
	await staysInFront(w);
	await settingsArrive(w);
	await expect(w.page.getByText("Second answer.", { exact: true })).toBeVisible();
}, { home: true, connecting: true });

flow("a project that just connected stays in front while its tab is still on its way there", async (w) => {
	await pressName(w);
	await expect(w.page.getByText("Opening…", { exact: true })).toBeVisible({ timeout: T });
	const tabs = await holdTabs(w);
	// Slowed, the window is more often between two drawings when the host's answer comes.
	const pace = await w.page.context().newCDPSession(w.page);
	await pace.send("Emulation.setCPUThrottlingRate", { rate: 10 });
	rmSync(gate(w, "files.connect.hold"));
	await expect(box(w)).toHaveAttribute("data-draft-owner", /^(?!project:)/, { timeout: T });
	await pace.send("Emulation.setCPUThrottlingRate", { rate: 1 });
	const made = await ownerOf(w);
	// The tab that was in front at the last run is not opened meanwhile, not even behind it.
	await w.page.evaluate(async () => {
		for (let turn = 0; turn < 10; turn++) {
			await window.namzu.projects();
			await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
		}
	});
	const asked = await w.app.evaluate(() => globalThis.__asked);
	assert.deepEqual(asked.filter((call) => call === "openConversation" || call === "firstRead"), []);
	await expect(w.page.getByText("Older answer.", { exact: true })).toHaveCount(0);
	assert.equal(await ownerOf(w), made);
	await tabs.go();
	await opened(w);
	assert.equal(await ownerOf(w), made);
	await w.page.keyboard.type("first words");
	await pressEnter(w);
	await staysInFront(w);
}, { home: true, connecting: true });

flow("a project just opened in which nothing was begun gives way to the chat it turns out to have", async (w) => {
	await pressName(w);
	await opened(w);
	await settingsArrive(w);
	await expect(projectChat(w)).toBeVisible({ timeout: T });
	await expect(box(w)).toBeEditable({ timeout: T });
	await expect(box(w)).toBeFocused({ timeout: T });
}, { setting: ON });

flow("a project that has only just connected goes back to its unsent draft, not to another new conversation", async (w) => {
	const listed = await holdAnswers(w, "conversations");
	await pressName(w);
	rmSync(gate(w, "files.connect.hold"));
	await listed.asked();
	// Meanwhile it is not known which conversations the project has: none is opened or made.
	await w.page.evaluate(async () => {
		for (let turn = 0; turn < 10; turn++) {
			await window.namzu.projects();
			await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
		}
	});
	await expect(box(w)).toHaveAttribute("data-draft-owner", /^project:/);
	await listed.go();
	await expect(box(w)).toHaveAttribute("data-draft-owner", /^(?!project:)/, { timeout: T });
	await expect(box(w)).toHaveValue("kept words", { timeout: T });
}, { home: true, connecting: true, draft: "kept words" });

const staysEmpty = async (w, front, where = box(w)) => {
	await settingsRead(w);
	await expect(projectChat(w)).toHaveCount(0);
	await expect(where).toHaveAttribute("data-draft-owner", front);
	await expect(w.page.getByRole("alert")).toHaveCount(0);
};
flow("a menu open in a project just opened keeps it in front when it turns out to have a chat", async (w) => {
	await pressName(w);
	await opened(w);
	const front = await ownerOf(w);
	await w.page.getByRole("button", { name: /^Model:/ }).click();
	await settingsArrive(w);
	await staysEmpty(w, front);
}, { setting: ON });

flow("another mode chosen in a project just opened keeps it in front when it turns out to have a chat", async (w) => {
	await pressName(w);
	await opened(w);
	const front = await ownerOf(w);
	await w.page.getByRole("button", { name: /^Permissions:/ }).click();
	await w.page.getByRole("menuitemradio", { name: /^Plan/ }).click();
	await expect(w.page.getByRole("menu")).toHaveCount(0, { timeout: T });
	await expect(w.page.getByRole("button", { name: /^Permissions: Plan/ })).toBeVisible({ timeout: T });
	await settingsArrive(w);
	await staysEmpty(w, front);
}, { setting: ON });

flow("New conversation pressed in a project just opened stays in front when the project turns out to have a chat", async (w) => {
	await pressName(w);
	await opened(w);
	const first = await ownerOf(w);
	const made = await holdAnswers(w, "newConversation");
	await w.page.getByRole("button", { name: "New conversation" }).first().click();
	await made.asked();
	await settingsArrive(w);
	await made.go();
	await expect(box(w)).not.toHaveAttribute("data-draft-owner", first, { timeout: T });
	await expect(box(w)).toBeEditable({ timeout: T });
	await staysEmpty(w, await ownerOf(w));
	await expect(w.page.locator("[data-composer-home]")).toBeVisible();
}, { setting: ON });

flow("a project just opened stays as it is, without an error, when the chat it should have cannot be made", async (w) => {
	await pressName(w);
	await opened(w);
	const front = await ownerOf(w);
	await w.app.evaluate(({ ipcMain }) => {
		globalThis.__chatAsked = 0;
		ipcMain._invokeHandlers.set("namzu:openOverview", async () => {
			globalThis.__chatAsked++;
			throw new Error("no chat now");
		});
	});
	await settingsArrive(w);
	await expect.poll(() => w.app.evaluate(() => globalThis.__chatAsked), { timeout: T }).toBe(1);
	await staysEmpty(w, front);
	await expect(box(w)).toBeFocused();
	await w.page.keyboard.type("first words");
	await pressEnter(w);
	await staysInFront(w);
}, { setting: ON, allow: [...ALLOWED, { source: "main", pattern: /Error occurred in handler for 'namzu:openOverview': Error: no chat now/, reason: "The flow refuses the project's chat itself." }] });

flow("a project just opened does not take the cursor from the pane written in when it turns out to have a chat", async (w) => {
	await pressName(w);
	await opened(w);
	const front = await ownerOf(w);
	await w.page.getByRole("button", { name: "New conversation tab" }).first().click({ button: "right" });
	await w.page.getByRole("menuitem", { name: "New conversation to the right" }).click();
	const boxOf = (n) => w.page.locator(".workspace-canvas-pane").nth(n).locator("textarea");
	await expect(boxOf(1)).toBeEditable({ timeout: T });
	await boxOf(1).click();
	await w.page.keyboard.type("one ");
	await settingsArrive(w);
	await w.page.keyboard.type("two");
	await staysEmpty(w, front, boxOf(0));
	await expect(boxOf(1)).toHaveValue("one two");
	await expect(boxOf(1)).toBeFocused();
}, { setting: ON, tabs: "shown" });

flow("the chat a project turns out to have leaves no tab behind for the empty conversation it opened on", async (w) => {
	const strip = w.page.getByRole("tablist", { name: "Conversation tabs" }).getByRole("tab");
	const before = await strip.count();
	await pressName(w);
	await opened(w);
	await expect(strip).toHaveCount(before + 1);
	await settingsArrive(w);
	await expect(projectChat(w)).toBeVisible({ timeout: T });
	await expect(strip).toHaveCount(before + 1, { timeout: T });
	await expect(strip.filter({ hasText: "New conversation" })).toHaveCount(0);
}, { setting: ON, tabs: "shown" });

flow("keys are free again when a project pressed behind a terminal turns out to have no chat to open", async (w) => {
	await settingsArrive(w);
	await w.page.getByRole("button", { name: "New terminal tab" }).click();
	await expect(w.page.locator("section.terminal-pane")).toBeVisible({ timeout: T });
	await w.app.evaluate(({ ipcMain }) => {
		globalThis.__chatAsked = 0;
		ipcMain._invokeHandlers.set("namzu:openOverview", async () => {
			globalThis.__chatAsked++;
			throw new Error("no chat now");
		});
	});
	await pressName(w);
	await expect.poll(() => w.app.evaluate(() => globalThis.__chatAsked), { timeout: T }).toBe(1);
	// What is pressed now has nowhere to go, and the button that was pressed has it.
	const taken = () =>
		w.page.evaluate(() => {
			const key = new KeyboardEvent("keydown", { key: "x", bubbles: true, cancelable: true });
			return !document.activeElement.dispatchEvent(key);
		});
	await expect.poll(taken, { timeout: 5000 }).toBe(false);
}, { setting: ON, tabs: "shown", allow: [...ALLOWED, { source: "main", pattern: /Error occurred in handler for 'namzu:openOverview': Error: no chat now/, reason: "The flow refuses the project's chat itself." }] });
