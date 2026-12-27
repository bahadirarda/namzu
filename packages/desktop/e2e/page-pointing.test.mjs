// Picking an element of a page and drawing on a picture of it, in the real app: what the scripts read
// of a real document, what a real picture of it shows, and whose message box takes it.
import assert from "node:assert/strict";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProjectHome } from "./harness.mjs";
import { ALLOWED } from "./log-allowlist.mjs";

const T = 60000;

// Every field a password may be shown in is drawn in one colour that nothing else has, so a picture
// that holds any of it has not painted the field out.
const SHOWN = "background:#ff00ff;color:#ff00ff;border:4px solid #ff00ff;width:160px;height:24px";
const SECRETS = [
	"SECRET-SHOWN",
	"SECRET-TYPED",
	"SECRET-HIDDEN",
	"SECRET-NAME",
	"SECRET-NOTE",
	"SECRET-FRAME",
];
const PAGE = `<!doctype html><title>Pointing fixture</title>
<body style="margin:0;background:#fff">
<div id="form" style="padding:20px;width:400px">
<button id="save" style="background:#0000ff;color:#fff;width:160px;height:40px;border:0">Save changes</button><br>
<input type="text" autocomplete="current-password" value="SECRET-SHOWN" style="${SHOWN}"><br>
<input type="password" value="SECRET-TYPED"><input type="hidden" value="SECRET-HIDDEN">
<input type="text" name="who" value="SECRET-NAME"><br>
<!-- A framework keeps what is typed into a text area as its content. -->
<textarea id="note">SECRET-NOTE</textarea><br>
<iframe style="border:0;width:300px;height:60px" srcdoc="<input type=text autocomplete=new-password value=SECRET-FRAME style='${SHOWN}'>"></iframe>
</div>
<script>
for (const type of ['mousedown', 'mouseup', 'click', 'keydown'])
	addEventListener(type, () => fetch('/heard?' + type), true)
</script>`;

/** A 2x2 PNG. */
const DOT = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DwHwwZ/v9n+M8AAB3yA/6pHvA3AAAAAElFTkSuQmCC",
	"base64",
);

/** Says to the clear view over the page what a person's pointer would. */
const clickOverPage = (app, at) =>
	app.evaluate(({ BrowserWindow }, { x, y, shift }) => {
		const view = BrowserWindow.getAllWindows()
			.flatMap((window) => window.contentView.children)
			.find((child) => child.webContents?.getURL().includes(encodeURIComponent('<div id="box">')));
		for (const type of ["mouseDown", "mouseUp"])
			view.webContents.sendInputEvent({
				type,
				x,
				y,
				button: "left",
				clickCount: 1,
				modifiers: shift ? ["shift"] : [],
			});
	}, at);
/** Runs `code` in the page itself. */
const inPage = (app, origin, code) =>
	app.evaluate(
		({ webContents }, [from, script]) =>
			webContents
				.getAllWebContents()
				.find((contents) => contents.getURL().startsWith(from))
				.executeJavaScript(script),
		[origin, code],
	);
const overlayReady = (app) =>
	app.evaluate(({ BrowserWindow }) =>
		BrowserWindow.getAllWindows()
			.flatMap((window) => window.contentView.children)
			.some(
				(child) =>
					child.webContents?.getURL().includes(encodeURIComponent('<div id="box">')) &&
					!child.webContents.isLoading(),
			),
	);

/** How many pixels of a picture are of the shown fields, of the button and of the grey paint. */
const colours = (app, url) =>
	app.evaluate(({ nativeImage }, data) => {
		const pixels = nativeImage.createFromDataURL(data).toBitmap();
		const found = { field: 0, button: 0, grey: 0 };
		for (let at = 0; at < pixels.length; at += 4) {
			const [blue, green, red] = [pixels[at], pixels[at + 1], pixels[at + 2]];
			if (red > 180 && blue > 180 && green < 90) found.field++;
			else if (blue > 180 && red < 90 && green < 90) found.button++;
			else if ([blue, green, red].every((value) => Math.abs(value - 128) < 10)) found.grey++;
		}
		return found;
	}, url);

