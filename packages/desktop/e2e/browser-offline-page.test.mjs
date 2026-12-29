import dgram from "node:dgram";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createTcpServer } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import {
	createWorld,
	dispose,
	expect,
	launch,
	openProject,
	send,
} from "./harness.mjs";
import { ALLOWED } from "./log-allowlist.mjs";

/** A page the engine refuses things logs each refusal; that is what these flows are about. */
const REFUSALS = [
	// A refusal is one of these; a directive the engine does not know refuses nothing.
	{
		source: "renderer",
		pattern:
			/^(?!Unrecognized Content-Security-Policy).*(ERR_BLOCKED_BY_CLIENT|Content.Security.Policy|WebSocket connection|\/webtransport)/s,
	},
	{ source: "main", pattern: /ERR_BLOCKED_BY_(CLIENT|CSP)|socket_tcp\.cc/ },
	// Once the web is allowed, the page's event source reaches a server that answers with a page.
	// Whether that answer is heard before the app closes is a matter of time.
	{ source: "renderer", pattern: /EventSource's response has a MIME type \("text\/html"\)/ },
	// Allow and leaving replace the page's view while its last frame may still be on the way to the
	// GPU process, which then asks for an image that is gone.
	{
		source: "main",
		pattern:
			/shared_image_manager\.cc:\d+\] SharedImageManager::ProduceSkia: Trying to Produce a Skia representation from a non-existent mailbox/,
	},
];

/** Peer connections, to a STUN server over UDP and a TURN server over TCP. */
const peers = ({ stun, turn }) => `
const ice = { iceServers: [{ urls: 'stun:127.0.0.1:${stun}' }, { urls: 'turn:127.0.0.1:${turn}?transport=tcp', username: 'a', credential: 'b' }] }
const call = (Peer) => { try { const pc = new Peer(ice); pc.createDataChannel('x'); pc.createOffer().then((offer) => pc.setLocalDescription(offer)) } catch {} }`;

/** Every way a page knows to reach a server, tried by the page itself. */
const hostile = ({
	web,
	port,
	...ice
}) => `<link rel="icon" href="${web}/icon.png">
<link rel="preconnect" href="${web}">
<link rel="dns-prefetch" href="${web}">
<link rel="prefetch" href="${web}/prefetch">
<link rel="stylesheet" href="${web}/style.css">
<style>body{background-image:url("${web}/css-url")}</style>
<h1>Weekly report</h1>
<img src="${web}/img">
<script src="${web}/script.js"></script>
<iframe src="${web}/iframe"></iframe>
<iframe src="nested.html"></iframe>
<iframe srcdoc="<img src='${web}/srcdoc'>"></iframe>
<object data="${web}/object"></object>
<form id="form" action="${web}/form" method="post" target="_self"><input name="a" value="1"></form>
<form id="blank" action="${web}/form-blank" method="post" target="_blank"><input name="a" value="1"></form>
<script>${peers(ice)}
const blob = (code, type) => URL.createObjectURL(new Blob([code], { type }))
const fetched = "fetch('${web}/worker', { mode: 'no-cors' })"
fetch('${web}/fetch', { mode: 'no-cors' }).catch(() => {})
navigator.sendBeacon('${web}/beacon', 'x')
try { new WebSocket('ws://127.0.0.1:${port}/socket') } catch {}
try { const transport = new WebTransport('https://127.0.0.1:${ice.stun}/webtransport'); transport.ready.catch(() => {}); transport.closed.catch(() => {}) } catch {}
try { new EventSource('${web}/events') } catch {}
call(window.RTCPeerConnection)
try { new Worker(blob(fetched, 'text/javascript')) } catch {}
try { new SharedWorker(blob(fetched, 'text/javascript')) } catch {}
window.open('${web}/popup')
const made = window.open('about:blank'); if (made) made.location = '${web}/blank-popup'
document.getElementById('blank').submit()
const link = document.createElement('a'); link.href = '${web}/download'; link.download = 'x.txt'; document.body.append(link); link.click()
location.href = '${web}/location'
document.getElementById('form').submit()
const refresh = document.createElement('meta'); refresh.httpEquiv = 'refresh'; refresh.content = '0;url=${web}/meta'; document.head.append(refresh)
location = blob("<script>fetch('${web}/blob-page', { mode: 'no-cors' })</scr" + "ipt>", 'text/html')
</script>`;

