// Right-click on a project: a second menu keeps the keyboard, a held press keeps its menu, a press
// outside only closes it, a right-click on a hover card is one on the row under it, a pointer that
// slips picks nothing, every place a project is listed has the menu, and the keyboard is left
// somewhere after each item and stays in what the item opened. Scripted model, scratch home,
// no network.
// Pictures: PROJECT_RIGHT_CLICK_SHOTS=<folder> writes the menus there, dark and light.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/project-right-click.test.mjs
import assert from "node:assert/strict";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import {
	addFolderFromSearch,
	createWorld,
	dispose,
	expect,
	launch,
	openProjectHome,
	relaunch,
	send,
} from "./harness.mjs";
import { ALLOWED } from "./log-allowlist.mjs";

const T = 60000;
const CHATS = [{ match: /./, steps: [{ text: "Noted." }] }];
const SHOTS = process.env.PROJECT_RIGHT_CLICK_SHOTS;

async function snap(w, name) {
	if (!SHOTS) return;
	mkdirSync(SHOTS, { recursive: true });
	for (const scheme of ["dark", "light"]) {
		await appearance(w, scheme);
		await w.page.screenshot({
			path: join(SHOTS, `${name}-${scheme}.png`),
			animations: "disabled",
		});
	}
	await appearance(w, "dark");
}

/** The app's own appearance setting, as its settings page writes it. */
async function appearance(w, scheme) {
	await w.page.evaluate((value) => {
		localStorage.setItem("namzu.appearance", value);
		window.dispatchEvent(
			new StorageEvent("storage", { key: "namzu.appearance", newValue: value }),
		);
	}, scheme);
	await frames(w, 30);
}

function flow(name, body) {
	test(name, { timeout: 300000 }, async () => {
		const world = await createWorld({ rules: CHATS });
		let failed = true;
		try {
			await launch(world);
			await body(world);
			assert.deepEqual(
				world.faults,
				[],
				"the renderer raised no uncaught errors",
			);
			failed = false;
		} finally {
			await dispose(world, { failed, allow: ALLOWED });
		}
	});
}

/** Lets what a closing menu does after it has left the page happen, without a clock. */
const frames = (w, count = 4) =>
	w.page.evaluate(async (n) => {
		for (let i = 0; i < n; i++)
			await new Promise((done) => requestAnimationFrame(() => done()));
	}, count);

const sidebar = (w) => w.page.locator("#namzu-sidebar");
// By its attribute, not its role: an open menu hides the rest of the page from the accessibility tree.
const row = (w, name) =>
	sidebar(w).locator(`.project-row[aria-label="Open ${name}"]`);
const menus = (w) => w.page.locator('[role="menu"]');
const contextMenu = (w, name) =>
	w.page.getByRole("menu", { name: `${name} actions`, exact: true });
const card = (w) => w.page.locator('[data-slot="project-hover-card"]');
const focused = (w) =>
	w.page.evaluate(() => {
		const at = document.activeElement;
		if (!at || at === document.body) return "nothing";
		return (
			at.closest('[role="menu"]')?.getAttribute("aria-label") ??
			at.getAttribute("aria-label") ??
			at.tagName
		);
	});

// By its attribute too, for the same reason.
const box = (w) => w.page.locator("textarea[data-draft-owner]");

/** The project's own chat is there. Its box can be written in before that, while the project connects. */
async function chatOpen(w, name) {
	await expect(
		w.page.locator("[data-project-welcome-heading]", { hasText: name }),
	).toBeVisible({ timeout: T });
	await expect(box(w)).not.toHaveAttribute(
		"data-draft-owner",
		/^(?:project|typed-ahead):/,
		{ timeout: T },
	);
	await expect(box(w)).toBeEnabled({ timeout: T });
}

async function pointOf(locator, dx = 40) {
	const box = await locator.boundingBox();
	return [box.x + dx, box.y + box.height / 2];
}

