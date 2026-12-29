// The sources a reply rests on, against the real Electron app, the real CLI host and a scripted
// Messages-wire service that reports web and document citations. No network, no paid model.
//   (a) a pill at each cited passage, the numbered Sources list under the reply and nothing that
//       names the pages again, the reply's own closing list of addresses included;
//   (b) "Copy with citations" puts the reply and its Sources list on the clipboard;
//   (c) a reply that cited nothing shows neither, and the page holds at 900 px.
// Run: pnpm --filter @namzu/desktop build && cd packages/desktop && xvfb-run -a node --test --test-concurrency=1 e2e/reply-citations.test.mjs
// Pictures go to NAMZU_E2E_CITATION_SHOTS (setting it turns pictures on), else e2e-pictures/reply-citations/.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProjectHome, picture, pictureDir, repoRoot, send } from "./harness.mjs";

const SHOTS = pictureDir(process.env.NAMZU_E2E_CITATION_SHOTS, resolve(repoRoot, "e2e-pictures/reply-citations"));

const WEB = (url, title, text) => ({ type: "web_search_result_location", url, title, cited_text: text, encrypted_index: "e" });
const PARK = WEB("https://www.example.org/park", "Park hours", "The park opens at nine.");
const TICKETS = WEB("https://example.org/tickets", "Tickets", "Tickets cost five.");
const GUIDE = WEB("https://other.test/guide", "A very long guide title that goes on and on to prove the list wraps at a narrow width", "Free on Sundays.");
const LEASE = { type: "page_location", cited_text: "the term is five years", document_index: 0, document_title: "lease.pdf", start_page_number: 3, end_page_number: 3 };
const BLOCKS = [
	{ text: "The park opens at nine.", citations: [PARK] },
	{ text: "\n\nTickets cost five and Sundays are free.", citations: [TICKETS, GUIDE, PARK] },
	{ text: "\n\nThe lease runs five years.", citations: [LEASE] },
	{ text: "\n\nSources:\n- https://www.example.org/park\n- https://example.org/tickets\n- https://other.test/guide" },
];

async function size(w, width, height) {
	await w.app.evaluate(
		({ BrowserWindow }, [x, y]) => {
			for (const win of BrowserWindow.getAllWindows()) win.setSize(x, y);
		},
		[width, height],
	);
}

