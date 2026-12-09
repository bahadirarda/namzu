// The Context tab of a project made without a folder, in the real Electron app, the real CLI host and the
// scripted model: its own files (upload files and a folder through a stubbed dialog, drop a file, name
// search, rename, delete to the trash, open and show), the Instructions card (no file name, edit, save), the
// storage line, and all of it still there after a restart. A folder project's Context stays as it was
// (project-threads.test.mjs).
// Pictures (opt in): PROJECT_FILES_SHOTS=<folder>.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/project-files.test.mjs
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, truncateSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { ALLOWED } from "./log-allowlist.mjs";
import { createWorld, dispose, expect, launch, picture, pictureDir, relaunch, repoRoot } from "./harness.mjs";

const T = 90_000;
const SHOTS = pictureDir(process.env.PROJECT_FILES_SHOTS, resolve(repoRoot, "research/project-files"));

const settled = (w) =>
	w.page.evaluate(async () => {
		const ending = document
			.getAnimations()
			.filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
		await Promise.all(ending.map((a) => a.finished.catch(() => undefined)));
		await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
	});
const shot = async (w, name) => {
	await settled(w);
	await picture(w.page, { path: join(SHOTS, `${name}.png`) });
};
async function resize(w, width, height) {
	await w.app.evaluate(
		({ BrowserWindow }, size) => {
			for (const win of BrowserWindow.getAllWindows()) win.setSize(size.width, size.height);
		},
		{ width, height },
	);
	await expect.poll(() => w.page.evaluate(() => window.innerWidth)).toBeLessThanOrEqual(width);
}
const records = (w) => JSON.parse(readFileSync(join(w.userData, "project-records.json"), "utf8"));

async function createFolderless(w, name) {
	await w.page.getByRole("button", { name: "New project", exact: true }).first().click();
	await expect(w.page.locator(".new-project-page")).toBeVisible({ timeout: T });
	await w.page.getByLabel("Project name").fill(name);
	await w.page.getByRole("button", { name: "Create project" }).click();
	await expect(w.page.locator("[data-project-group]").first()).toContainText(name, { timeout: T });
}

/** Files the stubbed dialogs hand over: one call of "Upload files", then one of "Upload folder". */
function seedUploads(w) {
	const base = join(w.root, "uploads");
	mkdirSync(join(base, "trip", "maps"), { recursive: true });
	writeFileSync(join(base, "report.txt"), "quarterly numbers\n");
	writeFileSync(join(base, "trip", "plan.md"), "pack light\n");
	writeFileSync(join(base, "trip", "maps", "route.txt"), "north\n");
	w.env = { NAMZU_NETWORK: "off", NAMZU_E2E_PROJECT_UPLOAD_PICK: JSON.stringify([[join(base, "report.txt")], [join(base, "trip")]]) };
}

/** A drop of files that carry no path on disk (as from another app): the window sees them as bytes. */
const dropFiles = (w, files) =>
	w.page.evaluate((list) => {
		const transfer = new DataTransfer();
		for (const [name, body] of list) transfer.items.add(new File([body], name, { type: "text/plain" }));
		const target = document.querySelector("[data-project-files]");
		for (const type of ["dragenter", "dragover", "drop"])
			target.dispatchEvent(new DragEvent(type, { dataTransfer: transfer, bubbles: true, cancelable: true }));
	}, files);