async function rightClick(w, locator, dx) {
	const [x, y] = await pointOf(locator, dx);
	await w.page.mouse.move(x, y);
	await w.page.mouse.click(x, y, { button: "right" });
}

async function closeMenus(w) {
	await w.page.keyboard.press("Escape");
	await expect(menus(w)).toHaveCount(0, { timeout: T });
	await frames(w);
}

/** The system's file manager is asked, never opened: a flow raises no window on the computer it runs on. */
const keepFileManagerShut = (w) =>
	w.app.evaluate(({ shell }) => {
		globalThis.__e2eOpened = [];
		shell.openPath = async (path) => {
			globalThis.__e2eOpened.push(path);
			return "";
		};
		shell.showItemInFolder = (path) => {
			globalThis.__e2eOpened.push(path);
		};
	});

/** The two projects: "project", which the harness opens, and "Alpha" beside it, both with a chat. */
async function twoProjects(w) {
	await keepFileManagerShut(w);
	await openProjectHome(w);
	await send(w, "first project");
	await expect(w.page.getByText("Noted.", { exact: true })).toBeVisible({
		timeout: T,
	});
	const folder = join(dirname(w.project), "Alpha");
	mkdirSync(join(folder, ".git"), { recursive: true });
	writeFileSync(
		join(folder, "namzu.config.json"),
		JSON.stringify({ sandbox: { enabled: false } }),
	);
	await addFolderFromSearch(w, folder);
	await expect(row(w, "Alpha")).toBeVisible({ timeout: T });
	await chatOpen(w, "Alpha");
	await expect(box(w)).toBeFocused({ timeout: T });
	await w.page.mouse.move(700, 400);
	return folder;
}

/** The project names from the top of the list down. */
const listed = (w) =>
	sidebar(w).locator(".sidebar-project-name").allInnerTexts();

/** Holds the right button down for longer than a long press is counted, then lets it go at `release`. */
async function holdRight(w, name, release) {
	const [x, y] = await pointOf(row(w, name));
	await w.page.mouse.move(x, y);
	await w.page.mouse.down({ button: "right" });
	await expect(contextMenu(w, name)).toBeVisible({ timeout: T });
	// How long the button stays down is what is under test. It is counted on the page's own timers,
	// after the one the menu set when it opened, so this one cannot end first on a slow machine.
	await w.page.evaluate(() => new Promise((done) => setTimeout(done, 800)));
	if (release) await w.page.mouse.move(...release);
	await w.page.mouse.up({ button: "right" });
	await frames(w, 30);
}

const toggle = (w) => w.page.locator("[data-sidebar-toggle]:visible").first();

/** Picks `item` in the right-click menu of the project `name`. */
async function choose(w, name, item) {
	await rightClick(w, row(w, name));
	await expect(contextMenu(w, name)).toBeVisible({ timeout: T });
	await contextMenu(w, name).getByRole("menuitem", { name: item }).click();
	await expect(menus(w)).toHaveCount(0, { timeout: T });
}

flow(
	"a second right-click gives the keyboard to the menu it opens",
	async (w) => {
		await twoProjects(w);

		await rightClick(w, row(w, "Alpha"));
		await expect(contextMenu(w, "Alpha")).toBeVisible({ timeout: T });
		await snap(w, "menu");
		await rightClick(w, row(w, "project"));
		await expect(contextMenu(w, "project")).toBeVisible({ timeout: T });
		// Counted in the page, where the closing one still is until it has left.
		await expect(menus(w)).toHaveCount(1, { timeout: T });
		await frames(w);
		assert.equal(
			await focused(w),
			"project actions",
			"the menu just opened keeps the keyboard",
		);
		await w.page.keyboard.press("ArrowDown");
		await expect(
			contextMenu(w, "project").locator("[data-highlighted]"),
		).toHaveCount(1);
		await closeMenus(w);
		await expect(row(w, "project")).toBeFocused();

		// From a conversation's menu to a project's.
		const chat = sidebar(w)
			.locator("li[data-thread-item]:not(.sidebar-overview-list *)")
			.first();
		await rightClick(w, chat);
		await expect(menus(w)).toHaveCount(1, { timeout: T });
		// Pressed at the far end of the row: the menu lies over the rest of it.
		await rightClick(w, row(w, "Alpha"), 220);
		await expect(contextMenu(w, "Alpha")).toBeVisible({ timeout: T });
		await expect(menus(w)).toHaveCount(1, { timeout: T });
		await frames(w);
		assert.equal(await focused(w), "Alpha actions");
	},
);

