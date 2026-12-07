// Pictures in a reply: a data address and a file of the conversation show in line, a web address stays
// a plain note, a press opens the large view, and the large view zooms, turns, copies and saves.
// Real Electron, real CLI host, scripted model.
// Run: pnpm --filter @namzu/desktop build && xvfb-run -a node --test e2e/reply-images.test.mjs
// Pictures: REPLY_IMAGES_SHOTS=<dir>.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { ALLOWED } from "./log-allowlist.mjs";
import { createWorld, dispose, expect, launch, openProject, picture, pictureDir, repoRoot, send } from "./harness.mjs";

const T = 90000;
const SHOTS = pictureDir(process.env.REPLY_IMAGES_SHOTS, resolve(repoRoot, "research/reply-images"));
mkdirSync(SHOTS, { recursive: true });

const crcTable = Array.from({ length: 256 }, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});
const crc = (buffer) => {
	let c = 0xffffffff;
	for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
	const body = Buffer.concat([Buffer.from(type), data]);
	const out = Buffer.alloc(body.length + 8);
	out.writeUInt32BE(data.length, 0);
	body.copy(out, 4);
	out.writeUInt32BE(crc(body), body.length + 4);
	return out;
};
/** A width x height PNG: a diagonal colour wash with a bright bar on its left edge, so a turn is visible. */
const makePng = (width, height) => {
	const rows = [];
	for (let y = 0; y < height; y++) {
		const row = Buffer.alloc(1 + width * 3);
		for (let x = 0; x < width; x++) {
			const bar = x < width / 12;
			row[1 + x * 3] = bar ? 255 : Math.round((x / width) * 200);
			row[2 + x * 3] = bar ? 220 : Math.round((y / height) * 200);
			row[3 + x * 3] = bar ? 0 : 160;
		}
		rows.push(row);
	}
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header[8] = 8;
	header[9] = 2;
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk("IHDR", header),
		chunk("IDAT", deflateSync(Buffer.concat(rows))),
		chunk("IEND", Buffer.alloc(0)),
	]);
};

const dataPng = makePng(320, 180);
const filePng = makePng(1200, 800);
const dataUrl = `data:image/png;base64,${dataPng.toString("base64")}`;

