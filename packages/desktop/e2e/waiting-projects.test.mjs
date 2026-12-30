// What a person does with a project whose engine is still starting is done in that project, once it is
// there: actions on its remembered rows, New conversation, the project picker with files in the box, the
// project's settings, its pin and its removal. Nothing is refused and nothing goes to another project.
// Run: pnpm --filter @namzu/desktop build && node --test e2e/waiting-projects.test.mjs
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { addExistingFolder, addFolderFromSearch, createWorld, dispose, expect, launch, openProject, relaunch, send } from "./harness.mjs";

const T = 60000;
const HOLD = resolve(dirname(fileURLToPath(import.meta.url)), "hold-engines.cjs");
const NAMES = ["alpha", "beta", "gamma"];
const box = (w) => w.page.getByRole("textbox", { name: "Message Namzu" });
const row = (w, title) => w.page.locator("nav.conversations").getByRole("button", { name: title, exact: true });
const projectRow = (w, name) => w.page.locator(`#namzu-sidebar .project-row[aria-label="Open ${name}"]`);
const letConnect = (w, name) => w.app.evaluate((_electron, name) => globalThis.__letConnect(name), name);
const statuses = (w) =>
	w.page.evaluate(async () => Object.fromEntries((await window.namzu.projects()).map((item) => [item.name, item.status])));
/** The titles of the conversations a project lists. */
const listed = (w, name) =>
	w.page.evaluate(async (name) => {
		const project = (await window.namzu.projects()).find((item) => item.name === name);
		return project ? (await window.namzu.conversations(project.id)).map((item) => item.title) : [];
	}, name);
const projectMenu = async (w, name, item) => {
	await projectRow(w, name).click({ button: "right" });
	await w.page.getByRole("menuitem", { name: item }).click();
};

function flow(name, body, { tabs = "hidden" } = {}) {
	test(name, { timeout: 600000 }, async () => {
		const w = await createWorld({
			tabs,
			mainPreload: HOLD,
			rules: [
				...NAMES.map((name) => ({ match: new RegExp(`${name} chat`), steps: [{ text: `Reply ${name}.` }] })),
				{ match: /written while/, steps: [{ text: "Reply there." }] },
			],
		});
		let failed = true;
		try {
			await launch(w);
			for (const name of NAMES) {
				const folder = join(w.root, name);
				mkdirSync(join(folder, ".git"), { recursive: true });
				await addFolderFromSearch(w, folder);
				await expect(w.page.locator("[data-project-welcome]")).toContainText(`Welcome to ${name}.`, { timeout: T });
				await w.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
				await expect(w.page.locator("[data-composer-home]")).toBeVisible({ timeout: T });
				await send(w, `${name} chat`);
				await expect(w.page.getByText(`Reply ${name}.`, { exact: true })).toBeVisible({ timeout: T });
			}
			for (const name of NAMES) await expect(row(w, `${name} chat`)).toBeVisible({ timeout: T });
			await body(w);
			assert.deepEqual(w.faults, []);
			failed = false;
		} finally {
			await dispose(w, { failed });
		}
	});
}
/** A question to main waits: `__answer()` lets it through, and `__asked` counts those that came. */
const holdAnswer = (w, name) =>
	w.app.evaluate(({ ipcMain }, channel) => {
		const answer = ipcMain._invokeHandlers.get(channel);
		const held = new Promise((done) => {
			globalThis.__answer = done;
		});
		globalThis.__asked = 0;
		ipcMain._invokeHandlers.set(channel, async (...args) => {
			globalThis.__asked++;
			await held;
			return answer(...args);
		});
	}, `namzu:${name}`);
