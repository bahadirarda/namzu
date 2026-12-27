// A newer engine is installed while the app runs and a reply is waiting on the person. The running
// project keeps its engine until the reply ends, then the app restarts it on the new engine by
// itself, once, with the conversation kept. About names the engine that runs and, while they differ,
// the installed one with "Use it now". Real engines, as in ux-engine-real.test.mjs: the engine inside
// the "installer" (A) is a staged command line of this checkout, B is the same folder one minor higher,
// both described and signed with the publisher's own functions and a throwaway key. No network beyond loopback.
//
// SLOW: staging and packing take about 90 seconds before the test. NAMZU_E2E_REAL_ENGINE_DIR=<dir> keeps them.
// Run: pnpm -r build && xvfb-run -a node --test e2e/engine-switch.test.mjs
import assert from "node:assert/strict";
import { cpSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { kernelJsonText, readKernelFacts } from "../scripts/kernel/facts.mjs";
import { parseTarget } from "../scripts/lean-cli.mjs";
import { assembleManifest, manifestBytes } from "../scripts/kernel/manifest.mjs";
import { packKernel } from "../scripts/kernel/pack.mjs";
import { makeKeyPair, privateKeyFromText, signManifest } from "../scripts/kernel/signing.mjs";
import { stageKernel } from "../scripts/kernel/stage.mjs";
import { execFileSync } from "node:child_process";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

const T = 60000;
const TARGET = `${process.platform}-${process.arch}`;
const WRITE = {
	match: /write the file/i,
	steps: [{ tool: "write", args: { path: "out.txt", content: "hello from the model\n" } }, { text: "Wrote out.txt." }],
};
const iso = (at) => new Date(at).toISOString().replace(/\.\d{3}Z$/u, "Z");

async function buildRelease(dir) {
	mkdirSync(dir, { recursive: true });
	const A = join(dir, "A");
	await stageKernel({ out: A, target: parseTarget(TARGET), log: () => {} });
	const a = JSON.parse(readFileSync(join(A, "package.json"), "utf8")).version;
	const [major, minor] = a.split(".").map(Number);
	const b = `${major}.${minor + 1}.0`;
	const B = join(dir, "B");
	rmSync(B, { recursive: true, force: true });
	cpSync(A, B, { recursive: true });
	const pj = join(B, "package.json");
	writeFileSync(pj, `${JSON.stringify({ ...JSON.parse(readFileSync(pj, "utf8")), version: b }, null, "\t")}\n`);
	writeFileSync(join(B, "kernel.json"), kernelJsonText(await readKernelFacts({ cliDir: B, target: parseTarget(TARGET) })));
	const feed = join(dir, "feed");
	mkdirSync(feed, { recursive: true });
	const packed = await packKernel({ kernelDir: B, outDir: join(dir, "pack", "B") });
	cpSync(packed.archive, join(feed, packed.entry.bundle.file));
	const key = makeKeyPair("t1");
	const bytes = manifestBytes(assembleManifest({ entries: [packed.entry], issuedAt: iso(Date.now() - 3_600_000), floor: a }));
	writeFileSync(join(feed, "kernel-latest.json"), bytes);
	writeFileSync(join(feed, "kernel-latest.json.sig"), signManifest(bytes, privateKeyFromText(key.privatePem), key.entry.id));
	writeFileSync(join(dir, "keys.json"), JSON.stringify({ id: key.entry.id, publicKey: key.entry.publicKey, versions: { A: a, B: b } }));
	writeFileSync(join(dir, "ready.json"), "{}");
}

let release;
let keepRelease = false;
before(
	async () => {
		const given = process.env.NAMZU_E2E_REAL_ENGINE_DIR;
		keepRelease = Boolean(given);
		const dir = given ?? mkdtempSync(join(tmpdir(), "namzu-switch-engines-"));
		if (!existsSync(join(dir, "ready.json"))) await buildRelease(dir);
		const keys = JSON.parse(readFileSync(join(dir, "keys.json"), "utf8"));
		release = { dir, A: join(dir, "A"), feed: join(dir, "feed"), key: { id: keys.id, publicKey: keys.publicKey }, v: keys.versions };
	},
	{ timeout: 900000 },
);
after(() => {
	if (release && !keepRelease) rmSync(release.dir, { recursive: true, force: true });
});

/** The feed on loopback; its answers wait until `gate` says so. */
async function startFeed() {
	const state = { requests: [], gate: undefined };
	const server = createServer(async (req, res) => {
		const name = decodeURIComponent((req.url ?? "").split("/").pop() ?? "");
		state.requests.push(name);
		await state.gate?.();
		const file = join(release.feed, name);
		if (name.includes("/") || !existsSync(file)) return void res.writeHead(404).end();
		res.writeHead(200, { "content-type": "application/octet-stream", "content-length": statSync(file).size });
		createReadStream(file).pipe(res);
	});
	await new Promise((done) => server.listen(0, "127.0.0.1", done));
	state.url = `http://127.0.0.1:${server.address().port}/`;
	state.close = () => {
		server.closeAllConnections();
		return new Promise((done) => server.close(done));
	};
	return state;
}

/** Node processes of this machine with their arguments. A Mac has no /proc: the same is read from ps. */
function processes() {
	if (process.platform === "darwin")
		return execFileSync("ps", ["-axww", "-o", "pid=,command="], { encoding: "utf8" })
			.split("\n")
			.flatMap((line) => {
				const match = /^\s*(\d+)\s+(.*)$/u.exec(line);
				return match ? [{ pid: match[1], argv: match[2].split(" ").filter(Boolean) }] : [];
			});
	const found = [];
	for (const pid of readdirSync("/proc").filter((n) => /^\d+$/u.test(n))) {
		try {
			found.push({ pid, argv: readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").filter(Boolean) });
		} catch {}
	}
	return found;
}

/** The folder a process works in; empty when it cannot be read (it has ended). */
function folderOf(pid) {
	try {
		if (process.platform !== "darwin") return readlinkSync(`/proc/${pid}/cwd`);
		const said = execFileSync("lsof", ["-a", "-p", pid, "-d", "cwd", "-Fn"], { encoding: "utf8" });
		return said.split("\n").find((line) => line.startsWith("n"))?.slice(1) ?? "";
	} catch {
		return "";
	}
}

/** Engine hosts running now, by the engine build they run on. */
function hosts(world) {
	const found = [];
	for (const { pid, argv } of processes()) {
		const entry = argv.find((arg) => /dist[\\/]bin\.js$/u.test(arg));
		if (!entry || !argv.includes("acp")) continue;
		const managed = /versions\/(\d+\.\d+\.\d+)\/dist\/bin\.js$/u.exec(entry);
		if (managed && entry.startsWith(world.userData)) found.push({ pid, engine: managed[1], cwd: folderOf(pid) });
		else if (entry === join(release.A, "dist", "bin.js")) found.push({ pid, engine: release.v.A, cwd: folderOf(pid) });
	}
	return found;
}
const on = (world, version) => hosts(world).filter((h) => h.engine === version);
/** Where the engines of one build work, one entry for each engine. */
const folders = (world, version) => on(world, version).map((h) => h.cwd).sort();

async function openSection(w, name, heading) {
	const sections = w.page.getByRole("navigation", { name: "Settings sections" });
	await expect(async () => {
		if ((await sections.count()) === 0) await w.page.getByRole("button", { name: "Settings", exact: true }).click();
		await expect(sections).toBeVisible({ timeout: 5000 });
	}).toPass({ timeout: T });
	await expect(async () => {
		await sections.getByRole("button", { name, exact: true }).click();
		await expect(w.page.getByRole("heading", { name: heading, exact: true }).first()).toBeVisible({ timeout: 5000 });
	}).toPass({ timeout: T });
}
const openAbout = (w) => openSection(w, "About", "About");
/** The line about a newer engine waiting is with the engine's own settings. */
const openEngineSettings = (w) => openSection(w, "Desktop app", "Namzu engine");

test("a newer engine installed during a reply is switched to once the reply ends; the engine settings say which is installed and About which runs", { timeout: 900000 }, async () => {
	const feed = await startFeed();
	const root = mkdtempSync(join(tmpdir(), "namzu-e2e-switch-"));
	const flag = join(root, "feed-open");
	feed.gate = async () => {
		while (!existsSync(flag)) await new Promise((resolve) => setTimeout(resolve, 50));
	};
	const w = await createWorld({
		keepRoot: root,
		noCli: true,
		rules: [WRITE],
		env: {
			NAMZU_KERNEL_TEST_PUBLIC_KEY: `${release.key.id}:${release.key.publicKey}`,
			NAMZU_KERNEL_FEED_URL: feed.url,
			NAMZU_KERNEL_FIRST_CHECK_MS: "300",
			NAMZU_KERNEL_TEST_BUNDLED_DIR: release.A,
			NAMZU_ENGINE_SWITCH: "1",
			NAMZU_ENGINE_SWITCH_LOOK_MS: "500",
		},
	});
	w.env.OPENAI_BASE_URL = `${w.model.url}/v1`;
	let failed = true;
	try {
		await launch(w);
		await openProject(w);
		// A reply that waits on the person: the project is busy until it is answered.
		await send(w, "please write the file");
		const accept = w.page.getByRole("button", { name: "Allow once", exact: true });
		await expect(accept).toBeVisible({ timeout: T });
		// Two engines run: the project's, and the app-wide one that holds settings, Pals and the scheduler
		// and starts once the first screen has been served. Each works in a folder of its own.
		await expect.poll(() => on(w, release.v.A).length, { timeout: T }).toBe(2);
		const running = folders(w, release.v.A);
		assert.equal(new Set(running).size, 2, `one engine for each folder, not ${JSON.stringify(running)}`);

		// The newer engine arrives now.
		writeFileSync(flag, "");
		await expect
			.poll(() => (existsSync(join(w.userData, "kernel", "state.json")) ? JSON.parse(readFileSync(join(w.userData, "kernel", "state.json"), "utf8")).pending : undefined), { timeout: 240000 })
			.toBe(release.v.B);

		// About: the running engine is the old one, and About carries no line or button about the newer one.
		await openAbout(w);
		const about = w.page.locator("#settings-content");
		await expect(about.getByText(release.v.A, { exact: true }).first()).toBeVisible();
		await expect(about.getByRole("button", { name: "Use it now" })).toHaveCount(0);
		await expect(about.getByText(/is installed\./)).toHaveCount(0);
		// The engine settings name the installed one and offer "Use it now".
		await openEngineSettings(w);
		await expect(about.getByText(`Version ${release.v.B} is installed. It starts when nothing is running.`)).toBeVisible({ timeout: T });
		// Pressed while a reply is open: nothing is asked and nothing is stopped; the line says what is waited for.
		await about.getByRole("button", { name: "Use it now" }).click();
		await expect(about.getByText(`Version ${release.v.B} is installed. It starts by itself when a reply or a question finishes.`)).toBeVisible({ timeout: T });
		await expect(w.page.getByText("Restart the engine now?")).toHaveCount(0);
		// Several looks pass and nothing is cut off.
		await new Promise((resolve) => setTimeout(resolve, 3000));
		assert.equal(on(w, release.v.B).length, 0, "no host runs on the new engine while the reply is open");
		assert.ok(on(w, release.v.A).length > 0, "the project still runs on the old one");

		// The reply ends; the engine is switched by itself.
		await w.page.getByRole("button", { name: "Close settings", exact: true }).click();
		await accept.click();
		// The project's engine is restarted first and the app-wide one after it, so for a moment no old engine
		// runs and only one new one does. The switch is over when both folders have their engine again.
		await expect.poll(() => folders(w, release.v.B), { timeout: T }).toEqual(running);
		await expect
			.poll(() => on(w, release.v.A).length, { timeout: T })
			.toBe(0)
			.catch((error) => {
				console.error("hosts left:", JSON.stringify(hosts(w)));
				throw error;
			});
		await expect(w.page.getByText("Wrote out.txt.").last()).toBeVisible({ timeout: T });

		// Once: no further restart follows, and About now shows the new engine and no offer.
		const after = on(w, release.v.B).map((h) => h.pid).sort();
		await new Promise((resolve) => setTimeout(resolve, 3000));
		assert.deepEqual(on(w, release.v.B).map((h) => h.pid).sort(), after);
		await openEngineSettings(w);
		await expect(about.getByRole("button", { name: "Use it now" })).toHaveCount(0);
		await expect(about.getByText(/is installed\./)).toHaveCount(0);
		await openAbout(w);
		await expect(about.getByText(release.v.B, { exact: true }).first()).toBeVisible({ timeout: T });
		failed = false;
	} finally {
		await feed.close().catch(() => undefined);
		await dispose(w, { failed });
	}
});
