// A project's conversations read as belonging to it: their titles start inside the project's own
// name line, with a guide line down from the project's folder, and a conversation started in a
// project is listed under that project. Recents stays flat. Measured on painted boxes.
// Scripted model, no paid call, no owner data.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test --test-concurrency=1 e2e/sidebar-nesting.test.mjs
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { CONVERSATION_ITEM, addFolderFromSearch, createWorld, dispose, expect, launch, openProject, picture, pictureDir, send } from "./harness.mjs";

const T = 60000;
const SHOTS = resolve(pictureDir(process.env.SHOTS, join(tmpdir(), "sidebar-nesting")));
const CHATS = [{ match: /chat/, steps: [{ text: "Reply." }] }];
const GROUP = "[data-project-group]";

async function theme(w, mode) {
	await w.page.evaluate((value) => {
		localStorage.setItem("namzu.appearance", value);
		window.dispatchEvent(
			new StorageEvent("storage", { key: "namzu.appearance", newValue: value }),
		);
	}, mode);
	await expect(w.page.locator("html")).toHaveClass(
		mode === "dark" ? /dark/ : /^(?!.*dark)/,
	);
}
async function resize(w, width) {
	await w.app.evaluate(({ BrowserWindow }, value) => {
		const win = BrowserWindow.getAllWindows()[0];
		win.setContentSize(value, 800);
	}, width);
	await expect
		.poll(() => w.page.evaluate(() => window.innerWidth), { timeout: T })
		.toBe(width);
}
async function shoot(w, state) {
	mkdirSync(SHOTS, { recursive: true });
	// Nothing is moving: no reply is running and no finite animation (a row sliding in, a fold) is playing.
	await expect(w.page.locator(".thread-running-indicator")).toHaveCount(0, {
		timeout: T,
	});
	await expect
		.poll(
			() =>
				w.page.evaluate(
					() =>
						document
							.getAnimations()
							.filter(
								(a) =>
									a.playState === "running" &&
									a.effect?.getComputedTiming().iterations !==
										Number.POSITIVE_INFINITY,
							).length,
				),
			{ timeout: T },
		)
		.toBe(0);
	for (const width of [1280, 900]) {
		await resize(w, width);
		for (const mode of ["dark", "light"]) {
			await theme(w, mode);
			await w.page.mouse.move(width - 5, 5);
			await expect(
				w.page.locator('[data-slot="preview-card-popup"]'),
			).toHaveCount(0, {
				timeout: T,
			});
			await picture(w.page, {
				path: join(SHOTS, `${state}-${width}-${mode}.png`),
			});
		}
	}
	await resize(w, 1280);
	await theme(w, "dark");
}
async function addProject(w, name) {
	const dir = join(w.root, name);
	mkdirSync(join(dir, ".git"), { recursive: true });
	await addFolderFromSearch(w, dir);
	const group = w.page.locator(GROUP).filter({ hasText: name });
	await expect(group).toHaveCount(1, { timeout: T });
	await expect(group.locator(".sidebar-project-toggle")).toHaveAttribute(
		"aria-expanded",
		"true",
		{
			timeout: T,
		},
	);
	// The screen then moves onto the new project's chat; words typed before that stay behind.
	await expect(w.page.locator("[data-project-welcome]")).toContainText(`Welcome to ${name}.`, {
		timeout: T,
	});
	return group;
}
/** Left edge of the first letter of an element's own text, and of its box. */
const textLeft = (loc) =>
	loc.evaluate((el) => {
		const node = [el, ...el.querySelectorAll("*")]
			.flatMap((e) => [...e.childNodes])
			.find((n) => n.nodeType === 3 && n.textContent.trim());
		const r = document.createRange();
		r.selectNodeContents(node);
		return r.getBoundingClientRect().left;
	});