const asked = (w) => w.app.evaluate(() => globalThis.__asked);
const answer = (w) => w.app.evaluate(() => globalThis.__answer());
/** The pane has drawn, and has acted on, what it was told. */
const settled = async (w) => {
	for (let turn = 0; turn < 3; turn++)
		await w.page.evaluate(async () => {
			await window.namzu.projects();
			await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
		});
};
async function dropIn(w, name) {
	writeFileSync(join(w.root, name), name);
	await w.app.evaluate((_electron, path) => {
		globalThis.__e2eDialog.open = [path];
	}, join(w.root, name));
	await w.page.getByRole("button", { name: "Add", exact: true }).click();
	await w.page.getByRole("menuitem", { name: /Add files or photos/ }).click();
}
/** Starts again on the home screen, which has no conversation. */
async function startAtHome(w) {
	await w.page.evaluate(() => window.namzu.setSettings({ startup: "home" }));
	await relaunch(w);
	await expect(w.page.locator("[data-composer-home]")).toBeVisible({ timeout: T });
	await expect(box(w)).toHaveAttribute("data-draft-owner", /^project:/, { timeout: T });
}
/** Starts again: gamma is on screen and ready, alpha and beta stay connecting. */
async function startWaiting(w) {
	w.env = { ...w.env, NAMZU_E2E_HOLD_ENGINES: "alpha,beta" };
	await relaunch(w);
	await expect(w.page.getByText("Reply gamma.", { exact: true })).toBeVisible({ timeout: T });
	await expect
		.poll(() => w.app.evaluate(() => globalThis.__engines.map((engine) => engine.folder)).then((all) => all.map((folder) => basename(folder))), { timeout: T })
		.toEqual(expect.arrayContaining(["alpha", "beta"]));
	await expect.poll(() => statuses(w), { timeout: T }).toEqual({ alpha: "connecting", beta: "connecting", gamma: "ready" });
}

flow("two rows of waiting projects each get what was done to them", async (w) => {
	await startWaiting(w);
	await row(w, "alpha chat").click({ button: "right" });
	await w.page.getByRole("menuitem", { name: /^Pin/ }).click();
	await row(w, "beta chat").click({ button: "right" });
	await w.page.getByRole("menuitem", { name: /^Archive/ }).click();
	await letConnect(w, "beta");
	await expect(row(w, "beta chat")).toHaveCount(0, { timeout: T });
	await letConnect(w, "alpha");
	await expect.poll(async () => (await statuses(w)).alpha, { timeout: T }).toBe("ready");
	await expect
		.poll(
			() =>
				w.page.evaluate(async () => {
					const project = (await window.namzu.projects()).find((item) => item.name === "alpha");
					return (await window.namzu.conversations(project.id)).find((item) => item.title === "alpha chat")?.pinned;
				}),
			{ timeout: T },
		)
		.toBeTruthy();
	await expect(w.page.getByText("This conversation is no longer available.")).toHaveCount(0);
});

flow("New conversation in a waiting project is made in that project", async (w) => {
	await startWaiting(w);
	await projectRow(w, "alpha").click();
	await w.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
	await letConnect(w, "alpha");
	await expect(w.page.locator("[data-composer-home]")).toBeVisible({ timeout: T });
	await expect(w.page.locator(".composer-project-text").first()).toHaveText(/^alpha\b/, { timeout: T });
	await send(w, "written while it started");
	await expect(w.page.getByText("Reply there.", { exact: true })).toBeVisible({ timeout: T });
	// Its own chat, the one it had and this one.
	assert.equal((await listed(w, "alpha")).length, 3);
});

flow("a box with a file goes to a waiting project picked under it, and stays there", async (w) => {
	await startWaiting(w);
	await w.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
	await expect(w.page.locator("[data-composer-home]")).toBeVisible({ timeout: T });
	writeFileSync(join(w.root, "extra.txt"), "extra");
	await w.app.evaluate((_electron, path) => {
		globalThis.__e2eDialog.open = [path];
	}, join(w.root, "extra.txt"));
	await w.page.getByRole("button", { name: "Add", exact: true }).click();
	await w.page.getByRole("menuitem", { name: /Add files or photos/ }).click();
	const file = w.page.locator("[title='extra.txt'], .attachment-name", { hasText: "extra" }).first();
	await expect(file).toBeVisible({ timeout: T });
	await box(w).fill("written while it started");
	await w.page.locator(".composer-project-text").first().click();
	await w.page.getByRole("radio", { name: "alpha", exact: true }).click();
	await expect(w.page.locator(".composer-project-text").first()).toHaveText(/^alpha\b/, { timeout: T });
	await letConnect(w, "beta");
	await expect.poll(async () => (await statuses(w)).beta, { timeout: T }).toBe("ready");
	await expect(w.page.locator(".composer-project-text").first()).toHaveText(/^alpha\b/);
	await letConnect(w, "alpha");
	await expect(file).toBeVisible({ timeout: T });
	await expect(box(w)).toHaveValue("written while it started", { timeout: T });
	await expect(w.page.locator(".composer-project-text").first()).toHaveText(/^alpha\b/);
	await w.page.getByRole("button", { name: "Send message" }).click();
	await expect(w.page.getByText("Reply there.", { exact: true })).toBeVisible({ timeout: T });
	// Its own chat, the one it had and this one.
	assert.equal((await listed(w, "alpha")).length, 3);
});