test(
	"what is picked or drawn on a page goes once, to its own conversation, with no password in it",
	{ timeout: 420000 },
	async () => {
		const heard = [];
		const server = createServer((request, response) => {
			if (request.url.startsWith("/heard")) {
				heard.push(request.url.split("?")[1]);
				response.writeHead(204).end();
				return;
			}
			response.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" });
			response.end(PAGE);
		});
		await once(server.listen(0, "127.0.0.1"), "listening");
		const origin = `http://127.0.0.1:${server.address().port}`;
		const world = await createWorld({
			rules: [
				{ match: /^show the fixture/, steps: [{ text: `[Fixture page](${origin}/)` }] },
				{ match: /^second chat/, steps: [{ text: "Second reply." }] },
				{ match: /^about this page/, steps: [{ text: "I see it." }] },
			],
		});
		let failed = true;
		try {
			await launch(world);
			await world.app.evaluate(({ BrowserWindow }) => {
				for (const window of BrowserWindow.getAllWindows()) window.setSize(1900, 900);
			});
			await openProjectHome(world);
			const { page } = world;
			const pane = (index) => page.getByRole("region", { name: `Conversation group ${index}` });
			const say = async (index, text, reply) => {
				await pane(index).getByRole("textbox", { name: "Message Namzu" }).fill(text);
				await pane(index).getByRole("button", { name: "Send message" }).click();
				if (reply) await expect(pane(index).getByText(reply, { exact: true })).toBeVisible({ timeout: T });
			};
			// The pictures waiting in a conversation's message box.
			const pictures = (index) =>
				pane(index)
					.locator(".attachment-tile img")
					.evaluateAll((images) => images.map((image) => image.alt));

			await say(1, "show the fixture");
			await expect(pane(1).getByRole("link", { name: "Fixture page" })).toBeVisible({ timeout: T });
			await pane(1).getByRole("button", { name: "New conversation tab" }).click({ button: "right" });
			await page.getByRole("menuitem", { name: "New conversation to the right" }).click();
			await say(2, "second chat", "Second reply.");
			// The details panels leave no room for a page beside two conversations.
			for (const index of [1, 2])
				await pane(index).getByRole("button", { name: "Close the details panel" }).click();
			await pane(1).getByRole("link", { name: "Fixture page" }).click();
			const pick = page.locator("[data-page-pick]");
			await expect(pick).toBeEnabled({ timeout: T });
			await expect(page.getByRole("tab", { name: "Pointing fixture" })).toBeVisible({ timeout: T });

			// The person picks the text area, goes on with Shift, and picks the block that holds the fields.
			const note = await inPage(
				world.app,
				origin,
				"(({ x, y, width, height }) => ({ x: Math.round(x + width / 2), y: Math.round(y + height / 2) }))(document.getElementById('note').getBoundingClientRect())",
			);
			await pick.click();
			await expect.poll(() => overlayReady(world.app), { timeout: T }).toBe(true);
			await clickOverPage(world.app, { ...note, shift: true });
			await expect.poll(() => pictures(1), { timeout: T }).toEqual(["page-element.png"]);
			await clickOverPage(world.app, { x: 8, y: 8 });
			await expect
				.poll(() => pictures(1), { timeout: T })
				.toEqual(["page-element.png", "page-element.png"]);
			assert.deepEqual(await pictures(2), []);
			assert.deepEqual(heard, [], "the page heard the person's picking click");

			// And draws on a picture of the page, adding it as it is.
			await page.locator("[data-page-draw]").click();
			await page.getByRole("button", { name: "Add to message" }).click();
			await expect
				.poll(() => pictures(1), { timeout: T })
				.toEqual(["page-element.png", "page-element.png", "page-screenshot.png"]);
			assert.deepEqual(await pictures(2), []);

			await say(1, "about this page", "I see it.");
			const sent = JSON.stringify(
				world.model.requests.findLast((request) => JSON.stringify(request).includes("about this page")),
			);
			assert.equal(sent.split("<page-element>").length - 1, 2, "each picked element goes once");
			assert.equal(sent.split("<page-picture>").length - 1, 1, "the drawing goes once");
			assert.match(sent, /Save changes/);
			assert.match(sent, /textarea#note/);
			// The pane beside heard of every picture too, and had nothing to do with them.
			await expect(pane(2).getByRole("alert")).toHaveCount(0);
			for (const secret of SECRETS) assert.ok(!sent.includes(secret), `${secret} was sent`);
			const images = sent.match(/data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+/g) ?? [];
			assert.equal(images.length, 3);
			for (const image of images) {
				const found = await colours(world.app, image);
				assert.ok(found.button > 500, `the picture shows the button: ${JSON.stringify(found)}`);
				assert.equal(found.field, 0, "a shown password is in the picture");
				assert.ok(found.grey > 2000, `the fields are painted over: ${JSON.stringify(found)}`);
			}

			// A message that takes no more pictures keeps the drawing on screen and says why.
			const paths = Array.from({ length: 20 }, (_, index) => join(world.project, `dot-${index}.png`));
			for (const path of paths) writeFileSync(path, DOT);
			await world.app.evaluate((_electron, chosen) => {
				globalThis.__e2eDialog.open = chosen;
			}, paths);
			await pane(1).getByRole("button", { name: "Add", exact: true }).click();
			await page.getByRole("menuitem", { name: /Add files or photos/ }).click();
			await expect.poll(async () => (await pictures(1)).length, { timeout: T }).toBe(20);
			await page.locator("[data-page-draw]").click();
			const add = page.getByRole("button", { name: "Add to message" });
			await add.click();
			await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible({ timeout: T });
			await expect(add).toBeVisible();
			assert.equal((await pictures(1)).length, 20);

			// The page does hear a press that reaches it, so its silence above says something.
			assert.deepEqual(heard, []);
			await inPage(world.app, origin, "document.getElementById('save').click()");
			await expect.poll(() => heard, { timeout: T }).toContain("click");

			assert.deepEqual(world.faults, []);
			failed = false;
		} finally {
			await dispose(world, { failed, allow: ALLOWED });
			server.close();
		}
	},
);