test("a reply shows its sources, copies with them, and holds at 900 px", { timeout: 240000 }, async () => {
	const world = await createWorld({
		providers: [{ id: "anthropic", model: "claude-sonnet-5-5" }],
		messagesModels: ["claude-sonnet-5-5"],
		messagesRules: [
			{ match: /when does the park open/, steps: [{ blocks: BLOCKS }] },
			{ match: /say hello/, steps: [{ text: "Hello there." }] },
		],
	});
	let failed = true;
	try {
		await launch(world);
		await openProjectHome(world);
		const { page } = world;
		mkdirSync(SHOTS, { recursive: true });
		await send(world, "when does the park open");
		// The first reply waits for the engine to start.
		await expect(page.locator(".message.assistant .message-body").first()).toContainText("The lease runs five years.", { timeout: 60000 });

		const sources = page.locator("[data-reply-sources]");
		await expect(sources).toBeVisible();
		// Under the reply there is the numbered list alone: pages first, the document after a divider.
		await expect(sources.locator(".citation-pill")).toHaveCount(0);
		const items = sources.locator(".reply-sources-list > li:not(.reply-sources-divider)");
		await expect(items).toHaveCount(4);
		await expect(items.nth(0)).toContainText("Park hours");
		await expect(items.nth(3)).toContainText("lease.pdf");
		await expect(items.nth(3)).toContainText("page 3");
		await expect(sources.locator(".reply-sources-divider")).toHaveCount(1);
		// Each passage carries its own pills, and three at one place share one.
		const reply = page.locator(".message.assistant .message-body").first();
		const passages = reply.locator("p");
		await expect(passages).toHaveCount(3);
		// The list's heading starts where the reply's words start.
		const [heading, words] = await Promise.all([
			sources.locator(".reply-sources-head").boundingBox(),
			passages.first().boundingBox(),
		]);
		assert.ok(Math.abs(heading.x - words.x) < 1, `heading at ${heading.x}, words at ${words.x}`);
		await expect(passages.nth(0).locator(".citation-pill")).toHaveText(["example.org"]);
		await expect(passages.nth(1).locator(".citation-pill")).toHaveText(["example.org +2"]);
		await expect(passages.nth(2).locator(".citation-pill")).toHaveText(["lease.pdf, page 3"]);
		await expect(passages.nth(0).locator("a.citation-pill")).toHaveAttribute("href", "https://www.example.org/park");
		// The closing list of addresses the reply wrote is not drawn, and no numbers are added to its words.
		const body = await reply.innerText();
		assert.doesNotMatch(body, /Sources:|https:\/\/|\[\d+\]/);
		// The picture kept for the next start reads as the screen does.
		const remembered = () => {
			try {
				return JSON.parse(readFileSync(join(world.userData, "transcript-snapshot.json"), "utf8")).messages.at(-1).text;
			} catch {
				return "";
			}
		};
		await expect.poll(remembered, { timeout: 30000 }).toMatch(/The lease runs five years\.$/);
		await picture(page, { path: join(SHOTS, "sources-1280.png") });

		// Pointing at the grouped pill says what it stands for.
		const tip = page.locator('[data-slot="tooltip-popup"]');
		const point = async (target) => {
			await target.hover();
			// The tooltip opens on a pointer move over its trigger, so move within it.
			const at = await target.boundingBox();
			await page.mouse.move(at.x + 6, at.y + 6);
			await page.mouse.move(at.x + 10, at.y + 8);
		};
		await point(passages.nth(1).locator(".citation-pill"));
		await expect(tip.getByText("Tickets")).toBeVisible();
		await picture(page, { path: join(SHOTS, "pill-tooltip-1280.png") });
		await page.mouse.move(5, 5);

		// A document shows the passage it rests on, from its entry in the list.
		await point(sources.locator("button.reply-source-name"));
		await expect(tip.getByText("the term is five years")).toBeVisible();
		await picture(page, { path: join(SHOTS, "document-tooltip-1280.png") });
		await page.mouse.move(5, 5);

		// Copy with citations.
		await page.locator(".message.assistant").first().hover();
		await page.getByRole("button", { name: "Copy with citations" }).click();
		await expect(page.getByRole("button", { name: "Copy with citations" })).toHaveAttribute("data-copy-state", "copied");
		const copied = await world.app.evaluate(({ clipboard }) => clipboard.readText());
		assert.match(copied, /Tickets cost five and Sundays are free\./);
		// Once: the numbered list, not the addresses the reply closed on as well.
		assert.equal(copied.split("https://example.org/tickets").length, 2);
		assert.match(copied, /Sources/);
		assert.match(copied, /Park hours/);
		assert.match(copied, /lease\.pdf, page 3/);
		assert.doesNotMatch(copied, /\[1\]/);
		await picture(page, { path: join(SHOTS, "copy-with-citations-1280.png") });

		// A narrow window: nothing overflows sideways.
		await size(world, 900, 820);
		await expect(sources).toBeVisible();
		const overflow = await sources.evaluate((el) => ({
			scroll: el.scrollWidth,
			client: el.clientWidth,
			page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
		}));
		assert.ok(overflow.scroll <= overflow.client, `sources fit their column: ${JSON.stringify(overflow)}`);
		assert.ok(overflow.page <= 0, "the page does not scroll sideways");
		await picture(page, { path: join(SHOTS, "sources-900.png") });

		// A reply that cited nothing has no sources and no second copy button.
		await size(world, 1280, 820);
		await send(world, "say hello");
		await expect(page.getByText("Hello there.", { exact: true })).toBeVisible({ timeout: 30000 });
		await expect(page.locator("[data-reply-sources]")).toHaveCount(1);
		await page.locator(".message.assistant").last().hover();
		await expect(page.getByRole("button", { name: "Copy with citations" })).toHaveCount(1);
		await picture(page, { path: join(SHOTS, "plain-reply-1280.png") });
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});