flow("Enter in the box of a waiting project picked under it goes there by itself once it is there", async (w) => {
	await startWaiting(w);
	await w.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
	await expect(w.page.locator("[data-composer-home]")).toBeVisible({ timeout: T });
	await box(w).fill("written while");
	await w.page.locator(".composer-project-text").first().click();
	await w.page.getByRole("radio", { name: "alpha", exact: true }).click();
	await expect(w.page.locator(".composer-project-text").first()).toHaveText(/^alpha\b/, { timeout: T });
	await expect(box(w)).toHaveValue("written while", { timeout: T });
	await expect(box(w)).toBeEditable({ timeout: T });
	await box(w).fill("written while it started");
	await box(w).press("Enter");
	await letConnect(w, "alpha");
	await expect(w.page.getByText("Reply there.", { exact: true })).toBeVisible({ timeout: T });
	assert.equal((await listed(w, "alpha")).length, 3);
});

flow("a conversation pressed after New or a notice of a waiting project is the one that stays", async (w) => {
	const id = await w.page.evaluate(async () => {
		const project = (await window.namzu.projects()).find((item) => item.name === "alpha");
		return (await window.namzu.conversations(project.id)).find((item) => item.title === "alpha chat").id;
	});
	await startWaiting(w);
	await projectRow(w, "beta").click();
	await w.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
	await w.app.evaluate(({ BrowserWindow }, sessionId) => {
		BrowserWindow.getAllWindows()[0].webContents.send("namzu:event", { kind: "show-conversation", sessionId });
	}, id);
	await row(w, "gamma chat").click();
	await expect(w.page.getByText("Reply gamma.", { exact: true })).toBeVisible({ timeout: T });
	for (const name of ["beta", "alpha"]) {
		await letConnect(w, name);
		await expect.poll(async () => (await statuses(w))[name], { timeout: T }).toBe("ready");
		await expect.poll(async () => (await listed(w, name)).length, { timeout: T }).toBe(2);
	}
	await expect(w.page.getByText("Reply gamma.", { exact: true })).toBeVisible();
	await box(w).fill("written while here");
	await expect(w.page.getByRole("button", { name: "Send message" })).toBeEnabled({ timeout: T });
	await box(w).press("Enter");
	await expect(w.page.getByText("Reply there.", { exact: true })).toBeVisible({ timeout: T });
	await expect(w.page.getByText("Reply gamma.", { exact: true })).toBeVisible();
	assert.deepEqual([(await listed(w, "alpha")).length, (await listed(w, "beta")).length], [2, 2]);
});