/** A layout audit of the Context tab: nothing scrolls sideways, nothing leaves the panel, nothing collapses or overlaps, no row is cut off, rows use the width. */
async function audit(w, label) {
	const problems = await w.page.evaluate(() => {
		const out = [];
		const wide = document.documentElement.scrollWidth - document.documentElement.clientWidth;
		if (wide > 0) out.push(`page scrolls sideways by ${wide}px`);
		const panel = document.querySelector("[data-project-threads-panel]");
		if (!panel) return ["no panel"];
		const pr = panel.getBoundingClientRect();
		if (pr.left < -1 || pr.right > window.innerWidth + 1) out.push(`panel leaves the window (${Math.round(pr.left)}..${Math.round(pr.right)} of ${window.innerWidth})`);
		const context = panel.querySelector("[data-project-files]");
		if (!context) return [...out, "no files tab"];
		const cr = context.getBoundingClientRect();
		const names = ".pf-row, .pf-drop, .context-card, .pf-storage, .pf-search, .pf-head, .pf-note";
		const shown = [...context.querySelectorAll(names)].filter((el) => getComputedStyle(el).display !== "none");
		for (const el of shown) {
			const r = el.getBoundingClientRect();
			const id = el.className.toString().split(" ")[0];
			if (r.width < 2 || r.height < 2) out.push(`${id} is collapsed`);
			if (r.left < pr.left - 1 || r.right > pr.right + 1) out.push(`${id} leaves the panel (${Math.round(r.left)}..${Math.round(r.right)} of ${Math.round(pr.left)}..${Math.round(pr.right)})`);
		}
		const scroller = context.querySelector(".pf-scroll");
		if (!scroller) return [...out, "no scroll area"];
		const blocks = [...scroller.children].filter((el) => !el.matches("[data-files-dropping]")).map((el) => ({ el, r: el.getBoundingClientRect() })).filter(({ r }) => r.height > 0);
		for (let i = 1; i < blocks.length; i++) {
			const a = blocks[i - 1].r;
			const b = blocks[i].r;
			if (b.top < a.bottom - 1) out.push(`${blocks[i].el.className.toString().split(" ")[0] || blocks[i].el.tagName} overlaps the block above it`);
		}
		for (const el of context.querySelectorAll(".pf-row-main, .pf-name-text, .context-card-title")) {
			const r = el.getBoundingClientRect();
			if (r.width === 0) continue;
			if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).textOverflow !== "ellipsis") out.push(`${(el.textContent || "").trim().slice(0, 30)} is cut off`);
		}
		for (const el of context.querySelectorAll(".pf-row")) {
			const r = el.getBoundingClientRect();
			if (r.width < (cr.width - 8) * 0.9) out.push(`a file row uses ${Math.round(r.width)} of ${Math.round(cr.width)}px`);
		}
		// The storage line is a footer below the scrolling content: it is in the panel, never over the content, and the content (not the panel) scrolls.
		const bottom = context.querySelector(".pf-storage");
		if (!bottom) return [...out, "no storage line"];
		const br = bottom.getBoundingClientRect();
		const sr = scroller.getBoundingClientRect();
		if (br.bottom > pr.bottom + 1) out.push("the storage line is below the panel");
		const card = scroller.querySelector(".context-card");
		if (card && Math.abs(card.getBoundingClientRect().right - br.right) > 1.5) out.push(`the storage line ends at ${Math.round(br.right)} but the cards at ${Math.round(card.getBoundingClientRect().right)}`);
		if (br.top < sr.bottom - 1) out.push(`the storage line (${Math.round(br.top)}) overlaps the content (to ${Math.round(sr.bottom)})`);
		for (const el of shown) {
			if (el === bottom) continue;
			const r = el.getBoundingClientRect();
			const clipped = r.bottom > sr.bottom + 1 || r.top < sr.top - 1;
			if (!clipped && r.bottom > br.top + 1 && r.top < br.bottom - 1 && r.right > br.left && r.left < br.right) out.push(`${el.className.toString().split(" ")[0]} is under the storage line`);
		}
		const body = panel.querySelector(".project-threads-body");
		if (body && body.scrollHeight > body.clientHeight + 1) out.push("the panel body scrolls instead of the content");
		return out;
	});
	assert.deepEqual(problems, [], `layout audit ${label}`);
}

