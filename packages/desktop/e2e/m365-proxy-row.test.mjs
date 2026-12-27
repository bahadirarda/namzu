// The Microsoft 365 Copilot row in Settings > Models: Found, Not found, Needs its key,
// and Check again. A stand-in proxy on a loopback port answers; nothing leaves this computer.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject } from "./harness.mjs";

const NAME = "Microsoft 365 Copilot";
const shots = process.env.M365_ROW_SHOTS;

function startProxy(key) {
	const server = createServer((req, res) => {
		res.setHeader("content-type", "application/json");
		if (req.url === "/health") return res.end(JSON.stringify({ status: "ok" }));
		if (req.headers.authorization !== `Bearer ${key}`) {
			res.statusCode = 401;
			return res.end(JSON.stringify({ error: { code: "invalid_api_key", message: "bad key" } }));
		}
		if (req.url === "/v1/models") return res.end(JSON.stringify({ object: "list", data: [{ id: "m365-copilot" }] }));
		res.statusCode = 404;
		res.end("{}");
	});
	return new Promise((resolve) =>
		server.listen(0, "127.0.0.1", () =>
			resolve({
				url: `http://127.0.0.1:${server.address().port}`,
				close: () => new Promise((done) => { server.closeAllConnections(); server.close(() => done()); }),
			}),
		),
	);
}

test("the proxy row says Needs key, Connected and Not connected, and Check again looks again", { timeout: 240_000 }, async () => {
	const key = "proxy-key-fixture-value";
	let proxy = await startProxy(key);
	let world;
	let failed = true;
	try {
		world = await createWorld({
			env: { NAMZU_NETWORK: "off", NAMZU_M365_PROXY_URL: proxy.url },
			seed: (ctx) => writeFileSync(join(ctx.home, "config.yaml"), "network:\n  enabled: false\n"),
		});
		await launch(world);
		await openProject(world);
		const { page } = world;
		await page.getByRole("button", { name: "Settings", exact: true }).click();
		await page.getByRole("navigation", { name: "Settings sections" })
			.getByRole("button", { name: "Models", exact: true }).click();
		const row = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: NAME }) });
		await expect(row).toBeVisible();
		if (shots) mkdirSync(shots, { recursive: true });

		// A proxy that wants its key says so before any message is sent.
		await expect(row.locator(".models-row-status")).toHaveText("Needs key");
		await expect(row).toContainText("key you started it with");
		await layout(world, row, "needs-key");

		// The proxy is found, so the row's one control is its menu.
		await row.getByRole("button", { name: `More options for ${NAME}`, exact: true }).click();
		await page.getByRole("menuitem", { name: "Add proxy key", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: `Add a proxy key for ${NAME}` });
		await dialog.getByLabel(`${NAME} proxy key`).fill(key);
		await dialog.getByRole("button", { name: "Save key" }).click();
		await expect(dialog).toBeHidden();
		await expect(row.locator(".models-row-status")).toHaveText("Connected");
		await layout(world, row, "found");

		// The proxy stops: nothing changes until the person asks again.
		await proxy.close();
		await expect(row.locator(".models-row-status")).toHaveText("Connected");
		await row.getByRole("button", { name: `More options for ${NAME}`, exact: true }).click();
		await page.getByRole("menuitem", { name: "Check again", exact: true }).click();
		await expect(row.locator(".models-row-status")).toHaveText("Not connected");
		await expect(row).toContainText("Start it, then press Check again");
		await layout(world, row, "not-found");
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		try {
			if (world) await dispose(world, { failed });
		} finally {
			await proxy.close().catch(() => undefined);
		}
	}
});

// The row at a narrow and a wide window: nothing spills sideways and no two controls overlap.
async function layout(world, row, state) {
	for (const width of [1280, 760, 560]) {
		await world.app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setSize(w, 720), width);
		await expect.poll(() => world.page.evaluate(() => window.innerWidth)).toBeLessThanOrEqual(width);
		const audit = await row.evaluate((li) => {
			const box = li.getBoundingClientRect();
			const parts = [...li.querySelectorAll("h3, .models-row-status, .models-row-help, button")]
				.filter((el) => el.getBoundingClientRect().width > 0)
				.map((el) => ({ text: (el.textContent ?? "").trim().slice(0, 30), r: el.getBoundingClientRect() }));
			const spill = parts.filter(({ r }) => r.left < box.left - 1 || r.right > box.right + 1);
			const overlap = [];
			for (let i = 0; i < parts.length; i++)
				for (let j = i + 1; j < parts.length; j++) {
					const a = parts[i].r;
					const b = parts[j].r;
					if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)
						overlap.push([parts[i].text, parts[j].text]);
				}
			return { spill: spill.map((p) => p.text), overlap, scrolls: li.scrollWidth > li.clientWidth + 1 };
		});
		assert.deepEqual(audit, { spill: [], overlap: [], scrolls: false }, `${state} at ${width} wide`);
		if (shots) await row.screenshot({ path: join(shots, `${state}-${width}.png`) });
	}
}