flow("a waiting project shows its saved settings, is pinned at once and is removed when it is there", async (w) => {
	const brief = (dialog) => dialog.getByRole("textbox", { name: "What do you want to work on?" });
	const dialog = w.page.getByRole("dialog", { name: "Project settings" });
	await projectMenu(w, "alpha", "Edit");
	await expect(brief(dialog)).toBeEditable({ timeout: T });
	await brief(dialog).fill("Ship the thing");
	await dialog.getByRole("textbox", { name: "Project name" }).click();
	await w.page.keyboard.press("Escape");
	await expect(dialog).toHaveCount(0, { timeout: T });

	await startWaiting(w);
	const again = w.page.getByRole("dialog", { name: "Project settings" });
	await projectMenu(w, "alpha", "Edit");
	await expect(brief(again)).toHaveValue("Ship the thing", { timeout: T });
	// The models are the engine's to name: they come when it is there.
	const models = again.getByRole("button", { name: /^Default/ });
	await expect(models).toHaveCount(0);
	await letConnect(w, "alpha");
	await expect(models.first()).toBeVisible({ timeout: T });
	await w.page.keyboard.press("Escape");
	await expect(again).toHaveCount(0, { timeout: T });

	await projectMenu(w, "beta", /^Pin/);
	await expect(w.page.locator(".sidebar-project-pin")).toHaveCount(1, { timeout: T });
	await projectMenu(w, "beta", /^Remove project/);
	await w.page.getByRole("alertdialog").getByRole("button", { name: /^Remove/ }).click();
	await letConnect(w, "beta");
	await expect(projectRow(w, "beta")).toHaveCount(0, { timeout: T });
	assert.deepEqual(Object.keys(await statuses(w)).sort(), ["alpha", "gamma"]);
});

flow("a notice of a conversation in a waiting project opens it once the project is there", async (w) => {
	const id = await w.page.evaluate(async () => {
		const project = (await window.namzu.projects()).find((item) => item.name === "alpha");
		return (await window.namzu.conversations(project.id)).find((item) => item.title === "alpha chat").id;
	});
	await startWaiting(w);
	// As the click on a system notice says it to the window.
	await w.app.evaluate(({ BrowserWindow }, sessionId) => {
		BrowserWindow.getAllWindows()[0].webContents.send("namzu:event", { kind: "show-conversation", sessionId });
	}, id);
	await letConnect(w, "beta");
	await expect.poll(async () => (await statuses(w)).beta, { timeout: T }).toBe("ready");
	await expect(w.page.getByText("Reply gamma.", { exact: true })).toBeVisible();
	await letConnect(w, "alpha");
	await expect(w.page.getByText("Reply alpha.", { exact: true })).toBeVisible({ timeout: T });
	await expect(w.page.getByText("Reply gamma.", { exact: true })).toHaveCount(0);
});

flow("what is typed after a conversation of a waiting project is pressed is sent there", async (w) => {
	await startWaiting(w);
	await row(w, "alpha chat").click();
	await expect(w.page.getByText("Reply gamma.", { exact: true })).toBeVisible();
	await send(w, "written while it started");
	await settled(w);
	await expect(w.page.getByText("Reply there.", { exact: true })).toHaveCount(0);
	await letConnect(w, "alpha");
	await expect(w.page.getByText("Reply alpha.", { exact: true })).toBeVisible({ timeout: T });
	await expect(w.page.getByText("Reply there.", { exact: true })).toBeVisible({ timeout: T });
	await expect(box(w)).toHaveValue("");
	await row(w, "gamma chat").click();
	await expect(w.page.getByText("Reply gamma.", { exact: true })).toBeVisible({ timeout: T });
	await expect(w.page.getByText("Reply there.", { exact: true })).toHaveCount(0);
});

flow("with the Overview off a waiting project opens on a new conversation of its own", async (w) => {
	await w.page.evaluate(() => window.namzu.setConfigSetting({ path: "coordinator.enabled", value: false }));
	await expect(w.page.locator(".sidebar-overview-list")).toHaveCount(0, { timeout: T });
	await startWaiting(w);
	await projectRow(w, "alpha").click();
	await letConnect(w, "alpha");
	await expect.poll(async () => (await statuses(w)).alpha, { timeout: T }).toBe("ready");
	await expect(w.page.locator("[data-composer-home]")).toBeVisible({ timeout: T });
	await expect(w.page.locator(".composer-project-text").first()).toHaveText(/^alpha\b/, { timeout: T });
	await expect(w.page.locator("[data-project-welcome]")).toHaveCount(0);
	await send(w, "written while it started");
	await expect(w.page.getByText("Reply there.", { exact: true })).toBeVisible({ timeout: T });
	await expect(w.page.getByText("Reply gamma.", { exact: true })).toHaveCount(0);
});

