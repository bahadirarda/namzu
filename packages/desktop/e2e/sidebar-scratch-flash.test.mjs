// A chat without a project works in a folder of its own, and that folder is never a project. On the
// next start the sidebar's first frames are drawn from what was saved, before any folder has been
// looked at; those frames must already list the chats only under Recents ("No project"), and no
// frame may list a chat folder (named like 2026-12-06-5b7949) as a project that is taken away later.
// The folders' connections wait on files the test deletes (see cli-entry.mjs), so the start stays in
// its first-frame state for as long as the test looks at it; every animation frame is recorded from
// before the first paint (sidebar-frame-probe.js). No step depends on how fast the machine is.
// Pictures: set NAMZU_E2E_SHOTS to a folder to keep the first frame.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/sidebar-scratch-flash.test.mjs
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, watch, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createWorld, dispose, expect, freezeApp, launch, openProject, relaunch, send } from "./harness.mjs";
import { ALLOWED } from "./log-allowlist.mjs";

const T = 60000;
const here = dirname(fileURLToPath(import.meta.url));
const NAME = /^\d{4}-\d{2}-\d{2}-[0-9a-f]{6}$/;
const TITLES = ["chat one", "chat two", "chat three"];

function instrument(world) {
	const renderer = join(freezeApp(world.root), "dist/renderer");
	cpSync(join(here, "sidebar-frame-probe.js"), join(renderer, "sidebar-frame-probe.js"));
	const index = join(renderer, "index.html");
	const html = readFileSync(index, "utf8");
	if (!html.includes("sidebar-frame-probe.js"))
		writeFileSync(index, html.replace("<title>", '<script src="./sidebar-frame-probe.js"></script><title>'));
}

/** Resolves when `predicate` holds for the folder; re-checked on every file-system event. */
function untilFiles(directory, predicate) {
	return new Promise((resolve) => {
		const check = () => {
			if (!predicate(readdirSync(directory))) return;
			watcher.close();
			resolve(true);
		};
		const watcher = watch(directory, check);
		check();
	});
}

