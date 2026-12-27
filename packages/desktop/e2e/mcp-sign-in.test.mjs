import assert from "node:assert/strict";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, send } from "./harness.mjs";

async function startToolServer() {
	let origin;
	const token = "fixture-access-token";
	const server = createServer(async (request, response) => {
		let body = "";
		for await (const chunk of request) body += chunk;
		const path = new URL(request.url, origin).pathname;
		const json = (status, value, headers = {}) =>
			response.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(value));
		switch (path) {
			case "/.well-known/oauth-protected-resource/mcp":
				return json(200, { resource: `${origin}/mcp`, authorization_servers: [origin] });
			case "/.well-known/oauth-authorization-server":
				return json(200, {
					issuer: origin,
					authorization_endpoint: `${origin}/authorize`,
					token_endpoint: `${origin}/token`,
					registration_endpoint: `${origin}/register`,
					response_types_supported: ["code"],
					grant_types_supported: ["authorization_code"],
					code_challenge_methods_supported: ["S256"],
				});
			case "/register":
				return json(201, { ...JSON.parse(body), client_id: "fixture-client", token_endpoint_auth_method: "none" });
			case "/token": {
				const form = new URLSearchParams(body);
				if (form.get("code") !== "fixture-code" || !form.get("code_verifier"))
					return json(400, { error: "invalid_grant" });
				return json(200, { access_token: token, token_type: "Bearer" });
			}
			case "/mcp": {
				if (request.method !== "POST") return response.writeHead(405).end();
				if (request.headers.authorization !== `Bearer ${token}`)
					return json(401, {}, { "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"` });
				const { id, method } = JSON.parse(body);
				const reply = (result) => json(200, { jsonrpc: "2.0", id, result });
				if (method === "initialize") return reply({
					protocolVersion: "2025-06-18", capabilities: { tools: {} },
					serverInfo: { name: "calendar-fixture", version: "1.0.0" },
				});
				if (method === "tools/list") return reply({ tools: [{
					name: "agenda", description: "Read the agenda",
					inputSchema: { type: "object", properties: {} },
					annotations: { readOnlyHint: true },
				}] });
				if (method === "notifications/initialized") return response.writeHead(202).end();
				return json(200, { jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } });
			}
			default:
				return response.writeHead(404).end();
		}
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	origin = `http://127.0.0.1:${server.address().port}`;
	return {
		endpoint: `${origin}/mcp`, token,
		close: () => new Promise((resolve) => {
			server.close(resolve);
			server.closeAllConnections();
		}),
	};
}

test("authorizes a tool server from its page and offers its tool on the next send", { timeout: 120_000 }, async () => {
	const server = await startToolServer();
	let world;
	let failed = true;
	try {
		world = await createWorld({
			answerHistory: true,
			seed: (w) => writeFileSync(join(w.home, "config.yaml"), `network: { enabled: false }\nmcpServers:\n  calendar:\n    url: ${server.endpoint}\n    alwaysLoad: true\n`),
			rules: [{ match: /check agenda/i, steps: [{ text: "Calendar is ready." }] }],
		});
		await launch(world);
		await world.app.evaluate(({ shell }) => {
			globalThis.toolSignInUrl = undefined;
			shell.openExternal = async (url) => { globalThis.toolSignInUrl = url; };
		});
		await openProject(world);
		await send(world, "Check agenda before sign-in");
		const page = world.page;
		// The reply runs without the server that wants a sign-in, and one line above the box names it.
		await expect(page.getByText("Calendar is ready.", { exact: true })).toBeVisible();
		await expect(page.getByText("“calendar” isn’t connected, so Namzu is working without its tools.")).toBeVisible();
		// The Plugins page lists the connectors; a connector's page says where it stands and offers Sign in and Test.
		await page.locator("aside.sidebar").getByRole("button", { name: "Plugins", exact: true }).click();
		await page.getByRole("button", { name: "Open calendar", exact: true }).click();
		const row = page.locator(".customize-panel");
		// The page asks the engine where the connector stands, which has to try the server first.
		// Its Status row reads the state with the reason under it, in the same cell.
		const status = row.locator("dt", { hasText: /^Status$/ }).locator("+ dd");
		await expect(status).toHaveText("Needs sign-inThis server needs authorization.", { timeout: 60_000 });
		await expect(status.getByText("This server needs authorization.", { exact: true })).toBeVisible();
		await expect(row.getByRole("button", { name: "Test", exact: true })).toBeVisible();
		await row.getByRole("button", { name: "Sign in", exact: true }).click();
		await expect(row.getByRole("button", { name: "Cancel sign-in" })).toBeVisible();
		const authorization = new URL(await world.app.evaluate(() => globalThis.toolSignInUrl));
		const callback = new URL(authorization.searchParams.get("redirect_uri"));
		callback.searchParams.set("code", "fixture-code");
		callback.searchParams.set("state", authorization.searchParams.get("state"));
		assert.equal((await fetch(callback)).status, 200);
		await expect(row.getByText("Connected", { exact: true })).toBeVisible({ timeout: 60_000 });
		await expect(row.getByText("Signed in. Tools are available from the next turn.", { exact: true })).toBeVisible();
		await expect(row.getByRole("button", { name: "Sign out" })).toBeVisible();
		const content = await page.locator("body").textContent();
		assert.ok(!content.includes(server.token));
		assert.ok(!content.includes(authorization.search));
		await page.locator("aside.sidebar").getByRole("button", { name: "New conversation", exact: true }).first().click();
		await send(world, "Check agenda after sign-in");
		await expect(page.getByText("Calendar is ready.", { exact: true })).toBeVisible();
		// The server's tool is offered to the model by name (loaded on demand) only from the message after sign-in.
		assert.equal(world.model.requests.length, 2);
		assert.ok(!JSON.stringify(world.model.requests[0]).includes("mcp__calendar__agenda"));
		assert.ok(JSON.stringify(world.model.requests[1]).includes("mcp__calendar__agenda"));
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		try {
			if (world) await dispose(world, { failed });
		} finally {
			await server.close();
		}
	}
});

test("connects a tool server from its row: the row says its state, can be taken back and keeps the focus", { timeout: 120_000 }, async () => {
	const server = await startToolServer();
	let world;
	let failed = true;
	try {
		world = await createWorld({
			seed: (w) => writeFileSync(join(w.home, "config.yaml"), `network: { enabled: false }\nmcpServers:\n  calendar:\n    url: ${server.endpoint}\n    alwaysLoad: true\n`),
			rules: [{ match: /check agenda/i, steps: [{ text: "Calendar is ready." }] }],
		});
		await launch(world);
		await world.app.evaluate(({ shell }) => {
			globalThis.toolSignInUrl = undefined;
			shell.openExternal = async (url) => { globalThis.toolSignInUrl = url; };
		});
		await openProject(world);
		const page = world.page;
		// A reply tries the server, so the app knows that it wants a sign-in.
		await send(world, "Check agenda before sign-in");
		await expect(page.getByText("Calendar is ready.", { exact: true })).toBeVisible();
		await page.locator("aside.sidebar").getByRole("button", { name: "Plugins", exact: true }).click();
		const row = page.locator(".plugins-item", { has: page.getByRole("button", { name: "Open calendar", exact: true }) });
		// The row says only its state; why is on the connector's page and read out with the row.
		await expect(row.getByText("Needs sign-in", { exact: true })).toBeVisible({ timeout: 60_000 });
		await expect(row.getByText("This server needs authorization.", { exact: true })).toHaveClass("sr-only");
		await row.getByRole("button", { name: "Connect calendar", exact: true }).click();
		const cancel = row.getByRole("button", { name: "Cancel sign-in to calendar", exact: true });
		await expect(cancel).toBeEnabled({ timeout: 60_000 });
		await expect(page.getByText("Complete the sign-in to “calendar” in your browser.", { exact: true })).toBeVisible();
		// Taking it back leaves the row as it was, with Connect again.
		await cancel.click();
		await expect(row.getByRole("button", { name: "Connect calendar", exact: true })).toBeEnabled({ timeout: 60_000 });
		await world.app.evaluate(() => { globalThis.toolSignInUrl = undefined; });
		await row.getByRole("button", { name: "Connect calendar", exact: true }).click();
		await expect(cancel).toBeEnabled({ timeout: 60_000 });
		await expect.poll(() => world.app.evaluate(() => globalThis.toolSignInUrl ?? ""), { timeout: 60_000 }).not.toBe("");
		const authorization = new URL(await world.app.evaluate(() => globalThis.toolSignInUrl));
		const callback = new URL(authorization.searchParams.get("redirect_uri"));
		callback.searchParams.set("code", "fixture-code");
		callback.searchParams.set("state", authorization.searchParams.get("state"));
		assert.equal((await fetch(callback)).status, 200);
		await expect(row.getByText("Connected", { exact: true })).toBeVisible({ timeout: 60_000 });
		await expect(row.getByRole("button", { name: /^(Connect|Cancel sign-in to) calendar$/ })).toHaveCount(0);
		// The button that had the focus is gone: the focus stays with its row.
		await expect(row.getByRole("button", { name: "Open calendar", exact: true })).toBeFocused();
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		try {
			if (world) await dispose(world, { failed });
		} finally {
			await server.close();
		}
	}
});