flow(
	"a right button held and let go where it went down keeps the menu",
	async (w) => {
		await twoProjects(w);
		await holdRight(w, "Alpha");
		await expect(contextMenu(w, "Alpha")).toBeVisible();
		await closeMenus(w);
		// Let go far from the menu, a held press still takes it away.
		await holdRight(w, "Alpha", [900, 500]);
		await expect(menus(w)).toHaveCount(0, { timeout: T });
	},
);

flow(
	"a press beside an open menu closes it and presses nothing under it",
	async (w) => {
		await twoProjects(w);
		await expect(toggle(w)).toHaveAttribute("aria-expanded", "true");
		const [x, y] = await pointOf(toggle(w), 8);
		await rightClick(w, row(w, "Alpha"));
		await expect(contextMenu(w, "Alpha")).toBeVisible({ timeout: T });
		await w.page.mouse.click(x, y);
		await expect(menus(w)).toHaveCount(0, { timeout: T });
		await frames(w, 30);
		await expect(toggle(w)).toHaveAttribute("aria-expanded", "true");

		// A rounded corner of the menu is beside it: the menu never stays up without the keyboard.
		await rightClick(w, row(w, "Alpha"));
		await expect(contextMenu(w, "Alpha")).toBeVisible({ timeout: T });
		await frames(w, 20);
		const box = await contextMenu(w, "Alpha").boundingBox();
		await w.page.mouse.click(box.x + box.width - 1, box.y + box.height - 1);
		await frames(w, 30);
		assert.ok(
			(await menus(w).count()) === 0 || (await focused(w)) === "Alpha actions",
			"an open menu has the keyboard",
		);
	},
);

flow(
	"a right-click inside the open menu of the row's button opens no second menu",
	async (w) => {
		await twoProjects(w);
		await row(w, "Alpha").hover();
		await sidebar(w).getByRole("button", { name: "Actions for Alpha" }).click();
		await expect(menus(w)).toHaveCount(1, { timeout: T });
		await w.page
			.getByRole("menuitem", { name: /^Edit/ })
			.click({ button: "right" });
		await frames(w, 30);
		await expect(menus(w)).toHaveCount(1);
	},
);

flow(
	"nothing in the sidebar or the title bar is a word a right-click selects",
	async (w) => {
		await twoProjects(w);
		const label = sidebar(w)
			.locator("button.sidebar-section-toggle")
			.filter({ hasText: /^Projects$/ })
			.first();
		await rightClick(w, label, 20);
		await frames(w);
		assert.equal(await w.page.evaluate(() => String(getSelection())), "");
		for (const part of ["#namzu-sidebar", ".window-titlebar"])
			assert.equal(
				await w.page
					.locator(part)
					.first()
					.evaluate((el) => getComputedStyle(el).userSelect),
				"none",
				part,
			);
	},
);

flow(
	"a right-click on the hover card is a right-click on the row under it",
	async (w) => {
		await twoProjects(w);
		const [upper, lower] = await listed(w);
		// The card of the upper project lies over the row below it.
		await row(w, upper).hover();
		await expect(card(w)).toBeVisible({ timeout: T });
		const [x, y] = await pointOf(row(w, lower));
		assert.ok(
			await w.page.evaluate(
				([x, y]) =>
					!!document
						.elementFromPoint(x, y)
						?.closest('[data-slot="preview-card-popup"]'),
				[x, y],
			),
			"the card lies over the row aimed at",
		);
		await w.page.mouse.move(x, y, { steps: 4 });
		await w.page.mouse.click(x, y, { button: "right" });
		await expect(contextMenu(w, lower)).toBeVisible({ timeout: T });
		await expect(menus(w)).toHaveCount(1);
		await expect(card(w)).toHaveCount(0, { timeout: T });
		await frames(w, 30);
		assert.equal(await focused(w), `${lower} actions`);
		await closeMenus(w);
		await expect(row(w, lower)).toBeFocused();
		await expect(card(w)).toHaveCount(0);
	},
);