/** Scrolls the content to its end and checks that the last control is whole, in view and clear of the storage line. */
async function lastControlClear(w, label) {
	const found = await w.page.evaluate(async () => {
		const scroller = document.querySelector("[data-project-files] .pf-scroll");
		scroller.scrollTop = scroller.scrollHeight;
		await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
		const controls = [...scroller.querySelectorAll("button, input, a, [role=button]")].filter((el) => {
			const r = el.getBoundingClientRect();
			return r.width > 0 && r.height > 0;
		});
		const last = controls.at(-1);
		if (!last) return { none: true };
		const l = last.getBoundingClientRect();
		const f = document.querySelector("[data-project-storage]").getBoundingClientRect();
		const s = scroller.getBoundingClientRect();
		return {
			text: (last.textContent || last.getAttribute("aria-label") || "").trim().slice(0, 40),
			hitsFooter: l.bottom > f.top && l.top < f.bottom && l.right > f.left && l.left < f.right,
			inView: l.top >= s.top - 1 && l.bottom <= s.bottom + 1,
			atEnd: scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1,
		};
	});
	assert.ok(!found.none, `${label}: a last control`);
	assert.equal(found.atEnd, true, `${label}: scrolled to the end`);
	assert.equal(found.hitsFooter, false, `${label}: the last control (${found.text}) is not under the storage line`);
	assert.equal(found.inView, true, `${label}: the last control (${found.text}) is fully in view`);
}

const contextTab = async (w) => {
	const panel = w.page.locator("[data-project-threads-panel]");
	// The panel stays beside the project's own chat: opening the project from its row shows both.
	await w.page.locator("[data-project-group]").first().getByRole("button", { name: /^Open / }).first().click();
	await expect(panel).toBeVisible({ timeout: T });
	await panel.getByRole("tab", { name: "Context" }).click();
	await expect(panel.locator("[data-project-files]")).toBeVisible({ timeout: T });
	return panel;
};

