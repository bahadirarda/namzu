// The development servers of a project from the Browser pane, in the real app with the real CLI host
// and a scripted model: run, see the log, stop, restart, and a start that fails; a project with no
// server written down, found from its files; a server left by a killed engine, ended at the next
// start; and one nobody looked at for half an hour, stopped and started again on return. The servers
// are this flow's own, on free ports, and go with the app.
// Run this file alone, after `pnpm -r build`, from packages/desktop (test:e2e runs the whole suite):
// node --test --test-concurrency=1 e2e/dev-servers-pane.test.mjs
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import {
	addFolderFromSearch,
	createWorld,
	dispose,
	expect,
	launch,
	openProject,
	processesLeft,
	relaunch,
	send,
} from "./harness.mjs";

const T = 60000;

/** Whether the port can be had again: nothing of the flow's is left listening on it. */
const free = (port) =>
	new Promise((resolve) => {
		const server = createServer();
		server.once("error", () => resolve(false));
		server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
	});

/**
 * A free port below those a system hands out by itself (from 32768 on Linux, 49152 elsewhere). The app
 * and its engines ask for such ports all through a start: one of them, given back here before the
 * server runs, could be somebody else's by then, and the server would rightly be moved to the next.
 */
const freePort = async () => {
	for (;;) {
		const port = 20_000 + Math.floor(Math.random() * 12_000);
		if (await free(port)) return port;
	}
};

const SERVER = `const http = require('node:http')
const port = Number(process.env.PORT)
http.createServer((q, r) => r.end('<h1>Hello from web</h1>')).listen(port, '127.0.0.1', () => {
	console.log('\\x1b[32mready\\x1b[0m on port ' + port)
	console.error('TypeError: x is not a function')
})
`;

test("a project's server is run, read, stopped and restarted from the pane, and a failed start says why", { timeout: 360000 }, async () => {
	const web = await freePort();
	const typo = await freePort();
	const world = await createWorld({
		files: {
			".namzu/launch.json": JSON.stringify({
				configurations: [
					{ name: "web", runtimeExecutable: "node", runtimeArgs: ["server.js"], port: web },
					{ name: "typo", runtimeExecutable: "namzu-no-such-command", port: typo },
				],
			}),
			"server.js": SERVER,
		},
	});
	let failed = false;
	try {
		const { page } = await launch(world);
		await openProject(world);
		const pane = page.locator("[data-browser-pane]");
		await page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+B" : "Control+Shift+B");
		await expect(pane).toBeVisible({ timeout: T });

		const card = pane.locator("[data-dev-server-card]");
		const menu = page.getByRole("menu", { name: "Dev servers" });
		const openMenu = async () => {
			await pane.locator("[data-dev-servers]").click();
			await expect(menu).toBeVisible({ timeout: T });
		};
		const allow = () => page.getByRole("button", { name: "Allow once", exact: true }).click();
		const address = pane.locator(".browser-address");

		// Run asks first, as a command of the model's would, then the page is shown.
		await openMenu();
		await menu.getByRole("menuitemradio", { name: /^web, Stopped/ }).click();
		await expect(card).toContainText("Starting web", { timeout: T });
		await allow();
		await expect(address).toHaveValue(new RegExp(`localhost:${web}`), { timeout: T });
		await expect(card).toHaveCount(0);

		await pane.locator("[data-page-options]").click();
		await page.getByRole("menu", { name: "Page options" }).getByText("Show server log").click();
		const log = pane.getByRole("region", { name: "Server log" });
		await expect(log).toContainText("ready on port", { timeout: T });
		await expect(log.locator('[data-tone="error"]')).toHaveText("TypeError: x is not a function");

		await openMenu();
		await menu.getByRole("button", { name: "Stop web" }).click();
		await expect(card).toContainText("Stopped", { timeout: T });
		await page.keyboard.press("Escape");
		// Its last lines stay.
		await expect(log).toContainText("ready on port");

		await card.getByRole("button", { name: "Restart web" }).click();
		await allow();
		await expect(card).toHaveCount(0, { timeout: T });
		await expect(log).toContainText("ready on port", { timeout: T });

		await openMenu();
		await menu.getByRole("menuitemradio", { name: /^typo, Stopped/ }).click();
		await allow();
		await expect(card).toContainText("typo failed to start", { timeout: T });
		await expect(card).toContainText("was not found");
		await expect(card.getByRole("button", { name: "Ask Namzu" })).toBeVisible();

		// The person ran these: no reply was started for how they ended. The model hears of it with
		// the next message, so that one is its first request.
		await send(world, "What happened?");
		await expect(page.getByText("Scripted default reply.").first()).toBeVisible({ timeout: T });
		assert.equal(world.model.requests.length, 1);
		assert.match(JSON.stringify(world.model.requests[0]), /typo \(background job [a-z0-9]+\) exited with code 127/);
		assert.deepEqual(world.faults, []);
	} catch (error) {
		failed = true;
		throw error;
	} finally {
		await dispose(world, { failed });
	}
	for (const port of [web, typo]) assert.equal(await free(port), true, `port ${port} is still held`);
});