flow("a Quick Entry message sent in a waiting project goes there, whatever is opened meanwhile", async (w) => {
	await startWaiting(w);
	await projectRow(w, "alpha").click();
	await expect(w.page.getByText("Reply gamma.", { exact: true })).toHaveCount(0, { timeout: T });
	// As the box sends it where no project was named yet; two, the second waiting behind the first.
	await w.app.evaluate(({ BrowserWindow, ipcMain }) => {
		const take = ipcMain._invokeHandlers.get("namzu:takePendingEntries");
		let entries = [{ text: "written while one" }, { text: "written while two" }];
		ipcMain._invokeHandlers.set("namzu:takePendingEntries", async (...args) => {
			const quickEntries = entries;
			entries = [];
			return { ...(await take(...args)), quickEntries };
		});
		BrowserWindow.getAllWindows()[0].webContents.send("namzu:event", { kind: "pending-entry" });
	});
	await settled(w);
	await row(w, "gamma chat").click();
	await expect(w.page.getByText("Reply gamma.", { exact: true })).toBeVisible({ timeout: T });
	await settled(w);
	assert.equal((await listed(w, "gamma")).length, 2);
	await letConnect(w, "alpha");
	await expect.poll(async () => (await statuses(w)).alpha, { timeout: T }).toBe("ready");
	const sent = async (name) => (await listed(w, name)).filter((title) => /written while/.test(title)).length;
	await expect.poll(() => sent("alpha"), { timeout: T }).toBe(2);
	assert.equal((await listed(w, "gamma")).length, 2);
});

flow("New in a project just added, still connecting, stays a new conversation once it is there", async (w) => {
	w.env = { ...w.env, NAMZU_E2E_HOLD_ENGINES: "delta" };
	await startAtHome(w);
	const folder = join(w.root, "delta");
	mkdirSync(join(folder, ".git"), { recursive: true });
	await w.page.locator(".composer-project-text").first().click();
	await addExistingFolder(w, folder);
	await expect(w.page.locator(".composer-project-text").first()).toHaveText(/^delta\b/, { timeout: T });
	await expect.poll(async () => (await statuses(w)).delta, { timeout: T }).toBe("connecting");
	await w.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
	await letConnect(w, "delta");
	await expect.poll(async () => (await statuses(w)).delta, { timeout: T }).toBe("ready");
	await settled(w);
	await send(w, "written while it started");
	await expect(w.page.getByText("Reply there.", { exact: true })).toBeVisible({ timeout: T });
	await expect(w.page.locator("[data-project-welcome]")).toHaveCount(0);
	assert.deepEqual((await listed(w, "delta")).filter((title) => /written while/.test(title)).length, 1);
});

flow("several rows of waiting projects are pinned together, and two moves ask one after the other", async (w) => {
	await startWaiting(w);
	const pinned = async () => {
		const found = [];
		for (const name of NAMES)
			found.push(
				...(await w.page.evaluate(async (name) => {
					const project = (await window.namzu.projects()).find((item) => item.name === name);
					// One still connecting lists nothing.
					return (await window.namzu.conversations(project.id).catch(() => [])).filter((item) => item.pinned).map((item) => item.title);
				}, name)),
			);
		return found;
	};
	// From the conversation on screen to this row: all three.
	await row(w, "alpha chat").click({ modifiers: ["Shift"] });
	const bar = w.page.getByRole("group", { name: "Selected conversations" });
	await expect(bar.getByText("3 selected")).toBeVisible();
	await bar.getByRole("button", { name: "Pin", exact: true }).click();
	await expect(bar).toHaveCount(0, { timeout: T });
	await expect.poll(pinned, { timeout: T }).toEqual(["gamma chat"]);
	for (const name of ["alpha", "beta"]) {
		await row(w, `${name} chat`).click({ button: "right" });
		await w.page.getByRole("menuitem", { name: "Move to project…" }).click();
	}
	const dialog = w.page.getByRole("dialog", { name: "Move to project" });
	await letConnect(w, "alpha");
	await expect(dialog.getByText(/This conversation is in alpha\./)).toBeVisible({ timeout: T });
	await letConnect(w, "beta");
	await expect.poll(pinned, { timeout: T }).toEqual(["alpha chat", "beta chat", "gamma chat"]);
	await expect(dialog.getByText(/This conversation is in alpha\./)).toBeVisible();
	await w.page.keyboard.press("Escape");
	await expect(dialog.getByText(/This conversation is in beta\./)).toBeVisible({ timeout: T });
	await w.page.keyboard.press("Escape");
	await expect(dialog).toHaveCount(0, { timeout: T });
	await expect(w.page.getByText(/could not be|no longer available/)).toHaveCount(0);
});

