// Plugins and extensions in one place, against the real Electron app and the real CLI host: the
// Extensions chip, the kind tag on each row, a plugin that carries an extension (installed with the
// real `namzu plugin install`), an extension added from a file, an extension's own screen with the
// back arrow returning to the chip, Settings, Plugins, and the old Extensions link.
// Pictures go to $NAMZU_UX_OUT (default e2e-pictures/ux-plugins-extensions/) at 1440x960 and 900x900.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/ux-plugins-extensions.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, picture, pictureDir, repoRoot, send } from "./harness.mjs";

const T = 60000;
const OUT = pictureDir(process.env.NAMZU_UX_OUT, resolve(repoRoot, "e2e-pictures/ux-plugins-extensions"));
const SIZES = [
	{ name: "1440", width: 1440, height: 960 },
	{ name: "900", width: 900, height: 900 },
];

// Two signed packages and the developer key that signs them, made by the CLI's own test builder.
const fixtures = mkdtempSync(join(tmpdir(), "namzu-ext-fixture-"));
const built = JSON.parse(
	execFileSync(process.execPath, ["--import", "tsx", join(repoRoot, "packages/desktop/e2e/build-extension-fixture.ts"), fixtures], {
		cwd: repoRoot,
		encoding: "utf8",
	}),
);
const EXTENSION_ENV = { NAMZU_EXTENSION_DEV: "1", NAMZU_EXTENSION_TEST_PUBLIC_KEY: built.key, NAMZU_NETWORK: "off" };

/** The real CLI, in the world's own homes, so what the page shows was written by the engine. */
function cli(w, args) {
	return execFileSync(process.execPath, [join(repoRoot, "packages/cli/dist/bin.js"), ...args], {
		cwd: w.project,
		encoding: "utf8",
		env: {
			PATH: process.env.PATH,
			HOME: w.osHome,
			USERPROFILE: w.osHome,
			NAMZU_HOME: w.home,
			...EXTENSION_ENV,
		},
	});
}

const WORLD = {
	rules: [{ match: /greet me politely/, steps: [{ text: "Hi there." }] }],
	env: EXTENSION_ENV,
	files: { "namzu.config.json": JSON.stringify({ sandbox: { enabled: false }, plugins: { enabled: true } }) },
	seed: (w) => {
		// A plain plugin, and a plugin that carries a signed extension.
		const src = join(w.root, "plugin-src");
		for (const [name, carries] of [["plain-pack", false], ["suite-pack", true]]) {
			const dir = join(src, name);
			mkdirSync(join(dir, "skills", "notes"), { recursive: true });
			writeFileSync(join(dir, "plugin.json"), JSON.stringify({ name, version: "1.0.0", description: `${name} for the e2e.` }));
			writeFileSync(join(dir, "skills/notes/SKILL.md"), `---\nname: notes\ndescription: Takes notes for ${name}.\n---\nBody.\n`);
			if (carries) {
				mkdirSync(join(dir, "extensions"), { recursive: true });
				copyFileSync(join(fixtures, "carried.nzx"), join(dir, "extensions/carried.nzx"));
			}
			cli(w, ["plugin", "install", dir, "--yes", "--enable-loading"]);
		}
		// An extension added from a file.
		cli(w, ["extension", "add", join(fixtures, "filed.nzx")]);
	},
};

const resize = (w, width, height) =>
	w.app.evaluate(
		({ BrowserWindow }, size) => {
			for (const win of BrowserWindow.getAllWindows()) win.setSize(size.width, size.height);
		},
		{ width, height },
	);

async function theme(w, mode) {
	await w.page.evaluate((value) => {
		localStorage.setItem("namzu.appearance", value);
		window.dispatchEvent(new StorageEvent("storage", { key: "namzu.appearance", newValue: value }));
	}, mode);
	if (mode === "dark") await expect(w.page.locator("html")).toHaveClass(/dark/);
	else await expect(w.page.locator("html")).not.toHaveClass(/dark/);
}