// The port is guessed from the build tool's configuration file, so the flow says it is of a kind whose
// usual port is free here.
const KINDS = [
	["angular.json", 4200],
	["astro.config.mjs", 4321],
	["gatsby-config.js", 8000],
	["vite.config.js", 5173],
];

test("a project with no server written down has it found in its files, written on Run and started", { timeout: 360000 }, async (t) => {
	let kind;
	for (const each of KINDS) if (!kind && (await free(each[1]))) kind = each;
	if (!kind) return t.skip("none of the usual ports is free on this machine");
	const [config, port] = kind;
	const world = await createWorld({
		files: {
			"package.json": JSON.stringify({ name: "found", scripts: { dev: "node server.js" } }),
			// The package manager asks no registry for a newer one of itself.
			".npmrc": "update-notifier=false\n",
			[config]: "",
			"server.js": SERVER,
		},
	});
	let failed = false;
	try {
		const { page } = await launch(world);
		await openProject(world);
		const pane = page.locator("[data-browser-pane]");
		await page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+B" : "Control+Shift+B");
		await expect(pane).toBeVisible({ timeout: T });

		const found = pane.locator('[data-dev-server-start="found"]');
		await expect(found).toContainText("npm run dev", { timeout: T });
		await expect(found).toContainText(`:${port}`);
		await found.getByRole("button", { name: "Back" }).click();
		// Asked for where the files tell of none, it says so and offers the conversation.
		const manifest = join(world.project, "package.json");
		const scripts = readFileSync(manifest, "utf8");
		writeFileSync(manifest, JSON.stringify({ name: "found" }));
		await pane.getByRole("button", { name: "Find a dev server" }).click();
		const none = pane.locator('[data-dev-server-start="none"]');
		await expect(none).toContainText("No dev server was found", { timeout: T });
		await expect(none.getByRole("button", { name: "Ask Namzu" })).toBeVisible();
		await none.getByRole("button", { name: "Back" }).click();
		writeFileSync(manifest, scripts);
		await pane.getByRole("button", { name: "Find a dev server" }).click();
		await found.getByRole("button", { name: "Run npm run dev" }).click();
		await page.getByRole("button", { name: "Allow once", exact: true }).click();
		await expect(pane.locator(".browser-address")).toHaveValue(new RegExp(`localhost:${port}`), { timeout: T });

		const written = JSON.parse(readFileSync(join(world.project, ".namzu", "launch.json"), "utf8"));
		assert.deepEqual(written.configurations, [
			{ name: "dev", runtimeExecutable: "npm", runtimeArgs: ["run", "dev"], port },
		]);
		// Finding and running it asked no model.
		assert.equal(world.model.requests.length, 0);
		assert.deepEqual(world.faults, []);
	} catch (error) {
		failed = true;
		throw error;
	} finally {
		await dispose(world, { failed });
	}
	assert.equal(await free(port), true, `port ${port} is still held`);
});