flow("words written in a box the person went back to are not taken to the project picked before", async (w) => {
	await startWaiting(w);
	await w.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
	await expect(w.page.locator("[data-composer-home]")).toBeVisible({ timeout: T });
	const place = w.page.locator(".composer-project-text").first();
	// The box of a place with no conversation yet, which going back leads to.
	await place.click();
	await w.page.getByRole("radio", { name: "beta", exact: true }).click();
	await expect(place).toHaveText(/^beta\b/, { timeout: T });
	await letConnect(w, "beta");
	await expect.poll(async () => (await statuses(w)).beta, { timeout: T }).toBe("ready");
	await dropIn(w, "extra.txt");
	const file = w.page.locator("[title='extra.txt'], .attachment-name", { hasText: "extra" }).first();
	await expect(file).toBeVisible({ timeout: T });
	await box(w).fill("written while");
	await place.click();
	await w.page.getByRole("radio", { name: "alpha", exact: true }).click();
	await expect(place).toHaveText(/^alpha\b/, { timeout: T });
	await w.page.getByRole("button", { name: "Go back" }).click();
	await expect(place).toHaveText(/^beta\b/, { timeout: T });
	await expect(file).toBeVisible({ timeout: T });
	await box(w).fill("written while back");
	await letConnect(w, "alpha");
	await expect.poll(async () => (await statuses(w)).alpha, { timeout: T }).toBe("ready");
	await w.page.getByRole("button", { name: "Go forward" }).click();
	await expect(place).toHaveText(/^alpha\b/, { timeout: T });
	// A folder chooser that is closed without a choice.
	await w.app.evaluate(() => {
		globalThis.__e2eDialog.open = [];
	});
	await place.click();
	await w.page.getByRole("button", { name: "Use an existing folder", exact: true }).first().click();
	await settled(w);
	await w.page.getByRole("button", { name: "Go back" }).click();
	await expect(place).toHaveText(/^beta\b/, { timeout: T });
	await expect(box(w)).toHaveValue("written while back", { timeout: T });
	await expect(file).toBeVisible({ timeout: T });
});

flow("a run that opens late does not take the pane from what was pressed after it", async (w) => {
	const all = await w.page.evaluate(async () => {
		const [project] = (await window.namzu.projects()).filter((item) => item.name === "alpha");
		return { project, conversation: (await window.namzu.conversations(project.id)).find((item) => item.title === "alpha chat") };
	});
	await startAtHome(w);
	for (const name of NAMES) await expect.poll(async () => (await statuses(w))[name], { timeout: T }).toBe("ready");
	await holdAnswer(w, "openScheduledRun");
	// What main finds, once it is let through.
	await w.app.evaluate(({ ipcMain }, found) => {
		const held = ipcMain._invokeHandlers.get("namzu:openScheduledRun");
		ipcMain._invokeHandlers.set("namzu:openScheduledRun", async (...args) => {
			await held(...args).catch(() => undefined);
			globalThis.__told = (globalThis.__told ?? 0) + 1;
			return { kind: "opened", ...found };
		});
	}, all);
	const notice = () =>
		w.app.evaluate(({ BrowserWindow }) => {
			BrowserWindow.getAllWindows()[0].webContents.send("namzu:event", { kind: "show-conversation", sessionId: "a-run" });
		});
	await notice();
	await expect.poll(() => asked(w), { timeout: T }).toBe(1);
	// The empty new conversation is in front already: pressing New keeps it there.
	await w.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
	await answer(w);
	await expect.poll(() => w.app.evaluate(() => globalThis.__told), { timeout: T }).toBe(1);
	await settled(w);
	await expect(w.page.locator("[data-composer-home]")).toBeVisible();
	await expect(w.page.getByText("Reply alpha.", { exact: true })).toHaveCount(0);
	// Pressed again with nothing after it, it opens.
	await notice();
	await expect(w.page.getByText("Reply alpha.", { exact: true })).toBeVisible({ timeout: T });
});

