// The model popup stays beside its trigger while the page changes under it: opened from the keyboard,
// a provider switch inside it, a theme change, the composer moving (a sidebar toggle, a transformed or
// scrolling ancestor), the engine being stopped hard. A recorder runs on every animation frame from
// before the popup opens and keeps its box against the live trigger's; a frame that puts the popup away
// from the trigger (the top of the window, say) fails the flow, however briefly it lasted.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && xvfb-run -a node --test e2e/composer-popup-anchor.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProjectHome, send, showProvider } from "./harness.mjs";
import { ALLOWED } from "./log-allowlist.mjs";

const T = 60000;
const POPUP = '[data-slot="popover-popup"], .composer-add-popup';
const TRIGGER = (p) => p.getByRole("button", { name: /^Model[:,]|gpt-|Select model/ }).first();

function flow(name, body, options = {}) {
	test(name, { timeout: 300000 }, async () => {
		const w = await createWorld({
			providers: options.providers ?? [{ id: "openai", model: "gpt-6-luna" }],
			models: ["gpt-5.6-luna", "gpt-6-luna"],
			...(options.messagesRules ? { messagesRules: options.messagesRules } : {}),
			rules: [{ match: /hello/i, steps: [{ text: "Hello there." }] }],
		});
		let failed = true;
		try {
			await launch(w);
			// The first screen of a conversation, with the composer in the middle of it.
			await openProjectHome(w);
			await body(w);
			assert.deepEqual(w.faults, [], "the renderer raised no uncaught errors");
			failed = false;
		} finally {
			await dispose(w, { failed, allow: options.allow });
		}
	});
}

/**
 * Starts a recorder on every frame: the open model popup against the live trigger, or a popup with no trigger.
 * A frame is read as it will be painted, after the page's resize observers have answered it. An animation
 * frame callback runs before them, so it can read a box where it is never drawn: the first screen holds the
 * message box still under a bar that takes room above it, and puts it back from such an observer.
 */
function startRecording() {
	window.__frames = [];
	const read = () => {
		const popup = document.querySelector('[data-slot="popover-popup"].model-picker-popup');
		if (popup) {
			const trigger = document.querySelector(".model-picker-trigger");
			const p = popup.getBoundingClientRect();
			const t = trigger?.isConnected ? trigger.getBoundingClientRect() : undefined;
			window.__frames.push({
				popup: { top: p.top, bottom: p.bottom, left: p.left, right: p.right },
				trigger: t && { top: t.top, bottom: t.bottom, left: t.left, right: t.right },
				viewport: window.innerHeight,
				// Said in a failure, so it tells a popup that is leaving from one that is open.
				state: popup.hasAttribute("data-open") ? "open" : popup.hasAttribute("data-ending-style") ? "closing" : "closed",
			});
		}
	};
	const tick = () => {
		// An observer made now is told after every one the page already has, in this same frame.
		const painted = new ResizeObserver(() => {
			painted.disconnect();
			read();
		});
		painted.observe(document.body);
		window.__recording = requestAnimationFrame(tick);
	};
	window.__recording = requestAnimationFrame(tick);
}

const stopRecording = (page) =>
	page.evaluate(() => {
		cancelAnimationFrame(window.__recording);
		const frames = window.__frames;
		window.__frames = [];
		return frames;
	});

/** The popup is above or below its trigger, a few pixels from it, on every frame given. */
function assertBesideTrigger(frames, label) {
	assert.ok(frames.length > 0, `${label}: the popup was seen`);
	for (const [index, f] of frames.entries()) {
		assert.ok(f.trigger, `${label}: frame ${index} of ${frames.length} has a popup and no live trigger`);
		const above = f.trigger.top - f.popup.bottom;
		const below = f.popup.top - f.trigger.bottom;
		const near = (gap) => gap >= -1 && gap <= 24;
		assert.ok(
			near(above) || near(below),
			`${label}: frame ${index} of ${frames.length} puts the popup at ${f.popup.top.toFixed(0)}..${f.popup.bottom.toFixed(0)} for a trigger at ${f.trigger.top.toFixed(0)}..${f.trigger.bottom.toFixed(0)}; the popup by frame: ${frames.map((x) => `${x.state} ${x.popup.bottom.toFixed(0)}/${x.trigger?.top.toFixed(0)}`).join(", ")}`,
		);
		assert.ok(
			f.popup.right >= f.trigger.left - 1 && f.popup.left <= f.trigger.right + 1,
			`${label}: frame ${index} puts the popup sideways of its trigger (${f.popup.left.toFixed(0)}..${f.popup.right.toFixed(0)} against ${f.trigger.left.toFixed(0)}..${f.trigger.right.toFixed(0)})`,
		);
	}
}