test("a project without a folder keeps its own files: upload, drop, search, rename, delete, instructions, storage, restart", { timeout: 600_000 }, async () => {
	const w = await createWorld({ answerHistory: true, tabs: "hidden", seed: seedUploads, rules: [{ match: /opening of the project chat of the project/, steps: [{ text: "Welcome to Atlas. Nothing here yet. What do you want to do?" }] }] });
	let failed = true;
	try {
		await launch(w);
		await resize(w, 1280, 800);
		await createFolderless(w, "Atlas");
		const record = records(w).projects[0];
		assert.equal(record.kind, "project");
		const filesFolder = record.filesFolder;
		const panel = await contextTab(w);
		const files = panel.locator("[data-project-files]");

		// Nothing yet: the drop zone says what files here are for, instructions are empty, storage reads zero.
		await expect(files.locator("[data-files-empty]")).toContainText("used in every thread", { timeout: T });
		await expect(files.locator("[data-files-empty]").getByRole("button", { name: "Upload files" })).toBeVisible();
		await expect(files.locator("[data-instructions-empty]")).toHaveText("Tell Namzu how to work in this project");
		await expect(files.locator("[data-storage-text]")).toHaveText(/^0 B used · .+ free$/, { timeout: T });
		assert.equal(await files.getByText("AGENTS.md").count(), 0, "no file name on the card");
		await shot(w, "context-empty-1280");
		await audit(w, "empty 1280");

		// The "+" menu has the three things; Upload files copies through the stubbed dialog.
		await files.getByRole("button", { name: "Add to the project files" }).click();
		const menu = w.page.locator("[data-files-add-menu]");
		await expect(menu.getByRole("menuitem", { name: "Upload files" })).toBeVisible();
		await expect(menu.getByRole("menuitem", { name: "Upload folder" })).toBeVisible();
		await expect(menu.getByRole("menuitem", { name: "New folder" })).toBeVisible();
		await shot(w, "context-menu-open-1280");
		await lastControlClear(w, "empty 1280");
		await w.page.keyboard.press("Escape");
		await resize(w, 760, 800);
		await settled(w);
		if (await panel.isVisible()) {
			await panel.getByRole("tab", { name: "Context" }).click();
			await shot(w, "context-empty-760");
			await audit(w, "empty 760");
			await lastControlClear(w, "empty 760");
			await files.getByRole("button", { name: "Add to the project files" }).click();
			await expect(w.page.locator("[data-files-add-menu]")).toBeVisible();
			await shot(w, "context-menu-open-760");
			await w.page.keyboard.press("Escape");
		}
		await resize(w, 1280, 800);
		await files.getByRole("button", { name: "Add to the project files" }).click();
		await menu.getByRole("menuitem", { name: "Upload files" }).click();
		await expect(files.locator("[data-file-path='report.txt']")).toBeVisible({ timeout: T });
		assert.equal(readFileSync(join(filesFolder, "report.txt"), "utf8"), "quarterly numbers\n");
		await expect(files.locator("[data-files-note]")).toContainText("Added report.txt.");
		await expect(files.locator("[data-storage-text]")).toHaveText(/^18 B used/, { timeout: T });

		// Upload folder copies the whole folder; it opens to show what is inside.
		await files.getByRole("button", { name: "Add to the project files" }).click();
		await w.page.locator("[data-files-add-menu]").getByRole("menuitem", { name: "Upload folder" }).click();
		await expect(files.locator("[data-file-path='trip']")).toBeVisible({ timeout: T });
		assert.equal(readFileSync(join(filesFolder, "trip", "maps", "route.txt"), "utf8"), "north\n");
		assert.equal(await files.locator("[data-file-path='trip/plan.md']").count(), 0, "a folder starts shut");
		await files.getByRole("button", { name: "trip, folder" }).click();
		await expect(files.locator("[data-file-path='trip/plan.md']")).toBeVisible();
		await expect(files.locator("[data-file-path='trip/maps']")).toBeVisible();

		// A drop of a file with no path (from another app) is copied too, and a taken name is said plainly.
		await dropFiles(w, [["notes.txt", "dropped notes\n"]]);
		await expect(files.locator("[data-file-path='notes.txt']")).toBeVisible({ timeout: T });
		assert.equal(readFileSync(join(filesFolder, "notes.txt"), "utf8"), "dropped notes\n");
		await dropFiles(w, [["notes.txt", "second\n"]]);
		await expect(files.locator("[data-files-note]")).toContainText("“notes.txt” already exists here.", { timeout: T });
		assert.equal(readFileSync(join(filesFolder, "notes.txt"), "utf8"), "dropped notes\n", "nothing was overwritten");

		// New folder, by name; an existing name is refused in words.
		await files.getByRole("button", { name: "Add to the project files" }).click();
		await w.page.locator("[data-files-add-menu]").getByRole("menuitem", { name: "New folder" }).click();
		await files.getByLabel("Folder name").fill("drafts");
		await files.getByLabel("Folder name").press("Enter");
		await expect(files.locator("[data-file-path='drafts']")).toBeVisible({ timeout: T });
		assert.ok(existsSync(join(filesFolder, "drafts")));
		await files.getByRole("button", { name: "Add to the project files" }).click();
		await w.page.locator("[data-files-add-menu]").getByRole("menuitem", { name: "New folder" }).click();
		await files.getByLabel("Folder name").fill("drafts");
		await files.getByLabel("Folder name").press("Enter");
		await expect(files.getByRole("alert")).toContainText("“drafts” already exists here.", { timeout: T });

		await shot(w, "context-files-1280");
		await audit(w, "with files 1280");
		await lastControlClear(w, "with files 1280");
		await shot(w, "context-files-1280-end");
		// A note about the last action goes away by itself.
		await expect(files.getByRole("alert")).toHaveCount(0, { timeout: 15_000 });

		// Search by name: only the matches, flat, with the folder they are in.
		await files.getByRole("searchbox", { name: "Search files" }).fill("PLAN");
		await expect(files.locator("[data-file-row]")).toHaveCount(1);
		await expect(files.locator("[data-file-path='trip/plan.md']")).toContainText("trip");
		await files.getByRole("searchbox", { name: "Search files" }).fill("zzz");
		await expect(files.locator("[data-files-no-match]")).toBeVisible();
		await files.getByRole("searchbox", { name: "Search files" }).fill("");
		await expect(files.locator("[data-file-path='report.txt']")).toBeVisible();

		// A row opens the file with the system, and its menu shows it in the folder.
		await w.app.evaluate(({ shell }) => {
			globalThis.__opened = [];
			shell.openPath = async (path) => {
				globalThis.__opened.push(["open", path]);
				return "";
			};
			shell.showItemInFolder = (path) => globalThis.__opened.push(["show", path]);
		});
		await files.getByRole("button", { name: "Open report.txt" }).click();
		await expect.poll(() => w.app.evaluate(() => globalThis.__opened.length), { timeout: T }).toBe(1);
		await files.getByRole("button", { name: "Actions for report.txt" }).click();
		await w.page.getByRole("menuitem", { name: "Show in folder" }).click();
		await expect.poll(() => w.app.evaluate(() => globalThis.__opened.map((entry) => entry.join(":"))), { timeout: T }).toEqual([
			`open:${join(filesFolder, "report.txt")}`,
			`show:${join(filesFolder, "report.txt")}`,
		]);

		// Rename in place; a taken name is refused.
		await files.getByRole("button", { name: "Actions for report.txt" }).click();
		await w.page.getByRole("menuitem", { name: "Rename" }).click();
		await files.getByLabel("New name for report.txt").fill("summary.txt");
		await files.getByLabel("New name for report.txt").press("Enter");
		await expect(files.locator("[data-file-path='summary.txt']")).toBeVisible({ timeout: T });
		assert.ok(existsSync(join(filesFolder, "summary.txt")) && !existsSync(join(filesFolder, "report.txt")));
		await files.getByRole("button", { name: "Actions for summary.txt" }).click();
		await w.page.getByRole("menuitem", { name: "Rename" }).click();
		await files.getByLabel("New name for summary.txt").fill("notes.txt");
		await files.getByLabel("New name for summary.txt").press("Enter");
		await expect(files.getByRole("alert")).toContainText("“notes.txt” already exists here.", { timeout: T });

		// Delete asks first and moves to the trash (stood in for here).
		const trash = join(w.root, "trash");
		mkdirSync(trash, { recursive: true });
		await w.app.evaluate(({ shell }, dir) => {
			const load = (name) => (process.getBuiltinModule ? process.getBuiltinModule(name) : require(name));
			const { renameSync } = load("node:fs");
			const { basename, join } = load("node:path");
			shell.trashItem = async (path) => renameSync(path, join(dir, basename(path)));
		}, trash);
		await files.getByRole("button", { name: "Actions for notes.txt" }).click();
		await w.page.getByRole("menuitem", { name: "Delete" }).click();
		const ask = w.page.getByRole("dialog");
		await expect(ask).toContainText("Move “notes.txt” to the trash?");
		await ask.getByRole("button", { name: "Cancel" }).click();
		assert.ok(existsSync(join(filesFolder, "notes.txt")), "cancel keeps it");
		await files.getByRole("button", { name: "Actions for notes.txt" }).click();
		await w.page.getByRole("menuitem", { name: "Delete" }).click();
		await w.page.getByRole("dialog").getByRole("button", { name: "Move to trash" }).click();
		await expect(files.locator("[data-file-path='notes.txt']")).toHaveCount(0, { timeout: T });
		assert.deepEqual(readdirSync(trash), ["notes.txt"]);

		// Instructions: no file name, edit and save; kept in the project's own AGENTS.md.
		await files.getByRole("button", { name: "Edit instructions" }).click();
		await files.getByLabel("Instructions text").fill("Answer in short sentences.\nKeep maps in the maps folder.");
		await expect(files.getByText("56 / 16,000")).toBeVisible();
		await shot(w, "context-instructions-edit-1280");
		await files.getByRole("button", { name: "Save", exact: true }).click();
		await expect(files.locator("[data-instructions-preview]")).toContainText("Answer in short sentences.", { timeout: T });
		assert.equal(readFileSync(join(filesFolder, "AGENTS.md"), "utf8"), "Answer in short sentences.\nKeep maps in the maps folder.\n");
		assert.equal(await files.locator("[data-file-path='AGENTS.md']").count(), 0, "the instructions file is a card, not a row");
		assert.equal(await files.getByText("AGENTS.md").count(), 0, "no file name on screen");
		await shot(w, "context-instructions-1280");
		await audit(w, "instructions 1280");

		// The storage line counts what is there (the maps, the plan, the instructions).
		await expect(files.locator("[data-storage-text]")).toHaveText(/^\d+ B used · .+ free$/, { timeout: T });

		// Narrow: the same tab keeps its layout.
		await resize(w, 760, 800);
		await settled(w);
		if (await panel.isVisible()) {
			await panel.getByRole("tab", { name: "Context" }).click();
			await audit(w, "files 760");
			await shot(w, "context-files-760");
			await lastControlClear(w, "files 760");
		}
		await resize(w, 1280, 800);

		// Many files: the list scrolls inside the tab, the footer stays in view, the last control is whole at the end.
		for (let i = 1; i <= 30; i++) writeFileSync(join(filesFolder, `many-${String(i).padStart(2, "0")}.txt`), `file ${i}\n`);
		await panel.getByRole("tab", { name: "Threads" }).click();
		await panel.getByRole("tab", { name: "Context" }).click();
		await expect(files.locator("[data-file-path='many-30.txt']")).toBeVisible({ timeout: T });
		await shot(w, "context-many-1280");
		await audit(w, "many 1280");
		await lastControlClear(w, "many 1280");
		await shot(w, "context-many-1280-end");
		await resize(w, 760, 800);
		await settled(w);
		if (await panel.isVisible()) {
			await panel.getByRole("tab", { name: "Context" }).click();
			await audit(w, "many 760");
			await lastControlClear(w, "many 760");
			await shot(w, "context-many-760-end");
		}
		await resize(w, 1280, 800);

		// After a restart the files, the instructions and the kind are all still there.
		await relaunch(w);
		await w.page.getByRole("button", { name: /^Open Atlas/ }).first().click();
		const again = await contextTab(w);
		await expect(again.locator("[data-file-path='trip']")).toBeVisible({ timeout: T });
		await expect(again.locator("[data-file-path='summary.txt']")).toBeVisible();
		await expect(again.locator("[data-instructions-preview]")).toContainText("Keep maps in the maps folder.", { timeout: T });
		assert.equal(records(w).projects[0].kind, "project");
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed, allow: ALLOWED });
	}
});

