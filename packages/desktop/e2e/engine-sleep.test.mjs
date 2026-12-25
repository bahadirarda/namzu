// Idle engines sleep and a conversation of a project whose engine slept still answers, against the
// real Electron app, the real CLI host and a scripted model. The idle time is set short by the
// environment so the test needs no real waiting of its own; the test awaits the app's own record.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/engine-sleep.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { addFolderFromSearch, createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const T = 60_000;

/** The engine processes the app has started: its own children running the CLI host's `acp --desktop`. */
function liveEngines(appPid) {
	const found = [];
	// A Mac has no /proc: the same parent and command line are read from ps.
	if (process.platform === "darwin") {
		for (const line of execFileSync("ps", ["-axww", "-o", "pid=,ppid=,command="], { encoding: "utf8" }).split("\n")) {
			const [pid, parent, ...command] = line.trim().split(/\s+/);
			if (Number(parent) === appPid && command.includes("acp") && command.includes("--desktop")) found.push(Number(pid));
		}
		return found;
	}
	for (const entry of readdirSync("/proc")) {
		if (!/^\d+$/.test(entry)) continue;
		try {
			const stat = readFileSync(`/proc/${entry}/stat`, "utf8");
			const parent = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
			if (parent !== appPid) continue;
			const command = readFileSync(`/proc/${entry}/cmdline`, "utf8").split("\0");
			if (command.includes("acp") && command.includes("--desktop")) found.push(Number(entry));
		} catch {
			// The process ended while it was being read.
		}
	}
	return found;
}

/** What the app wrote about itself, as the event names in order. */
function events(world) {
	const file = join(world.userData, "logs", "desktop.ndjson");
	if (!existsSync(file)) return [];
	return readFileSync(file, "utf8")
		.split("\n")
		.filter(Boolean)
		.flatMap((line) => {
			try {
				return [JSON.parse(line).eventName];
			} catch {
				return [];
			}
		});
}

test("idle engines sleep, and a conversation of a project that slept still answers", { timeout: 300_000 }, async () => {
	const world = await createWorld({
		rules: [
			{ match: /first question/i, steps: [{ text: "First answer." }] },
			{ match: /second question/i, steps: [{ text: "Second answer." }] },
		],
	});
	world.env = { NAMZU_DESKTOP_ENGINE_IDLE_MS: "3000" };
	const others = ["second", "third"].map((name) => {
		const folder = join(world.root, name);
		mkdirSync(join(folder, ".git"), { recursive: true });
		writeFileSync(join(folder, "namzu.config.json"), JSON.stringify({ sandbox: { enabled: false } }));
		return folder;
	});
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		for (const folder of others) await addFolderFromSearch(world, folder);
		await expect(world.page.locator(".project-row")).toHaveCount(3, { timeout: T });
		await send(world, "First question");
		await expect(world.page.getByText("First answer.", { exact: true })).toBeVisible({ timeout: T });
		await expect(world.page.getByRole("button", { name: "Copy reply" })).toBeVisible({ timeout: T });
		const appPid = world.app.process().pid;
		// The idle time is short, so an engine may already have gone to sleep by now: an engine that was
		// running is one still alive plus one the app recorded as put to sleep, whenever the count is read.
		const stopped = () => events(world).filter((name) => name === "namzu.desktop.engine_stopped").length;
		const started = liveEngines(appPid).length + stopped();
		assert.ok(started >= 3, `an engine for each of the three projects was running, saw ${started}`);

		// Nothing is touched now: every project engine stops by itself.
		await expect.poll(stopped, { timeout: 120_000, intervals: [500] }).toBeGreaterThanOrEqual(3);
		// The sidebar still shows all three projects and no error banner or notice appeared.
		await expect(world.page.locator(".project-row")).toHaveCount(3);
		await expect(world.page.getByText(/not connected|reconnect/i)).toHaveCount(0);

		// The next message starts the engine again and the conversation answers where it was.
		const woken = events(world).filter((name) => name === "namzu.desktop.engine_woke").length;
		await send(world, "Second question");
		await expect(world.page.getByText("Second answer.", { exact: true })).toBeVisible({ timeout: T });
		await expect(world.page.getByText("First answer.", { exact: true })).toBeVisible();
		assert.ok(
			events(world).filter((name) => name === "namzu.desktop.engine_woke").length > woken,
			"the engine was woken for the message",
		);
		assert.deepEqual(world.faults, [], "the renderer raised no uncaught errors");
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