flow(
	"the keyboard handed back by a closed menu raises no hover card",
	async (w) => {
		await twoProjects(w);
		await rightClick(w, row(w, "Alpha"));
		await expect(contextMenu(w, "Alpha")).toBeVisible({ timeout: T });
		await w.page.mouse.move(700, 400);
		await closeMenus(w);
		await expect(row(w, "Alpha")).toBeFocused();
		await expect(card(w)).toHaveCount(0);
	},
);

flow(
	"Shift+F10 opens the menu of the focused row on every system",
	async (w) => {
		await twoProjects(w);
		await row(w, "Alpha").focus();
		await w.page.keyboard.press("Shift+F10");
		await expect(contextMenu(w, "Alpha")).toBeVisible({ timeout: T });
		await expect(menus(w)).toHaveCount(1);
		await closeMenus(w);
		await expect(row(w, "Alpha")).toBeFocused();
		// The same on a conversation's row.
		const chat = sidebar(w)
			.locator(
				"li[data-thread-item]:not(.sidebar-overview-list *) .sidebar-conversation-button",
			)
			.first();
		await chat.focus();
		await w.page.keyboard.press("Shift+F10");
		await expect(menus(w)).toHaveCount(1, { timeout: T });
	},
);

flow(
	"an item that opens nothing leaves the keyboard on its project, wherever that went",
	async (w) => {
		await twoProjects(w);
		const [, second] = await listed(w);
		for (const item of [/^Move up/, /^Move down/, /^Reset order/, /^Pin/]) {
			await choose(w, second, item);
			await expect(row(w, second)).toBeFocused({ timeout: T });
		}
		await expect(sidebar(w).locator(".sidebar-project-pin")).toHaveCount(1);
		await choose(w, second, /^Reveal in|^Open in File/);
		await expect(row(w, second)).toBeFocused({ timeout: T });
		assert.equal(await w.app.evaluate(() => globalThis.__e2eOpened.length), 1);
	},
);

flow(
	"a section asks for its name with the keyboard, and a project moved into it keeps it",
	async (w) => {
		await twoProjects(w);
		await rightClick(w, row(w, "Alpha"));
		await contextMenu(w, "Alpha")
			.getByRole("menuitem", { name: "Move to section" })
			.click();
		await w.page.getByRole("menuitem", { name: "New section" }).click();
		const naming = w.page.getByRole("dialog", { name: /section/i });
		// The closing menu hands the keyboard back only once it has left: type after that.
		await expect(menus(w)).toHaveCount(0, { timeout: T });
		await frames(w, 10);
		await expect(naming.getByRole("textbox")).toBeFocused({ timeout: T });
		await w.page.keyboard.type("Errands");
		await expect(naming.getByRole("textbox")).toHaveValue("Errands");
		await w.page.keyboard.press("Enter");
		await expect(naming).toHaveCount(0, { timeout: T });
		// Moved into that section, the project is drawn anew there.
		await rightClick(w, row(w, "project"));
		await expect(contextMenu(w, "project")).toBeVisible({ timeout: T });
		await contextMenu(w, "project")
			.getByRole("menuitem", { name: "Move to section" })
			.click();
		await w.page.getByRole("menuitemradio", { name: "Errands" }).click();
		await expect(menus(w)).toHaveCount(0, { timeout: T });
		await expect(row(w, "project")).toBeFocused({ timeout: T });
	},
);