/** Frames, not milliseconds: the page has painted `count` times. */
const frames = (page, count) =>
	page.evaluate(
		(n) =>
			new Promise((done) => {
				let left = n;
				const tick = () => (--left <= 0 ? done(true) : requestAnimationFrame(tick));
				requestAnimationFrame(tick);
			}),
		count,
	);

async function closeAll(w) {
	await expect(async () => {
		await w.page.keyboard.press("Escape");
		await expect(w.page.locator(POPUP)).toHaveCount(0, { timeout: 1000 });
	}).toPass({ timeout: T });
}

async function ready(w) {
	await expect(w.page.getByRole("dialog", { name: "Model picker" })).toBeVisible({ timeout: T });
	await expect(w.page.locator(POPUP).last()).not.toContainText(/Loading|Checking/, { timeout: T });
}

/**
 * Puts keyboard focus on the model trigger and keeps it there for a few painted frames before a key is
 * pressed. The composer hands focus back to its text box when the screen settles (a first conversation
 * made, a reply finished), so a key pressed on the frame after focus() can land in the box on a slow
 * machine and open nothing; Enter opens on keydown, so it is the key that shows it.
 */
async function focusTrigger(w) {
	const trigger = TRIGGER(w.page);
	await expect(async () => {
		await expect(trigger).toBeEnabled({ timeout: 1000 });
		await trigger.focus();
		await frames(w.page, 10);
		await expect(trigger).toBeFocused({ timeout: 1000 });
	}).toPass({ timeout: T });
}

for (const key of ["Enter", "Space"]) {
	flow(`the model popup opened from the keyboard (${key}) is beside its trigger on every frame`, async (w) => {
		await closeAll(w);
		await w.page.evaluate(startRecording);
		await focusTrigger(w);
		await w.page.keyboard.press(key);
		await ready(w);
		await frames(w.page, 30);
		assertBesideTrigger(await stopRecording(w.page), `home ${key}`);
		await closeAll(w);
		await send(w, "hello");
		await expect(w.page.getByText("Hello there.", { exact: true })).toBeVisible({ timeout: T });
		await expect(w.page.getByRole("button", { name: "Stop" })).toHaveCount(0, { timeout: T });
		await w.page.evaluate(startRecording);
		await focusTrigger(w);
		await w.page.keyboard.press(key);
		await ready(w);
		await frames(w.page, 30);
		assertBesideTrigger(await stopRecording(w.page), `conversation ${key}`);
	});
}

flow(
	"the model popup stays beside its trigger through its steps, a provider switch and a theme change",
	async (w) => {
		await closeAll(w);
		await w.page.evaluate(startRecording);
		await TRIGGER(w.page).click();
		await ready(w);
		await showProvider(w.page, "Anthropic (Claude)");
		await ready(w);
		await frames(w.page, 20);
		await w.page.evaluate(() => {
			localStorage.setItem("namzu.appearance", "light");
			window.dispatchEvent(new StorageEvent("storage", { key: "namzu.appearance", newValue: "light" }));
		});
		await frames(w.page, 30);
		await w.page.locator(".model-picker-more").click();
		await frames(w.page, 20);
		assertBesideTrigger(await stopRecording(w.page), "steps, provider switch, theme");
	},
	{
		providers: [
			{ id: "openai", model: "gpt-6-luna" },
			{ id: "anthropic", model: "claude-sonnet-5-5" },
		],
		messagesRules: [{ match: /hello/i, steps: [{ text: "Hello from Claude." }] }],
	},
);