flow(
	"a conversation beside this one waits for its project alone, and each change of its settings asks",
	async (w) => {
		const hooks = (command) =>
			writeFileSync(
				join(w.root, "alpha", "namzu.config.json"),
				JSON.stringify({ hooks: { pre_tool_use: [{ command }] } }),
			);
		hooks("echo one");
		await startWaiting(w);
		await projectRow(w, "alpha").click();
		await w.page.getByRole("button", { name: "More ways to add a tab" }).first().click();
		await w.page.getByRole("menuitem", { name: "New conversation to the right" }).click();
		await letConnect(w, "alpha");
		const dialog = w.page.getByRole("dialog").filter({ hasText: "hooks added" });
		await expect(dialog).toBeVisible({ timeout: T });
		await settled(w);
		assert.equal((await listed(w, "gamma")).length, 2);
		assert.equal((await w.page.evaluate(() => window.namzu.workspace())).layout.windows[0].root.kind, "group");

		// Trusted as it is, and changed once more in the same place: that is asked about too.
		// What changed first, then the folder with what it starts now.
		const trust = async (asking) => {
			await asking.filter({ hasText: "Trust it again only if" }).getByRole("button", { name: /^Trust/ }).click();
			await asking.filter({ hasText: "Only continue if you trust" }).getByRole("button", { name: /^Trust/ }).click({ timeout: T });
			await expect(asking).toHaveCount(0, { timeout: T });
		};
		await trust(dialog);
		for (const command of ["echo two", "echo three"]) {
			hooks(command);
			const again = w.page.getByRole("dialog").filter({ hasText: "hooks changed" });
			await expect(async () => {
				if (!(await again.isVisible())) await w.page.getByRole("button", { name: "New conversation", exact: true }).first().click({ timeout: 2000 });
				await expect(again).toBeVisible({ timeout: 5000 });
			}).toPass({ timeout: T });
			await trust(again);
		}
	},
	{ tabs: "shown" },
);

flow(
	"a conversation pressed before its project is there opens also when a tab was closing at that moment",
	async (w) => {
		await startWaiting(w);
		await row(w, "alpha chat").click();
		await w.app.evaluate(({ ipcMain }) => {
			const act = ipcMain._invokeHandlers.get("namzu:workspaceAction");
			const held = new Promise((done) => {
				globalThis.__letClose = done;
			});
			ipcMain._invokeHandlers.set("namzu:workspaceAction", async (event, action, ...rest) => {
				if (action?.kind === "close") {
					globalThis.__closing = true;
					await held;
				}
				return act(event, action, ...rest);
			});
		});
		const tab = w.page.locator(".conversation-tab", { hasText: "beta chat" });
		await tab.hover();
		await tab.getByRole("button", { name: /^Close/ }).click();
		await expect.poll(() => w.app.evaluate(() => globalThis.__closing), { timeout: T }).toBe(true);
		await letConnect(w, "alpha");
		await expect.poll(async () => (await statuses(w)).alpha, { timeout: T }).toBe("ready");
		await expect.poll(async () => (await listed(w, "alpha")).length, { timeout: T }).toBe(2);
		await settled(w);
		await w.app.evaluate(() => globalThis.__letClose());
		await expect(tab).toHaveCount(0, { timeout: T });
		await expect(w.page.getByText("Reply alpha.", { exact: true })).toBeVisible({ timeout: T });
	},
	{ tabs: "shown" },
);