test("a server a killed engine leaves on its port is ended at the next start", { timeout: 360000, skip: process.platform === "win32" }, async (t) => {
	const port = await freePort();
	const world = await createWorld({
		files: {
			".namzu/launch.json": JSON.stringify({
				configurations: [{ name: "web", runtimeExecutable: "node", runtimeArgs: ["server.js"], port }],
			}),
			"server.js": SERVER,
		},
	});
	let failed = false;
	// The step in hand and the process groups of the noted servers: said, and the groups ended, when the
	// flow does not reach its end, by an error or by the runner's limit.
	let waiting = "the server to be run from the pane";
	let groups = [];
	const giveUp = () => {
		const left = processesLeft(world, groups);
		console.error(
			`e2e: the flow was waiting for ${waiting}. Still running:\n${left.map((line) => `  ${line}`).join("\n") || "  nothing of this flow"}`,
		);
		// A server nobody ended keeps the port, and whatever of the killed app it was started with.
		for (const group of groups) {
			try {
				process.kill(-group, "SIGKILL");
			} catch {}
		}
	};
	t.signal.addEventListener("abort", giveUp);
	try {
		const { page } = await launch(world);
		await openProject(world);
		const pane = page.locator("[data-browser-pane]");
		await page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+B" : "Control+Shift+B");
		await pane.getByRole("button", { name: "Run web" }).click({ timeout: T });
		await page.getByRole("button", { name: "Allow once", exact: true }).click();
		await expect(pane.locator(".browser-address")).toHaveValue(new RegExp(`localhost:${port}`), { timeout: T });

		waiting = "Namzu's note of the server";
		// Namzu's own note of the server says which of its processes runs it.
		const folder = join(world.home, "dev-servers");
		const noted = () => {
			try {
				const [name] = readdirSync(folder).filter((each) => each.endsWith(".json"));
				return JSON.parse(readFileSync(join(folder, name), "utf8"));
			} catch {
				return undefined;
			}
		};
		await expect.poll(() => noted()?.servers.length, { timeout: T }).toBe(1);
		const engine = noted().owner.pid;
		groups = noted().servers.map((server) => server.group);
		assert.equal(await free(port), false);
		// Both die at once, as in a crash: nothing is left to stop the server.
		const app = world.app.process();
		const gone = once(app, "exit");
		process.kill(engine, "SIGKILL");
		app.kill("SIGKILL");
		waiting = "the killed app to exit";
		await gone;
		assert.equal(await free(port), false);

		// Opening Namzu again starts an engine for the project, which ends what the last one left.
		waiting = "Namzu to open again";
		await relaunch(world);
		waiting = "the new engine to end the server the killed one left";
		await expect.poll(() => free(port), { timeout: T }).toBe(true);
		waiting = "the app to close";
	} catch (error) {
		failed = true;
		giveUp();
		throw error;
	} finally {
		await dispose(world, { failed });
		t.signal.removeEventListener("abort", giveUp);
	}
});

test("a server nobody looks at for half an hour is stopped, and starts again when the person is back", { timeout: 360000 }, async () => {
	const port = await freePort();
	const world = await createWorld({
		files: {
			".namzu/launch.json": JSON.stringify({
				configurations: [{ name: "web", runtimeExecutable: "node", runtimeArgs: ["server.js"], port }],
			}),
			"server.js": SERVER,
		},
	});
	let failed = false;
	try {
		const { page } = await launch(world);
		await openProject(world);
		const pane = page.locator("[data-browser-pane]");
		await page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+B" : "Control+Shift+B");
		await pane.getByRole("button", { name: "Run web" }).click({ timeout: T });
		await page.getByRole("button", { name: "Allow once", exact: true }).click();
		const address = pane.locator(".browser-address");
		await expect(address).toHaveValue(new RegExp(`localhost:${port}`), { timeout: T });
		assert.equal(await free(port), false);

		// Another folder's project comes on screen, and half an hour passes for the app's clock.
		const other = join(world.root, "elsewhere");
		mkdirSync(join(other, ".git"), { recursive: true });
		await addFolderFromSearch(world, other);
		await expect(page.locator(".sidebar-project-name", { hasText: "elsewhere" })).toBeVisible({ timeout: T });
		await world.app.evaluate(() => {
			const real = Date.now.bind(Date);
			Date.now = () => real() + 31 * 60_000;
		});
		await expect.poll(() => free(port), { timeout: 90_000 }).toBe(true);

		// Back at the page: the server starts on its port again, and nobody is asked.
		await page.locator(".sidebar-project-name", { hasText: /^project$/ }).click();
		await expect.poll(() => free(port), { timeout: T }).toBe(false);
		await expect(address).toHaveValue(new RegExp(`localhost:${port}`), { timeout: T });
		await expect(pane.locator("[data-dev-server-card]")).toHaveCount(0, { timeout: T });
		await expect(page.getByRole("button", { name: "Allow once", exact: true })).toHaveCount(0);
	} catch (error) {
		failed = true;
		throw error;
	} finally {
		await dispose(world, { failed });
	}
});
