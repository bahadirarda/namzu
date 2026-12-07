import assert from "node:assert/strict";
import { mkdirSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync, crc32 } from "node:zlib";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, relaunch, send } from "./harness.mjs";

const T = 60000;

/** A decodable RGB PNG whose rows are `fill(x, y)` bytes; `noisy` rows do not compress. */
function png(width, height, fill) {
	const rows = Buffer.alloc((width * 3 + 1) * height);
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; x++) {
			const at = y * (width * 3 + 1) + 1 + x * 3;
			const [r, g, b] = fill(x, y);
			rows[at] = r;
			rows[at + 1] = g;
			rows[at + 2] = b;
		}
	const chunk = (type, data) => {
		const head = Buffer.alloc(8);
		head.writeUInt32BE(data.length, 0);
		head.write(type, 4, "latin1");
		const crc = Buffer.alloc(4);
		crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
		return Buffer.concat([head, data, crc]);
	};
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(width, 0);
	ihdr.writeUInt32BE(height, 4);
	ihdr[8] = 8;
	ihdr[9] = 2;
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk("IHDR", ihdr),
		chunk("IDAT", deflateSync(rows)),
		chunk("IEND", Buffer.alloc(0)),
	]);
}
const gradient = (w, h) => png(w, h, (x, y) => [(x * 255) / w, (y * 255) / h, 160]);
let seed = 7;
const noise = () => {
	seed = (seed * 1103515245 + 12345) & 0x7fffffff;
	return seed & 255;
};
const photo = (w, h) => png(w, h, () => [noise(), noise(), noise()]);

const shown = (page) =>
	page.locator(".attachment-card img").evaluateAll((images) =>
		images.map((image) => ({ name: image.alt, width: image.naturalWidth })),
	);

test("a picture you sent still shows after the app restarts, and after more pictures than the transcript keeps", { timeout: 600000 }, async () => {
	const world = await createWorld({
		rules: [
			{ match: /^Look at these/, steps: [{ text: "I can see both." }] },
			{ match: /^Photo \d+/, steps: [{ text: "Got it." }] },
		],
		files: { "sky.png": gradient(640, 480), "grid.png": gradient(320, 320) },
	});
	// A photo near the 3 MiB limit does not shrink under compression: about 1.4 MiB each.
	const photos = [];
	for (let index = 0; index < 14; index++) photos.push(photo(700, 700));
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		const { page } = world;
		await world.app.evaluate((_electron, paths) => {
			globalThis.__e2eDialog.open = paths;
		}, [join(world.project, "sky.png"), join(world.project, "grid.png")]);
		await page.getByRole("button", { name: "Add", exact: true }).click();
		await page.getByRole("menuitem", { name: /Add files or photos/ }).click();
		// A picture is drawn as its picture alone; its name is kept for screen readers (docs/cli/desktop.md, the image grid).
		await expect(page.getByText("sky.png").first()).toBeAttached({ timeout: T });
		await send(world, "Look at these");
		await expect(page.getByText("I can see both.", { exact: true })).toBeVisible({ timeout: T });
		await expect.poll(async () => (await shown(page)).filter((i) => i.width > 0).length, { timeout: T }).toBe(2);
		await shoot("after-send");

		await relaunch(world);
		const again = world.page;
		await expect(again.getByText("I can see both.", { exact: true })).toBeVisible({ timeout: T });
		// Give the pictures time to arrive, then photograph what is there before judging it.
		await expect.poll(async () => (await shown(again)).filter((i) => i.width > 0).length, { timeout: 20000 }).toBe(2).catch(() => undefined);
		await shoot("after-restart");
		assert.equal((await shown(again)).filter((i) => i.width > 0).length, 2, "both pictures show after the restart");
		assert.equal(await again.locator('[data-attachment-state="unavailable"]').count(), 0);
		assert.equal(await again.getByText("Preview unavailable").count(), 0);

		// More pictures than the transcript budget holds: the first still shows.
		for (let index = 0; index < photos.length; index++) {
			const file = join(world.project, `photo-${index}.png`);
			(await import("node:fs")).writeFileSync(file, photos[index]);
			await world.app.evaluate((_electron, path) => {
				globalThis.__e2eDialog.open = [path];
			}, file);
			await again.getByRole("button", { name: "Add", exact: true }).click();
			await again.getByRole("menuitem", { name: /Add files or photos/ }).click();
			await expect(again.getByText(`photo-${index}.png`).first()).toBeAttached({ timeout: T });
			await send(world, `Photo ${index}`);
			await expect(again.getByText("Got it.", { exact: true })).toHaveCount(index + 1, { timeout: T });
		}
		await again.locator(".attachment-card").first().scrollIntoViewIfNeeded();
		await expect.poll(async () => (await shown(again)).filter((i) => i.width > 0).length, { timeout: T }).toBe(16);
		assert.equal(await again.locator('[data-attachment-state="unavailable"]').count(), 0);
		await shoot("after-many");
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
	async function shoot(name) {
		const dir = process.env.SENT_PICTURE_SHOTS;
		if (!dir) return;
		mkdirSync(dir, { recursive: true });
		await world.page.screenshot({ path: join(dir, `${name}.png`) });
	}
});