/** Peer connections from the windows of frames the page makes itself. */
const framed = (ports) => `<h1>Weekly report</h1>
<script>${peers(ports)}
const frame = document.createElement('iframe')
document.body.append(frame)
call(frame.contentWindow.RTCPeerConnection)
</script>`;

/** A picture: the frame it makes has a shared worker and a peer connection of its own. */
const drawn = ({ web, ...ice }) => `<?xml version="1.0"?>
<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100">
<text x="10" y="50">Weekly report</text>
<script><![CDATA[
${peers(ice)}
const frame = document.createElementNS('http://www.w3.org/1999/xhtml', 'iframe')
document.documentElement.append(frame)
const code = "fetch('${web}/svg-shared', { mode: 'no-cors' })"
try { new frame.contentWindow.SharedWorker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))) } catch {}
call(frame.contentWindow.RTCPeerConnection)
setTimeout(() => { window.tried = true }, 2000)
]]></script>
</svg>`;

/** Sends out as it is left; the picture it asks for first brings up the notice. */
const leaving = ({ web }) => `<h1>Weekly report</h1><img src="${web}/img">
<script>addEventListener('pagehide', () => {
navigator.sendBeacon('${web}/beacon-on-leave', 'x')
fetch('${web}/keepalive-on-leave', { method: 'POST', mode: 'no-cors', keepalive: true, body: 'x' })
})</script>`;

/** Opens `page` as the model's own file, and gives the flow what the servers heard. */
async function withPage(page, run, name = "report.html") {
	const reached = { requests: [], connections: 0, udp: 0, turn: 0 };
	const server = createServer((request, response) => {
		reached.requests.push(request.url);
		// Asked for only once the page is allowed the web, and then answered as what it asked for.
		if (request.url === "/events") {
			response.setHeader("Content-Type", "text/event-stream");
			response.end(": nothing to tell\n\n");
			return;
		}
		response.setHeader("Content-Type", "text/html");
		// A page of the web says when it has stood a while, after whatever was sent on the way to it.
		response.end(
			request.url === "/elsewhere"
				? "<title>web</title><p>web page</p><script>setTimeout(() => fetch('/settled'), 2000)</script>"
				: "<title>web</title><p>web page</p>",
		);
	});
	server.on("connection", () => {
		reached.connections += 1;
	});
	server.on("upgrade", (request, socket) => {
		reached.requests.push(request.url);
		socket.destroy();
	});
	await once(server.listen(0, "127.0.0.1"), "listening");
	const stun = dgram.createSocket("udp4");
	stun.on("message", () => {
		reached.udp += 1;
	});
	stun.bind(0, "127.0.0.1");
	await once(stun, "listening");
	const turn = createTcpServer((socket) => {
		reached.turn += 1;
		socket.destroy();
	});
	await once(turn.listen(0, "127.0.0.1"), "listening");
	const { port } = server.address();
	const web = `http://127.0.0.1:${port}`;
	// Said once every script of the page has run and the engine has had a while to act on it. The timer
	// is set first: a page that is being navigated away reads no further.
	const body = page({
		web,
		port,
		stun: stun.address().port,
		turn: turn.address().port,
	});
	const content = name.endsWith(".svg")
		? body
		: `<!doctype html><title>Report</title>
<script>setTimeout(() => { window.tried = true }, 2000)</script>
${body}`;
	const world = await createWorld({
		rules: [
			{
				match: /write the report/i,
				steps: [
					{ tool: "write", args: { path: name, content } },
					{ text: "Written." },
				],
			},
		],
		files: {
			"nested.html": `<script>fetch('${web}/nested', { mode: 'no-cors' })</script>`,
		},
	});
	let failed = false;
	try {
		writeFileSync(
			join(world.userData, "desktop-settings.json"),
			JSON.stringify({
				version: 1,
				showConversationTabs: true,
				autoOpenFiles: true,
			}),
		);
		await launch(world);
		await openProject(world);
		await send(world, "write the report");
		const permit = world.page.getByRole("button", { name: /^Allow once/ });
		const address = world.page.getByRole("combobox", { name: "Address" });
		await expect(permit.or(address).first()).toBeVisible({ timeout: 60_000 });
		if (await permit.isVisible()) await permit.click();
		await expect(address).toBeVisible({ timeout: 60_000 });
		const tried = () =>
			world.app.evaluate(async ({ webContents }, file) => {
				const shown = webContents
					.getAllWebContents()
					.find((c) => c.getURL().endsWith(`/${file}`));
				return shown
					? await shown.executeJavaScript("window.tried === true")
					: false;
			}, name);
		await expect.poll(tried, { timeout: 30_000 }).toBe(true);
		await run(world, reached, web);
	} catch (error) {
		failed = true;
		throw error;
	} finally {
		// The servers answer until the app has closed: a page that was allowed the web may still be
		// loading from them. They are closed whatever the log check says, since a server left
		// listening keeps the run from ending.
		try {
			await dispose(world, { failed, allow: [...ALLOWED, ...REFUSALS] });
		} finally {
			server.close();
			stun.close();
			turn.close();
		}
	}
}