flow(
	"removing a project leaves the keyboard on the one that stayed",
	async (w) => {
		await twoProjects(w);
		await choose(w, "Alpha", /^Remove project/);
		await w.page
			.getByRole("alertdialog")
			.getByRole("button", { name: "Remove project" })
			.click();
		await expect(row(w, "Alpha")).toHaveCount(0, { timeout: T });
		await expect(row(w, "project")).toBeFocused({ timeout: T });
	},
);

const projectsPage = async (w) => {
	await sidebar(w)
		.getByRole("button", { name: "Projects page", exact: true })
		.click();
	const card = w.page.locator(".projects-card").filter({ hasText: "Alpha" });
	await expect(card).toBeVisible({ timeout: T });
	return card;
};

flow("a card of the Projects page answers a right-click", async (w) => {
	await twoProjects(w);
	const projectCard = await projectsPage(w);
	await rightClick(w, projectCard.locator(".projects-card-main"));
	await expect(contextMenu(w, "Alpha")).toBeVisible({ timeout: T });
	await snap(w, "projects-page-menu");
	await closeMenus(w);
	await expect(projectCard.locator(".projects-card-main")).toBeFocused();
	// Pinned from that menu, the card is drawn under Pinned and keeps the keyboard.
	await rightClick(w, projectCard.locator(".projects-card-main"));
	await contextMenu(w, "Alpha").getByRole("menuitem", { name: /^Pin/ }).click();
	await expect(projectCard).toHaveAttribute("data-pinned", "true", {
		timeout: T,
	});
	await expect(projectCard.locator(".projects-card-main")).toBeFocused({
		timeout: T,
	});
});

/** Starts again with "project" in front and presses "Alpha", which connects once the answer is called. */
async function pressConnecting(w) {
	await twoProjects(w);
	const alpha = await box(w).getAttribute("data-draft-owner");
	await row(w, "project").click();
	const other = new RegExp(`^(?!project:|typed-ahead:|${alpha})`);
	await expect(box(w)).toHaveAttribute("data-draft-owner", other, {
		timeout: T,
	});
	await expect(box(w)).toBeFocused({ timeout: T });
	const front = await box(w).getAttribute("data-draft-owner");
	const gates = join(w.root, "gates");
	mkdirSync(gates, { recursive: true });
	const hold = join(gates, "Alpha.connect.hold");
	writeFileSync(hold, "");
	w.env = { ...w.env, NAMZU_E2E_GATE_DIR: gates };
	await relaunch(w);
	await expect(box(w)).toHaveAttribute("data-draft-owner", front, {
		timeout: T,
	});
	await expect(box(w)).toBeFocused({ timeout: T });
	await row(w, "Alpha").click();
	await expect(box(w)).toHaveAttribute("data-draft-owner", /^project:/, {
		timeout: T,
	});
	await expect(box(w)).toBeFocused({ timeout: T });
	return async () => {
		rmSync(hold);
		await chatOpen(w, "Alpha");
		await frames(w, 30);
	};
}

flow(
	"a menu closed while the project pressed connects leaves the keyboard on its row",
	async (w) => {
		const letGo = await pressConnecting(w);
		await rightClick(w, row(w, "Alpha"));
		await expect(contextMenu(w, "Alpha")).toBeVisible({ timeout: T });
		await closeMenus(w);
		await expect(row(w, "Alpha")).toBeFocused({ timeout: T });
		await letGo();
		assert.equal(await focused(w), "Open Alpha");
		// Opened again over the chat that came, it hands the keyboard back as well.
		await rightClick(w, row(w, "Alpha"));
		await expect(contextMenu(w, "Alpha")).toBeVisible({ timeout: T });
		await closeMenus(w);
		await frames(w, 15);
		assert.equal(await focused(w), "Open Alpha");
		// Pressed again with the key, its chat's box takes it.
		await w.page.keyboard.press("Enter");
		await expect(box(w)).toBeFocused({ timeout: T });
	},
);

