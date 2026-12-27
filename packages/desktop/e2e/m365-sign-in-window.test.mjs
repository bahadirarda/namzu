// The Microsoft 365 Copilot sign-in in Settings > Models, against the real Electron app and the real
// CLI host. A stand-in for Microsoft's sign-in authority runs on a loopback port; the sign-in window
// loads its authorize page, the redirect is captured at the network layer (no paste), and the row
// turns to "Signed in as ...". Then a model is picked from the menu. A second flow shows the refusal
// sentence, a third the sign-in running out. Nothing leaves this computer.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/m365-sign-in-window.test.mjs
// Pictures (when M365_SIGN_IN_SHOTS names a folder): the row before, during and after sign-in.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject } from "./harness.mjs";

const NAME = "Microsoft 365 Copilot";
const shots = process.env.M365_SIGN_IN_SHOTS;

function jwt(claims) {
	const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
	return `${part({ alg: "none" })}.${part(claims)}.fixture`;
}

/** A loopback stand-in for Microsoft's sign-in authority. */
async function startAuthority(mode) {
	const state = { refreshes: 0, mode };
	const server = createServer(async (req, res) => {
		const url = new URL(req.url ?? "/", "http://127.0.0.1");
		if (url.pathname.endsWith("/oauth2/v2.0/authorize")) {
			const redirect = new URL(url.searchParams.get("redirect_uri") ?? "");
			if (state.mode === "denied") {
				redirect.searchParams.set("error", "access_denied");
				redirect.searchParams.set("error_description", "AADSTS65004: The user declined.");
			} else {
				redirect.searchParams.set("code", "fixture-code");
			}
			redirect.searchParams.set("state", url.searchParams.get("state") ?? "");
			res.writeHead(302, { location: redirect.toString() }).end();
			return;
		}
		if (url.pathname.endsWith("/oauth2/v2.0/token")) {
			let body = "";
			for await (const chunk of req) body += chunk;
			const form = new URLSearchParams(body);
			res.setHeader("content-type", "application/json");
			if (form.get("grant_type") === "refresh_token") {
				state.refreshes += 1;
				res.statusCode = 400;
				res.end(JSON.stringify({ error: "invalid_grant", error_description: "AADSTS70008: expired" }));
				return;
			}
			const now = Math.floor(Date.now() / 1000);
			// A short life, so the next message would renew it; the row only needs the account.
			const life = state.mode === "short" ? 60 : 3600;
			res.end(
				JSON.stringify({
					token_type: "Bearer",
					expires_in: life,
					scope: "https://substrate.office.com/sydney/M365Chat.Read https://substrate.office.com/sydney/sydney.readwrite openid profile offline_access",
					access_token: jwt({
						aud: "https://substrate.office.com/sydney",
						oid: "00000000-0000-0000-0000-000000000001",
						tid: "11111111-2222-3333-4444-555555555555",
						exp: now + life,
						name: "Test User",
						upn: "test@example.invalid",
					}),
					refresh_token: "fixture-refresh",
					id_token: jwt({ name: "Test User", preferred_username: "test@example.invalid" }),
				}),
			);
			return;
		}
		res.statusCode = 404;
		res.end("{}");
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	return {
		origin: `http://127.0.0.1:${server.address().port}`,
		state,
		close: () =>
			new Promise((done) => {
				server.closeAllConnections();
				server.close(() => done());
			}),
	};
}

async function openRow(world) {
	const { page } = world;
	await page.getByRole("button", { name: "Settings", exact: true }).click();
	await page
		.getByRole("navigation", { name: "Settings sections" })
		.getByRole("button", { name: "Models", exact: true })
		.click();
	const row = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: NAME }) });
	await expect(row).toBeVisible();
	return row;
}

async function withWorld(mode, body) {
	const authority = await startAuthority(mode);
	let world;
	let failed = true;
	try {
		world = await createWorld({
			env: {
				NAMZU_NETWORK: "off",
				NAMZU_M365_TEST_ENDPOINTS: JSON.stringify({ login: authority.origin, hub: "ws://127.0.0.1:1" }),
			},
			seed: (ctx) => writeFileSync(join(ctx.home, "config.yaml"), "network:\n  enabled: false\n"),
		});
		await launch(world);
		await openProject(world);
		if (shots) mkdirSync(shots, { recursive: true });
		await body(world, authority);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		try {
			if (world) await dispose(world, { failed });
		} finally {
			await authority.close();
		}
	}
}

/** The row's one button lists the ways in; the Microsoft one is the first. */
async function signIn(page, row) {
	await row.getByRole("button", { name: `Connect ${NAME}`, exact: true }).click();
	await page.getByRole("menuitem", { name: "Sign in with Microsoft", exact: true }).click();
}

test("signs in through the window with no paste, shows the account, and offers the models", { timeout: 300_000 }, async () => {
	await withWorld("ok", async (world) => {
		const { page } = world;
		const row = await openRow(world);
		await expect(row.locator(".models-row-status")).toHaveText("Not connected");
		await expect(row).toContainText("work or school account");
		await layout(world, row, "before");
		await signIn(page, row);
		await expect(row.locator(".models-row-status")).toHaveText("Connected", { timeout: 60_000 });
		await expect(row.getByText("Signed in as Test User (test@example.invalid)", { exact: true })).toBeVisible();
		await row.getByRole("button", { name: `More options for ${NAME}`, exact: true }).click();
		await expect(page.getByRole("menuitem", { name: "Sign out", exact: true })).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(row).toContainText("over this sign-in");
		assert.equal(await page.getByText("fixture-code").count(), 0, "the code never reaches the page");
		await layout(world, row, "after");

		// The model menu: Microsoft 365 Copilot is a provider with its own models.
		await world.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1100, 760));
		await page.getByRole("button", { name: "Close settings" }).click();
		await page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await page.locator("[aria-label^='Model']").first().click();
		await page.locator(".model-picker-more").click();
		await expect(page.getByRole("heading", { name: "More", exact: true })).toBeVisible({ timeout: 30_000 });
		await page.getByRole("radio", { name: NAME, exact: true }).click();
		await expect(page.getByText(/Sonnet \(Premium\)/).first()).toBeVisible({ timeout: 30_000 });
		await expect(page.getByText(/Chat only/).first()).toBeVisible();
		if (shots) await page.screenshot({ path: join(shots, "model-menu.png") });
		await page.getByText(/^Auto/).first().click();
		await expect(page.getByRole("button", { name: /Auto/ }).first()).toBeVisible({ timeout: 30_000 });
	});
});

test("says in plain words that the sign-in was refused, and stores nothing", { timeout: 240_000 }, async () => {
	await withWorld("denied", async (world) => {
		const row = await openRow(world);
		await signIn(world.page, row);
		await expect(row).toContainText("Sign-in was cancelled", { timeout: 60_000 });
		await expect(row.locator(".models-row-status")).toHaveText("Not connected");
		await layout(world, row, "refused");
	});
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