test("a reply shows its pictures in line and the large view zooms, turns, copies and saves", { timeout: 280000 }, async () => {
	let world;
	world = await createWorld({
		answerHistory: true,
		seed: async (w) => {
			mkdirSync(join(w.project, "shots"), { recursive: true });
			writeFileSync(join(w.project, "shots", "wide view.png"), filePng);
		},
		rules: [
			{
				match: /show me the pictures/i,
				steps: [
					{
						text: [
							"Here are the pictures:",
							"",
							`![A small colour wash](${dataUrl})`,
							"",
							"![The wide view](<shots/wide view.png>)",
							"",
							"![A remote chart](https://example.com/chart.png)",
							"",
							"All three are above.",
						].join("\n"),
					},
				],
			},
		],
	});
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		await world.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((win) => win.setSize(1400, 860)));
		await send(world, "Show me the pictures");
		await expect(world.page.getByText("All three are above.").first()).toBeVisible({ timeout: T });
		await expect(world.page.getByRole("button", { name: "Stop reply" })).toHaveCount(0, { timeout: T });
		const small = world.page.getByRole("button", { name: "View image: A small colour wash" });
		const wide = world.page.getByRole("button", { name: "View image: The wide view" });
		await expect(small).toBeVisible({ timeout: T });
		await expect(wide).toBeVisible({ timeout: T });
		// Both are drawn (a decoded width), and the web address stays a plain note.
		for (const button of [small, wide]) {
			await expect
				.poll(() => button.locator("img").evaluate((img) => img.complete && img.naturalWidth), { timeout: T })
				.toBeGreaterThan(0);
		}
		await expect(world.page.locator(".reply-image-note", { hasText: "A remote chart" })).toBeVisible();
		await expect(world.page.locator('img[src^="http"]')).toHaveCount(0);
		await picture(world.page, { path: join(SHOTS, "inline.png") });

		// A press opens the large view; it shows the whole picture first.
		await wide.click();
		const dialog = world.page.getByRole("dialog");
		await expect(dialog).toBeVisible({ timeout: T });
		const big = dialog.locator(".image-lightbox-picture");
		await expect.poll(() => big.evaluate((img) => img.naturalWidth), { timeout: T }).toBe(1200);
		const percent = dialog.locator(".image-lightbox-percent");
		await expect(dialog.getByRole("button", { name: "Fit to window" })).toHaveAttribute("aria-pressed", "true");
		const fitText = await percent.textContent();
		await picture(world.page, { path: join(SHOTS, "viewer-fit.png") });

		// Actual size, zoom in and out by button, key and wheel.
		await dialog.getByRole("button", { name: "Actual size" }).click();
		await expect(percent).toHaveText("100%");
		await dialog.getByRole("button", { name: "Zoom in" }).click();
		await expect(percent).toHaveText("125%");
		await dialog.getByRole("button", { name: "Zoom out" }).click();
		await expect(percent).toHaveText("100%");
		await world.page.keyboard.press("+");
		await expect(percent).toHaveText("125%");
		await world.page.keyboard.press("-");
		await world.page.keyboard.press("-");
		await expect(percent).toHaveText("80%");
		await dialog.locator(".image-lightbox-stage").hover();
		await world.page.mouse.wheel(0, -300);
		await expect.poll(async () => Number.parseInt((await percent.textContent()) ?? "0", 10), { timeout: T }).toBeGreaterThan(80);
		await world.page.keyboard.press("1");
		await expect(percent).toHaveText("100%");
		await picture(world.page, { path: join(SHOTS, "viewer-actual.png") });
		await world.page.keyboard.press("0");
		await expect(percent).toHaveText(fitText ?? "");

		// Rotate: a quarter turn and back, by button and by key; the fit follows the turned picture.
		const turn = () => big.evaluate((img) => img.style.transform);
		await dialog.getByRole("button", { name: "Rotate right" }).click();
		await expect.poll(turn).toContain("rotate(90deg)");
		await picture(world.page, { path: join(SHOTS, "viewer-rotated.png") });
		await world.page.keyboard.press("Shift+R");
		await expect.poll(turn).toContain("rotate(0deg)");
		await dialog.getByRole("button", { name: "Rotate left" }).click();
		await expect.poll(turn).toContain("rotate(270deg)");

		// Save a copy writes the picture where the dialog said; Copy image does not fail.
		const out = join(world.project, "saved-copy.png");
		await world.app.evaluate(({ dialog: native }, target) => {
			native.showSaveDialog = async () => ({ canceled: false, filePath: target });
		}, out);
		await dialog.getByRole("button", { name: "Save a copy" }).click();
		await expect(dialog.getByText("Saved a copy.")).toBeVisible({ timeout: T });
		expect(readFileSync(out).equals(filePng)).toBe(true);
		await dialog.getByRole("button", { name: "Copy image" }).click();
		await expect(dialog.getByText(/Copied the picture\.|copy the picture/)).toBeVisible({ timeout: T });
		await picture(world.page, { path: join(SHOTS, "viewer-saved.png") });

		// Escape closes it and focus goes back to the picture that opened it.
		await world.page.keyboard.press("Escape");
		await expect(dialog).toHaveCount(0);
		await expect(wide).toBeFocused();

		// The small picture opens too, and the window at 900 px keeps the tools inside.
		await world.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((win) => win.setSize(900, 700)));
		await small.click();
		await expect(world.page.getByRole("dialog")).toBeVisible({ timeout: T });
		const box = await world.page.locator(".image-lightbox-tools").boundingBox();
		const viewport = { width: await world.page.evaluate(() => window.innerWidth) };
		expect(box.x).toBeGreaterThanOrEqual(0);
		expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
		await picture(world.page, { path: join(SHOTS, "viewer-900.png") });
		await world.page.keyboard.press("Escape");
		failed = false;
	} finally {
		await dispose(world, { failed, allow: [...ALLOWED] });
	}
});