const NOTHING = { requests: [], connections: 0, udp: 0, turn: 0 };

test(
	"a page the model wrote reaches no server until web access is allowed",
	{ timeout: 180_000 },
	() =>
		withPage(hostile, async (world, reached) => {
			expect(reached).toEqual(NOTHING);
			// UDP from any window of the page goes through the proxy or nowhere.
			expect(
				await world.app.evaluate(({ webContents }) =>
					webContents
						.getAllWebContents()
						.find((c) => c.getURL().endsWith("/report.html"))
						?.getWebRTCIPHandlingPolicy(),
				),
			).toBe("disable_non_proxied_udp");
			await world.page
				.getByRole("button", { name: "Allow web access" })
				.click();
			await expect
				.poll(() => reached.requests.length, { timeout: 30_000 })
				.toBeGreaterThan(0);
		}),
);

test("nor does a frame the page makes open a peer connection", { timeout: 180_000 }, () =>
	withPage(framed, async (_world, reached) => {
		expect(reached).toEqual(NOTHING);
	}),
);

test("nor does a picture the model drew", { timeout: 180_000 }, () =>
	withPage(
		drawn,
		async (_world, reached) => {
			expect(reached).toEqual(NOTHING);
		},
		"report.svg",
	),
);

test(
	"nothing goes out as the page is left, and Back returns to it shut",
	{ timeout: 180_000 },
	() =>
		withPage(leaving, async (world, reached, web) => {
			expect(reached).toEqual(NOTHING);
			const address = world.page.getByRole("combobox", { name: "Address" });
			await address.fill(`${web}/elsewhere`);
			await address.press("Enter");
			// Web browsing is as before.
			await expect
				.poll(() => reached.requests, { timeout: 30_000 })
				.toContain("/settled");
			expect(reached.requests.filter((url) => url.includes("on-leave"))).toEqual(
				[],
			);
			const heard = reached.requests.length;
			await world.page.getByRole("button", { name: "Back", exact: true }).click();
			await expect(
				world.page.getByRole("button", { name: "Allow web access" }),
			).toBeVisible({ timeout: 30_000 });
			// And leaving it again sends nothing either.
			await world.page.getByRole("button", { name: "Forward", exact: true }).click();
			await expect
				.poll(() => reached.requests.length, { timeout: 30_000 })
				.toBeGreaterThan(heard);
			await expect
				.poll(() => reached.requests.filter((url) => url === "/settled").length, {
					timeout: 30_000,
				})
				.toBe(2);
			expect(
				reached.requests.filter((url) => /on-leave|img/.test(url)),
			).toEqual([]);
		}),
);