test(
	"a project's conversations sit under the project, indented",
	{ timeout: 300000 },
	async () => {
		const w = await createWorld({ rules: CHATS });
		let failed = true;
		try {
			await launch(w);
			await openProject(w);
			// The project's own chat has no row of its own; a listed conversation is a new one.
			await w.page.getByRole("button", { name: "New conversation tab" }).click();
			await send(w, "chat one");
			await expect(
				w.page.getByText("Reply.", { exact: true }).first(),
			).toBeVisible({ timeout: T });
			const first = w.page.locator(GROUP).first();
			await expect(first.locator(CONVERSATION_ITEM)).toHaveCount(1, {
				timeout: T,
			});
			// A second conversation started from the project's own "New conversation".
			await w.page
				.getByRole("button", { name: "New conversation" })
				.first()
				.click();
			await send(w, "chat two");
			await expect(first.locator(CONVERSATION_ITEM)).toHaveCount(2, {
				timeout: T,
			});
			// Recents lists the recent conversations whether or not a project above also shows them.
			const recents = w.page.locator(".sidebar-recent-list li[data-thread-item]");
			await expect(recents).toHaveCount(2);
			await shoot(w, "1-expanded-two-conversations");

			const empty = await addProject(w, "emptyfolder");
			await shoot(w, "2-empty-project-added");
			// A conversation started while another project is the open one lands under that one.
			await w.page.getByRole("button", { name: "New conversation tab" }).click();
			await send(w, "chat three");
			await expect(empty.locator(CONVERSATION_ITEM)).toHaveCount(1, {
				timeout: T,
			});
			await expect(first.locator(CONVERSATION_ITEM)).toHaveCount(2);
			const more = await addProject(w, "thirdfolder");
			await addProject(w, "fourthfolder");
			await shoot(w, "3-many-projects");

			// Folding a project does not change Recents.
			const listed = await recents.allInnerTexts();
			await first.locator(".sidebar-project-toggle").click();
			await expect(first.locator(".sidebar-project-toggle")).toHaveAttribute(
				"aria-expanded",
				"false",
			);
			assert.deepEqual(await recents.allInnerTexts(), listed, "Recents is as it was");
			await shoot(w, "4-one-project-collapsed");
			await first.locator(".sidebar-project-toggle").click();
			await expect(first.locator(".sidebar-project-toggle")).toHaveAttribute(
				"aria-expanded",
				"true",
			);

			if (!process.env.BEFORE) {
				const name = await textLeft(first.locator(".project-row"));
				const rows = first.locator(
					`${CONVERSATION_ITEM} .conversation-row-title`,
				);
				for (let i = 0; i < 2; i++) {
					const title = await textLeft(rows.nth(i));
					// No empty place before the title: it starts where the project's name starts.
					assert.ok(
						Math.abs(title - name) <= 1,
						`title ${i} starts ${title - name}px from the name's own left edge`,
					);
				}
				const geometry = await first.evaluate((el, item) => {
					// The glyph, which stands a little left of its slot's middle.
					const folder = el
						.querySelector(".sidebar-project-folder > svg")
						.getBoundingClientRect();
					const li = el.querySelector(item);
					// The tree line under the project's icon is drawn by each row's own pseudo elements.
					const branch = getComputedStyle(li, "::before");
					return {
						folderCx: folder.left + folder.width / 2,
						lineX: li.getBoundingClientRect().left + Number.parseFloat(branch.left),
						drawn: branch.content !== "none" && Number.parseFloat(branch.borderLeftWidth) > 0,
						titleLeft: li.querySelector(".conversation-row-title").getBoundingClientRect().left,
						rowHeight: li.getBoundingClientRect().height,
					};
				}, CONVERSATION_ITEM);
				assert.ok(geometry.drawn, "a tree line is drawn beside the row");
				assert.ok(
					Math.abs(geometry.lineX + 0.25 - geometry.folderCx) <= 1,
					`the tree line runs from the folder's centre (${geometry.lineX} vs ${geometry.folderCx})`,
				);
				assert.ok(
					geometry.titleLeft > geometry.lineX,
					"a row's title begins right of the line",
				);
				assert.equal(
					geometry.rowHeight,
					28,
					"a conversation row keeps its 28px height",
				);
			}
			// Collapsed again, then narrow: the title still has room and the rows do not overflow.
			await first.locator(".sidebar-project-toggle").click();
			await shoot(w, "5-collapsed-again");
			await first.locator(".sidebar-project-toggle").click();
			await resize(w, 700);
			await picture(w.page, { path: join(SHOTS, "6-narrow-700-dark.png") });
			const overflow = await w.page.evaluate(() => {
				const s = document.querySelector(".sidebar-scroll");
				return s.scrollWidth - s.clientWidth;
			});
			assert.ok(
				overflow <= 0,
				`the list does not scroll sideways (${overflow}px)`,
			);
			void more;
			assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
			failed = false;
		} finally {
			await dispose(w, { failed });
		}
	},
);