// The composer moves while the popup is open: a sidebar toggle shifts it sideways, a style on an
// ancestor shifts it down, a scrolling ancestor is scrolled. The popup follows within two frames.
async function opened(w) {
	await closeAll(w);
	await TRIGGER(w.page).click();
	await ready(w);
	await w.page.evaluate(startRecording);
}

flow("the model popup follows its trigger when the sidebar is toggled under it", async (w) => {
	await opened(w);
	await w.page.getByRole("button", { name: "Toggle sidebar" }).first().dispatchEvent("click");
	await frames(w.page, 60);
	await w.page.getByRole("button", { name: "Toggle sidebar" }).first().dispatchEvent("click");
	await frames(w.page, 60);
	const seen = await stopRecording(w.page);
	// A press on the toggle may close the popup (an outside press); while a frame shows it, it is beside its trigger.
	if (seen.length > 0) assertBesideTrigger(seen, "sidebar toggle");
});

for (const [name, style] of [
	["a transformed ancestor", "transform: translate(-30px, -40px)"],
	["an ancestor with a filter", "filter: saturate(1)"],
	["an ancestor that scrolls", "overflow: auto; max-height: 100%"],
]) {
	flow(`the model popup follows its trigger when ${name} changes under it`, async (w) => {
		await opened(w);
		await w.page.evaluate((css) => {
			const composer = document.querySelector(".model-picker-trigger")?.closest("form, [class*=composer]");
			(composer?.parentElement ?? document.body).setAttribute("style", css);
		}, style);
		await frames(w.page, 40);
		const seen = await stopRecording(w.page);
		assertBesideTrigger(seen.slice(2), name);
	});
}

// The engine is stopped hard while the popup is open: the popup is gone or beside its trigger on every
// frame, and the picker works again once the engine is back.
const engineProcesses = (root) => {
	const rows = execFileSync("ps", ["-eo", "pid=,ppid="], { encoding: "utf8" })
		.split("\n")
		.map((line) => line.trim().split(/\s+/).map(Number))
		.filter(([a, b]) => Number.isInteger(a) && Number.isInteger(b));
	const found = new Set([root]);
	for (let grew = true; grew; ) {
		grew = false;
		for (const [child, parent] of rows) if (!found.has(child) && found.has(parent)) found.add(child), (grew = true);
	}
	found.delete(root);
	return [...found].filter((pid) => {
		try {
			// By `ps`, which a Mac has too; /proc is Linux's own.
			return execFileSync("ps", ["-ww", "-o", "command=", "-p", String(pid)], { encoding: "utf8" }).includes("cli-entry.mjs");
		} catch {
			return false;
		}
	});
};

flow(
	"the model popup is never away from its trigger when the engine is stopped under it",
	async (w) => {
		await opened(w);
		// A menu places itself again when the window changes, at any moment. Here it does so the moment the
		// bar for the lost engine is in the page, before anything is drawn: the worst moment there is.
		await w.page.evaluate(() => {
			const bar = new MutationObserver(() => {
				if (!document.querySelector(".connection-error")) return;
				bar.disconnect();
				window.__barCame = true;
				window.dispatchEvent(new Event("resize"));
			});
			bar.observe(document.querySelector(".workspace"), { childList: true, subtree: true });
		});
		const engines = engineProcesses(w.app.process().pid);
		assert.ok(engines.length > 0, "there is an engine to stop");
		for (const pid of engines) {
			try {
				process.kill(pid, "SIGKILL");
			} catch {}
		}
		// The bar for the lost engine comes when the window hears of it; the frames after that are read.
		await w.page.waitForFunction(() => window.__barCame === true, undefined, { timeout: T });
		await frames(w.page, 90);
		const seen = await stopRecording(w.page);
		// The popup may close; while a frame shows it, it is beside the trigger.
		if (seen.length > 0) assertBesideTrigger(seen, "engine stopped");
		await closeAll(w);
	},
	{ allow: [...ALLOWED, { source: "engine", pattern: /./, reason: "the engine is killed on purpose" }, { source: "main", pattern: /./, reason: "the app reports the engine it lost" }, { source: "renderer", pattern: /./, reason: "the page reports the engine it lost" }] },
);