flow(
	"what was reached with the keys while the project pressed connects keeps the keyboard",
	async (w) => {
		const letGo = await pressConnecting(w);
		await rightClick(w, row(w, "Alpha"));
		await expect(contextMenu(w, "Alpha")).toBeVisible({ timeout: T });
		await closeMenus(w);
		await expect(row(w, "Alpha")).toBeFocused({ timeout: T });
		await w.page.keyboard.press("Shift+Tab");
		const reached = await focused(w);
		assert.notEqual(reached, "Open Alpha");
		await letGo();
		assert.equal(await focused(w), reached);
		await w.page.keyboard.press("Tab");
		await expect(row(w, "Alpha")).toBeFocused({ timeout: T });
	},
);

flow(
	"a project not trusted now is not offered to the file manager",
	async (w) => {
		const folder = await twoProjects(w);
		await row(w, "Alpha").click();
		await expect(row(w, "Alpha")).toHaveAttribute("aria-current", "page", {
			timeout: T,
		});
		// Settings that start programs and were not there when the folder was trusted.
		writeFileSync(
			join(folder, "namzu.config.json"),
			JSON.stringify({
				sandbox: { enabled: false },
				hooks: { pre_tool_use: [{ command: "true" }] },
			}),
		);
		await relaunch(w);
		const ask = w.page.getByRole("dialog", { name: "Trust this folder?" });
		await expect(ask).toBeVisible({ timeout: T });
		await ask.getByRole("button", { name: "Cancel" }).click();
		await expect(ask).toHaveCount(0, { timeout: T });
		await rightClick(w, row(w, "Alpha"));
		await expect(contextMenu(w, "Alpha")).toBeVisible({ timeout: T });
		await expect(
			contextMenu(w, "Alpha").getByRole("menuitem", {
				name: /^Reveal in|^Open in File/,
			}),
		).toHaveCount(0);
	},
);

flow(
	"a project whose folder is gone keeps a menu of what can still be done",
	async (w) => {
		const folder = await twoProjects(w);
		await w.app.close();
		renameSync(folder, `${folder}-moved`);
		await relaunch(w);
		const gone = sidebar(w).locator("[data-project-missing]");
		await expect(gone).toBeVisible({ timeout: T });
		await rightClick(w, gone.locator(".sidebar-project-missing-name"), 30);
		await expect(contextMenu(w, "Alpha")).toBeVisible({ timeout: T });
		const items = await contextMenu(w, "Alpha")
			.getByRole("menuitem")
			.allInnerTexts();
		assert.deepEqual(
			items.map((text) => text.replace(/\s+[PEOA]$/, "").trim()),
			["Pin", "Remove project…"],
		);
		await snap(w, "missing-menu");
	},
);

/** A conversation's row in its project's list. */
const chatItem = (w) =>
	sidebar(w)
		.locator("li[data-thread-item]:not(.sidebar-overview-list *)")
		.first();
const chatRow = (w) => chatItem(w).locator(".sidebar-conversation-button");

/** Opens "Move to section" > "New section" from the menu that is up and waits for the menu to go. */
async function askForSection(w) {
	await w.page.getByRole("menuitem", { name: "Move to section" }).click();
	await w.page.getByRole("menuitem", { name: "New section" }).click();
	await expect(menus(w)).toHaveCount(0, { timeout: T });
	await frames(w, 10);
	return w.page.getByRole("dialog", { name: "New section" });
}