async function shoot(w, name, scope = ".customize-page") {
	mkdirSync(OUT, { recursive: true });
	for (const size of SIZES) {
		await resize(w, size.width, size.height);
		for (const mode of ["dark", "light"]) {
			await theme(w, mode);
			await w.page.evaluate(async () => {
				await Promise.allSettled(document.getAnimations().map((animation) => animation.finished));
				await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
			});
			// The layout audit: nothing leaves its column sideways.
			const bad = await w.page.evaluate((selector) => {
				const root = document.querySelector(selector);
				if (!root) return ["no " + selector];
				const frame = root.getBoundingClientRect();
				const out = [];
				if (root.scrollWidth > root.clientWidth + 1) out.push(`scrolls sideways (${root.scrollWidth} > ${root.clientWidth})`);
				for (const el of root.querySelectorAll("*")) {
					const box = el.getBoundingClientRect();
					if (box.width === 0 || box.height === 0) continue;
					if (box.right > frame.right + 1 || box.left < frame.left - 1) out.push(`${el.className || el.tagName} leaves the frame`);
				}
				return out.slice(0, 5);
			}, scope);
			assert.deepEqual(bad, [], `${name} ${size.name} ${mode}: nothing overflows`);
			await picture(w.page, { path: join(OUT, `${name}-${size.name}-${mode}.png`) });
		}
	}
	await resize(w, 1440, 960);
	await theme(w, "dark");
}

function flow(name, body) {
	test(name, { timeout: 480000 }, async () => {
		const world = await createWorld(WORLD);
		let failed = true;
		try {
			await launch(world);
			await body(world);
			assert.deepEqual(world.faults, [], "the renderer raised no uncaught errors");
			failed = false;
		} catch (error) {
			mkdirSync(OUT, { recursive: true });
			await world.page?.screenshot({ path: join(OUT, "failure.png") }).catch(() => undefined);
			throw error;
		} finally {
			// An added extension's versions are read-only folders; make them deletable before the world goes.
			try {
				execFileSync("chmod", ["-R", "u+rwX", world.root]);
			} catch {
				// nothing to open
			}
			await dispose(world, { failed });
		}
	});
}

const page = (w) => w.page.locator(".customize-page");
const settings = (w) => w.page.getByRole("dialog", { name: "Settings" });
const rowOf = (w, name) => page(w).locator(".plugins-item", { has: w.page.getByRole("button", { name: `Open ${name}`, exact: true }) });