test("a chat's own folder is never listed as a project, not even on the first frames of a start", {
	timeout: 600000,
}, async () => {
	const rules = TITLES.map((title) => ({ match: new RegExp(title), steps: [{ text: `Answer to ${title}.` }] }));
	const w = await createWorld({ rules });
	const gates = join(w.root, "gates");
	mkdirSync(gates, { recursive: true });
	instrument(w);
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		// Three chats without a project, each in a folder of its own.
		// A project's own chat has no project picker; a new conversation does.
		await w.page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await w.page.locator(".composer-project-text").first().click();
		await w.page.getByRole("button", { name: /Don’t work in a project/ }).click();
		await send(w, TITLES[0]);
		await expect(w.page.getByText(`Answer to ${TITLES[0]}.`, { exact: true })).toBeVisible({ timeout: T });
		for (const title of TITLES.slice(1)) {
			await w.page.getByRole("button", { name: "New conversation" }).first().click();
			await send(w, title);
			await expect(w.page.getByText(`Answer to ${title}.`, { exact: true })).toBeVisible({ timeout: T });
		}
		// Opening the next blank chat saves the list again, now with the third chat's folder in it.
		await w.page.getByRole("button", { name: "New conversation" }).first().click();
		const chatFolders = () => {
			try {
				return JSON.parse(readFileSync(join(w.userData, "projects.json"), "utf8")).filter((path) =>
					NAME.test(path.split("/").pop()),
				);
			} catch {
				return [];
			}
		};
		await expect.poll(() => chatFolders().length >= 3).toBe(true);
		const root = join(w.userData, "scratch");
		const folders = readdirSync(root).filter((name) => NAME.test(name));
		assert.ok(folders.length >= 3, "one folder for each of the three chats");
		await expect
			.poll(async () => (await w.page.evaluate(() => window.namzu.projects())).filter((p) => p.scratch).length >= 3)
			.toBe(true);
		const listed = await w.page.evaluate(async () => (await window.namzu.projects()).map((p) => ({ id: p.id, name: p.name, path: p.path, chat: Boolean(p.isChat) })));
		const real = listed.find((p) => !p.chat);
		assert.ok(real, "the one real project is listed");
		const chatIds = new Set(listed.filter((p) => p.chat).map((p) => p.id));
		assert.ok(chatIds.size >= 3);
		// Second start: every folder waits on its connection, so what is drawn is the first frame.
		await w.app.close();
		// Only the folders the list holds are reopened by the start (the blank chat's folder is not).
		const reopened = [
			...JSON.parse(readFileSync(join(w.userData, "projects.json"), "utf8")).map((path) => path.split("/").pop()),
		];
		w.env = { NAMZU_E2E_GATE_DIR: gates };
		for (const name of reopened) writeFileSync(join(gates, `${name}.connect.hold`), "");
		await relaunch(w);
		await w.page.waitForFunction(() => window.__sidebarFrames?.some((f) => Object.keys(f.rows).length > 0));
		await expect(w.page.locator("#namzu-sidebar")).toHaveAttribute("data-start-settled", "false");
		await w.page.waitForFunction(
			(count) => document.querySelectorAll('#namzu-sidebar [data-sidebar-key^="conversation:"]').length >= count,
			3,
			{ timeout: T },
		);
		const during = await w.page.evaluate(async () => (await window.namzu.projects()).map((p) => ({ id: p.id, name: p.name, chat: Boolean(p.isChat) })));
		assert.deepEqual(
			during.filter((p) => !p.chat).map((p) => p.name),
			["project"],
			"while the folders are still connecting, the only project is the real one",
		);
		const projectNames = await w.page.locator("[data-project-group]").evaluateAll((nodes) =>
			nodes.map((node) => node.textContent ?? ""),
		);
		for (const text of projectNames)
			assert.equal(NAME.test(text.trim()) || /\d{4}-\d{2}-\d{2}-[0-9a-f]{6}/.test(text), false, `no project row named like a chat folder: ${text}`);
		const shots = process.env.NAMZU_E2E_SHOTS;
		if (shots) {
			mkdirSync(shots, { recursive: true });
			await w.page.screenshot({ path: join(shots, "first-frame.png") });
		}

		// Let every folder answer; the start settles.
		for (const name of reopened) {
			await untilFiles(gates, (files) => files.includes(`${name}.connect.held`));
			rmSync(join(gates, `${name}.connect.hold`));
		}
		await expect(w.page.locator("#namzu-sidebar")).toHaveAttribute("data-start-settled", "true", { timeout: T });
		if (process.env.NAMZU_E2E_SHOTS) await w.page.screenshot({ path: join(process.env.NAMZU_E2E_SHOTS, "settled.png") });
		const all = await w.page.evaluate(() => window.__sidebarFrames);
		mkdirSync(w.shots, { recursive: true });
		writeFileSync(join(w.shots, "frames-scratch-flash.json"), JSON.stringify(all));
		const withRows = all.filter((frame) => Object.keys(frame.rows).length > 0);
		assert.ok(withRows.length > 0, "the sidebar drew rows");
		const projectKeys = new Set(withRows.flatMap((frame) => Object.keys(frame.rows).filter((k) => k.startsWith("project:"))));
		assert.deepEqual([...projectKeys], [`project:${real.id}`], "across every frame, the only project row is the real one");
		for (const id of chatIds) assert.equal(projectKeys.has(`project:${id}`), false);
		// Each chat is in Recents on the first frame that has rows, and stays there.
		const firstRows = withRows[0].rows;
		const conversationKeys = Object.keys(withRows.at(-1).rows).filter((k) => k.startsWith("conversation:"));
		assert.ok(conversationKeys.length >= 3, "the three chats are listed");
		for (const frame of withRows) {
			const inRecents = Object.entries(frame.rows).filter(([k, v]) => k.startsWith("conversation:") && v[1] === "recents");
			assert.ok(inRecents.length >= 3, `the three chats are under Recents on frame t=${frame.t}`);
		}
		assert.ok(Object.keys(firstRows).some((k) => k === "heading:recents"));
		for (const title of TITLES)
			await expect(w.page.locator("nav.conversations, #namzu-sidebar").getByText(title, { exact: true }).first()).toBeVisible();
		assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(w, { failed, allow: [...ALLOWED] });
	}
});