flow(
	"the name of a new section keeps the keyboard, then hands it back to what asked",
	async (w) => {
		await twoProjects(w);
		// From a project's right-click menu, given up: back on the row, which raises no card.
		await rightClick(w, row(w, "Alpha"));
		let naming = await askForSection(w);
		await expect(naming.getByRole("textbox")).toBeFocused();
		await w.page.mouse.move(700, 400);
		await w.page.keyboard.press("Escape");
		await expect(naming).toHaveCount(0, { timeout: T });
		await frames(w, 30);
		await expect(row(w, "Alpha")).toBeFocused();
		await expect(card(w)).toHaveCount(0);

		// From the row's button, made: on the row where it now is.
		await row(w, "Alpha").hover();
		await sidebar(w).getByRole("button", { name: "Actions for Alpha" }).click();
		naming = await askForSection(w);
		await expect(naming.getByRole("textbox")).toBeFocused();
		await w.page.mouse.move(700, 400);
		await naming.getByRole("textbox").fill("Errands");
		await w.page.keyboard.press("Enter");
		await expect(naming).toHaveCount(0, { timeout: T });
		await frames(w, 30);
		await expect(row(w, "Alpha")).toBeFocused();
		await expect(card(w)).toHaveCount(0);

		// From a conversation's menu.
		const name = await chatRow(w).getAttribute("aria-label");
		await rightClick(w, chatRow(w));
		naming = await askForSection(w);
		await expect(naming.getByRole("textbox")).toBeFocused();
		await naming.getByRole("textbox").fill("Later");
		await w.page.keyboard.press("Enter");
		await expect(naming).toHaveCount(0, { timeout: T });
		await frames(w, 30);
		assert.equal(await focused(w), name);
	},
);

flow(
	"a right-click takes the keyboard from a menu that was open elsewhere",
	async (w) => {
		await twoProjects(w);
		for (const open of [
			() => w.page.getByRole("button", { name: "Add", exact: true }).click(),
			async () => {
				const more = sidebar(w).getByRole("button", {
					name: "More options for Projects",
				});
				await more.focus();
				await more.press("Enter");
			},
		]) {
			await open();
			await expect(menus(w)).toHaveCount(1, { timeout: T });
			await frames(w, 20);
			await rightClick(w, row(w, "Alpha"));
			await expect(contextMenu(w, "Alpha")).toBeVisible({ timeout: T });
			await expect(menus(w)).toHaveCount(1, { timeout: T });
			await frames(w, 30);
			assert.equal(await focused(w), "Alpha actions");
			await w.page.keyboard.press("ArrowDown");
			await expect(
				contextMenu(w, "Alpha").locator("[data-highlighted]"),
			).toHaveCount(1);
			await expect(menus(w)).toHaveCount(1);
			await closeMenus(w);
		}
	},
);

flow(
	"a right-click on the button of an open row menu opens no second one",
	async (w) => {
		await twoProjects(w);
		for (const [hovered, more] of [
			[
				row(w, "Alpha"),
				sidebar(w).getByRole("button", { name: "Actions for Alpha" }),
			],
			[chatRow(w), chatItem(w).locator('button[aria-label="More options"]')],
		]) {
			await hovered.hover();
			const [x, y] = await pointOf(more, 8);
			await more.click();
			await expect(menus(w)).toHaveCount(1, { timeout: T });
			await frames(w, 20);
			await w.page.mouse.click(x, y, { button: "right" });
			await frames(w, 30);
			await expect(menus(w)).toHaveCount(1);
			await closeMenus(w);
		}
	},
);

/**
 * Right-presses the row of `name` and lets go over the item `item`, `after` milliseconds later as
 * the events themselves say it, so nothing here depends on how fast the computer is.
 */
const pressAndReleaseOn = (w, name, item, after) =>
	row(w, name).evaluate(
		async (button, { name, item, after }) => {
			const send = (target, type, x, y, at) => {
				const event = new MouseEvent(type, {
					bubbles: true,
					cancelable: true,
					button: 2,
					clientX: x,
					clientY: y,
				});
				Object.defineProperty(event, "timeStamp", { value: at });
				target.dispatchEvent(event);
			};
			const box = button.getBoundingClientRect();
			const x = box.left + 40;
			const y = box.top + box.height / 2;
			send(button, "contextmenu", x, y, 10000);
			const find = () =>
				[
					...document.querySelectorAll(
						`[role="menu"][aria-label="${name} actions"] [role="menuitem"]`,
					),
				].find((at) => at.textContent.startsWith(item));
			while (!find())
				await new Promise((done) => requestAnimationFrame(() => done()));
			send(find(), "mouseup", x + 9, y + 14, 10000 + after);
		},
		{ name, item, after },
	);