test("a large file asks before it is copied, and a name that escapes the project is refused", { timeout: 300_000 }, async () => {
	const w = await createWorld({
		answerHistory: true,
		tabs: "hidden",
		rules: [],
		seed: (world) => {
			const base = join(world.root, "uploads");
			mkdirSync(base, { recursive: true });
			// A sparse file just over the limit: it takes no disk and is never read.
			writeFileSync(join(base, "big.bin"), "");
			truncateSync(join(base, "big.bin"), 513 * 1024 * 1024);
			world.env = { NAMZU_NETWORK: "off", NAMZU_E2E_PROJECT_UPLOAD_PICK: JSON.stringify([[join(base, "big.bin")]]) };
		},
	});
	let failed = true;
	try {
		await launch(w);
		await createFolderless(w, "Heavy");
		const filesFolder = records(w).projects[0].filesFolder;
		const panel = await contextTab(w);
		const files = panel.locator("[data-project-files]");
		await files.getByRole("button", { name: "Add to the project files" }).click();
		await w.page.locator("[data-files-add-menu]").getByRole("menuitem", { name: "Upload files" }).click();
		const ask = w.page.getByRole("dialog");
		await expect(ask).toContainText("big.bin is 513 MB", { timeout: T });
		assert.equal(existsSync(join(filesFolder, "big.bin")), false, "nothing is copied before the answer");
		await ask.getByRole("button", { name: "Cancel" }).click();
		assert.equal(existsSync(join(filesFolder, "big.bin")), false);
		// The folder's name goes through the same checks as any: a slash is not a name.
		await files.getByRole("button", { name: "Add to the project files" }).click();
		await w.page.locator("[data-files-add-menu]").getByRole("menuitem", { name: "New folder" }).click();
		await files.getByLabel("Folder name").fill("../outside");
		await files.getByLabel("Folder name").press("Enter");
		await expect(files.getByRole("alert")).toContainText("cannot hold slashes", { timeout: T });
		assert.equal(existsSync(join(filesFolder, "..", "outside")), false);
		assert.deepEqual(w.faults, []);
		failed = false;
	} finally {
		await dispose(w, { failed, allow: ALLOWED });
	}
});