flow("project settings take no change before what was saved has been read", async (w) => {
	const dialog = w.page.getByRole("dialog", { name: "Project settings" });
	const name = dialog.getByRole("textbox", { name: "Project name" });
	await holdAnswer(w, "projects");
	await projectMenu(w, "alpha", "Edit");
	await expect.poll(() => asked(w), { timeout: T }).toBeGreaterThan(0);
	await expect(name).toBeVisible({ timeout: T });
	await expect(name).not.toBeEditable();
	await answer(w);
	await expect(name).toHaveValue("alpha", { timeout: T });
	await expect(name).toBeEditable();
	await w.page.keyboard.press("Escape");
	await expect(dialog).toHaveCount(0, { timeout: T });
	await holdAnswer(w, "projectSettings");
	await projectMenu(w, "alpha", "Edit");
	await expect.poll(() => asked(w), { timeout: T }).toBeGreaterThan(0);
	const archive = dialog.getByRole("button", { name: "Archive", exact: true });
	const icon = dialog.getByRole("button", { name: "Project icon" });
	await expect(archive).toBeDisabled({ timeout: T });
	await expect(icon).toBeDisabled();
	await answer(w);
	await expect(archive).toBeEnabled({ timeout: T });
	await expect(icon).toBeEnabled();
	await w.page.keyboard.press("Escape");
});

test("a Pal's conversation has the Pal's own box before the Pals have been read", { timeout: 300000 }, async () => {
	const w = await createWorld({ mainPreload: HOLD, rules: [{ match: /./, steps: [{ text: "an answer" }] }] });
	let failed = true;
	try {
		const { page } = await launch(w);
		await openProject(w);
		const dialog = page.getByRole("dialog", { name: "Customize your Pal" });
		await expect(async () => {
			await page.getByRole("button", { name: "Create your first Pal" }).click({ timeout: 2000 });
			await expect(page.getByRole("region", { name: "Meet your Pal" })).toBeVisible({ timeout: 2000 });
		}).toPass({ timeout: T });
		await expect(async () => {
			if (await dialog.isVisible()) return;
			await page.getByRole("button", { name: "Customize your Pal" }).last().click({ timeout: 2000 });
			await expect(dialog).toBeVisible({ timeout: 2000 });
		}).toPass({ timeout: T });
		await dialog.getByRole("textbox", { name: "Pal name" }).fill("Kiro");
		await dialog.getByRole("textbox", { name: "Pal name" }).press("Enter");
		await expect(page.getByRole("tab", { name: "Kiro" })).toBeVisible({ timeout: T });
		await send(w, "hello Kiro");
		await expect(page.getByText("an answer", { exact: true })).toBeVisible({ timeout: T });

		// The app's own engine, which reads the Pals, is the one that waits.
		w.env = { ...w.env, NAMZU_E2E_HOLD_ENGINES: "userdata" };
		await relaunch(w);
		await expect(w.page.getByText("an answer", { exact: true })).toBeVisible({ timeout: T });
		await expect(box(w)).toBeEditable({ timeout: T });
		await expect(w.page.getByRole("button", { name: /^Model:/ })).toHaveCount(0);
		await box(w).fill("hello again");
		await expect(w.page.getByRole("button", { name: "Send message" })).toBeDisabled();
		await letConnect(w, "userdata");
		await expect(w.page.getByRole("button", { name: "Send message" })).toBeEnabled({ timeout: T });
		await w.page.getByRole("button", { name: "Send message" }).click();
		await expect(w.page.getByText("an answer", { exact: true })).toHaveCount(2, { timeout: T });

		// A Pal pressed before the Pals are read, and then New on the home screen: that stays in front.
		w.env = { ...w.env, NAMZU_E2E_HOLD_ENGINES: "userdata" };
		await startAtHome(w);
		const pal = w.page.locator("#namzu-sidebar").getByRole("button", { name: /^(Open )?Kiro/ }).first();
		await pal.click();
		await w.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await letConnect(w, "userdata");
		await expect.poll(() => w.page.evaluate(async () => (await window.namzu.pals()).length), { timeout: T }).toBe(1);
		await settled(w);
		await expect(w.page.locator("[data-composer-home]")).toBeVisible();
		await expect(w.page.getByText("an answer", { exact: true })).toHaveCount(0);
		await pal.click();
		await expect(w.page.getByText("an answer", { exact: true })).toHaveCount(2, { timeout: T });
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed });
	}
});