flow(
	"a pointer that slips during a quick right-click picks nothing",
	async (w) => {
		await twoProjects(w);
		await pressAndReleaseOn(w, "Alpha", "Pin", 60);
		await frames(w, 30);
		await expect(sidebar(w).locator(".sidebar-project-pin")).toHaveCount(0);
		await expect(contextMenu(w, "Alpha")).toBeVisible();
		await closeMenus(w);
		// Held and dragged to an item, it is still picked: a Mac menu is used that way. Elsewhere the
		// button that opened the menu picks nothing.
		if (process.platform !== "darwin") return;
		await pressAndReleaseOn(w, "Alpha", "Pin", 900);
		await expect(sidebar(w).locator(".sidebar-project-pin")).toHaveCount(1, {
			timeout: T,
		});
	},
);

flow(
	"project settings closed with the keyboard raise no hover card",
	async (w) => {
		await twoProjects(w);
		await choose(w, "Alpha", /^Edit/);
		const dialog = w.page.getByRole("dialog", { name: "Project settings" });
		await expect(dialog).toBeVisible({ timeout: T });
		await w.page.mouse.move(700, 400);
		await w.page.keyboard.press("Escape");
		await expect(dialog).toHaveCount(0, { timeout: T });
		await frames(w, 30);
		await expect(row(w, "Alpha")).toBeFocused();
		await expect(card(w)).toHaveCount(0);
	},
);

flow("coming back to the window raises no hover card", async (w) => {
	await twoProjects(w);
	await rightClick(w, row(w, "Alpha"));
	await expect(contextMenu(w, "Alpha")).toBeVisible({ timeout: T });
	await w.page.mouse.move(700, 400);
	await closeMenus(w);
	await expect(row(w, "Alpha")).toBeFocused();
	// What the page is told when another window is taken up and this one again. No window of the
	// computer the flow runs on is touched.
	await row(w, "Alpha").evaluate((button) => {
		document.hasFocus = () => false;
		button.blur();
		Reflect.deleteProperty(document, "hasFocus");
		button.focus({ focusVisible: true });
	});
	await frames(w, 30);
	await expect(row(w, "Alpha")).toBeFocused();
	await expect(card(w)).toHaveCount(0);
});

flow(
	"a project moved into a folded section leaves the keyboard on a listed one",
	async (w) => {
		await twoProjects(w);
		const [first, second] = await listed(w);
		await rightClick(w, row(w, first));
		const naming = await askForSection(w);
		await naming.getByRole("textbox").fill("Errands");
		await w.page.keyboard.press("Enter");
		await expect(naming).toHaveCount(0, { timeout: T });
		const heading = sidebar(w)
			.locator("button.sidebar-section-toggle")
			.filter({ hasText: /^Errands$/ });
		await heading.click();
		await expect(heading).toHaveAttribute("aria-expanded", "false");
		await rightClick(w, row(w, second));
		await contextMenu(w, second)
			.getByRole("menuitem", { name: "Move to section" })
			.click();
		await w.page.getByRole("menuitemradio", { name: "Errands" }).click();
		await expect(menus(w)).toHaveCount(0, { timeout: T });
		await frames(w, 30);
		assert.notEqual(await focused(w), "nothing");
	},
);

flow(
	"a conversation pinned from its menu keeps the keyboard, not a project",
	async (w) => {
		await twoProjects(w);
		const name = await chatRow(w).getAttribute("aria-label");
		// A project's menu used before: its row is what the keyboard was last on elsewhere.
		await rightClick(w, row(w, "Alpha"));
		await closeMenus(w);
		await rightClick(w, chatRow(w));
		await w.page.getByRole("menuitem", { name: /^Pin/ }).click();
		await expect(menus(w)).toHaveCount(0, { timeout: T });
		await frames(w, 30);
		assert.equal(await focused(w), name);
	},
);