flow("Plugins and extensions are one list: the Extensions chip, the kind tag, the extension's own screen and Settings", async (w) => {
	await openProject(w);
	await send(w, "Please greet me politely");
	await expect(w.page.getByText("Hi there.", { exact: true })).toBeVisible({ timeout: T });
	await w.page.getByRole("button", { name: "Plugins", exact: true }).click();
	await expect(page(w).getByRole("heading", { level: 1, name: "Plugins" })).toBeVisible({ timeout: T });

	const chips = page(w).getByRole("group", { name: "Show" });
	await expect(chips.getByRole("button")).toHaveText(["All", "Plugins", "Connectors", "Skills", "Extensions"]);

	// All: every row has a kind tag, and the plugin that carries an extension says so.
	const yours = page(w).locator('[data-section="yours"]');
	await yours.getByRole("button", { name: "Show all" }).click().catch(() => undefined);
	await expect(rowOf(w, "plain-pack")).toContainText("Plugin", { timeout: T });
	await expect(rowOf(w, "suite-pack")).toContainText("Extension · ");
	await expect(rowOf(w, "Filed Recorder")).toContainText("Extension");
	// An extension a plugin carries is listed once, in that plugin's Included line.
	await expect(page(w).getByRole("button", { name: "Open Carried Recorder", exact: true })).toHaveCount(0);
	// A new extension waits for its notice, in a real word.
	await expect(rowOf(w, "Filed Recorder")).toContainText("Needs your approval");
	await shoot(w, "1-all");

	// Extensions chip: extensions and the plugin that carries one, and nothing else.
	await chips.getByRole("button", { name: "Extensions" }).click();
	await expect(page(w).getByRole("button", { name: "Open suite-pack", exact: true })).toBeVisible({ timeout: T });
	await expect(page(w).getByRole("button", { name: "Open Filed Recorder", exact: true })).toBeVisible();
	await expect(page(w).getByRole("button", { name: "Open plain-pack", exact: true })).toHaveCount(0);
	await expect(page(w).getByRole("heading", { name: "Your extensions" })).toBeVisible();
	await shoot(w, "2-extensions-chip");

	// The plugin's Included list names its extension.
	await rowOf(w, "suite-pack").getByRole("button", { name: /what suite-pack includes/ }).click();
	await expect(rowOf(w, "suite-pack").getByRole("list", { name: "Included in suite-pack" })).toContainText("Carried Recorder");

	// An extension row opens its own screen; the back arrow returns to the chip the person left.
	await page(w).getByRole("button", { name: "Open Filed Recorder", exact: true }).click();
	await expect(settings(w).getByRole("heading", { name: /Filed Recorder/ }).first()).toBeVisible({ timeout: T });
	await shoot(w, "3-extension-screen", ".settings-dialog");
	await settings(w).getByRole("button", { name: "Back to Plugins" }).click();
	// Settings, Plugins holds only the plugin settings: no list, no chips.
	await expect(settings(w).getByRole("heading", { level: 1, name: "Plugins" })).toBeVisible({ timeout: T });
	await expect(settings(w).getByRole("searchbox", { name: "Search plugins" })).toHaveCount(0);
	await expect(settings(w).getByRole("button", { name: "Open Filed Recorder", exact: true })).toHaveCount(0);
	await shoot(w, "4-settings-plugins", ".settings-dialog");

	// An extension that a plugin carries says so where it is removed; its screen still opens in Settings.
	// The Plugins entry of Settings is the Plugins page itself.
	await settings(w).getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Plugins", exact: true }).click();
	await expect(settings(w)).toHaveCount(0, { timeout: T });
	await expect(page(w).getByRole("heading", { level: 1, name: "Plugins" })).toBeVisible({ timeout: T });
	// The Included list may still be open from earlier on this page; open it only when it is not.
	const included = rowOf(w, "suite-pack").getByRole("list", { name: "Included in suite-pack" });
	if (!(await included.isVisible())) await rowOf(w, "suite-pack").getByRole("button", { name: /what suite-pack includes/ }).click();
	await page(w).getByRole("button", { name: "Open the extension Carried Recorder", exact: true }).click();
	await expect(settings(w).getByText("Part of the plugin suite-pack@local-uploads").or(settings(w).getByText(/Part of the plugin suite-pack/))).toBeVisible({ timeout: T });
	await settings(w).getByRole("button", { name: "Back to Plugins" }).click();

	// Search words people use for it, in Turkish too.
	await w.page.keyboard.press("Escape");
});

flow("The old Extensions link and the search words open Plugins on the Extensions chip", async (w) => {
	await openProject(w);
	// The settings shortcut: Command on a Mac, Control elsewhere.
	await w.page.keyboard.press("ControlOrMeta+,");
	await expect(settings(w)).toBeVisible({ timeout: T });
	await settings(w).getByRole("searchbox").fill("eklenti");
	await settings(w).getByRole("button", { name: /Extensions/ }).first().click();
	// Settings closes and the Plugins page opens on the Extensions chip.
	await expect(settings(w)).toHaveCount(0, { timeout: T });
	await expect(page(w).getByRole("group", { name: "Show" }).getByRole("button", { name: "Extensions" })).toHaveAttribute("aria-pressed", "true", { timeout: T });
	await expect(page(w).getByRole("button", { name: "Open Filed Recorder", exact: true })).toBeVisible({ timeout: T });
});
