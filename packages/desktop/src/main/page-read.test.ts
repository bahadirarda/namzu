import type { NativeImage, WebContents } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { type ImageMaker, type PageBox, around, pagePicture, paintOut } from './page-read.js'

/** What a picture of a page is painted over, and when none is given at all. */

interface Bitmap {
	width: number
	height: number
	pixels: Buffer
}

/** A picture whose pixels can be read back, standing in for Electron's `nativeImage`. */
const encoded = ({ width, height, pixels }: Bitmap) =>
	Buffer.from(JSON.stringify({ width, height, pixels: pixels.toString('base64') }))
const decoded = (bytes: Uint8Array): Bitmap => {
	const value = JSON.parse(Buffer.from(bytes).toString())
	return { ...value, pixels: Buffer.from(value.pixels, 'base64') }
}
const image = (bitmap: Bitmap): NativeImage =>
	({
		isEmpty: () => bitmap.width === 0,
		getSize: () => ({ width: bitmap.width, height: bitmap.height }),
		toPNG: () => encoded(bitmap),
		toBitmap: () => bitmap.pixels,
		resize: ({ width, height }: { width: number; height: number }) =>
			image({ width, height, pixels: Buffer.alloc(width * height * 4) }),
	}) as unknown as NativeImage
const images = {
	createFromBuffer: (bytes: Buffer) => image(decoded(bytes)),
	createFromBitmap: (pixels: Buffer, size: { width: number; height: number }) =>
		image({ ...size, pixels }),
} as unknown as ImageMaker
const white = (width: number, height: number): Bitmap => ({
	width,
	height,
	pixels: Buffer.alloc(width * height * 4, 255),
})

/** The pixels painted grey, as the smallest box that holds them, and how many there are. */
function grey(bytes: Uint8Array) {
	const { width, height, pixels } = decoded(bytes)
	const hit: [number, number][] = []
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; x++) if (pixels[(y * width + x) * 4] === 128) hit.push([x, y])
	if (!hit.length) return undefined
	const xs = hit.map(([x]) => x)
	const ys = hit.map(([, y]) => y)
	return {
		x: Math.min(...xs),
		y: Math.min(...ys),
		width: Math.max(...xs) - Math.min(...xs) + 1,
		height: Math.max(...ys) - Math.min(...ys) + 1,
		count: hit.length,
	}
}

interface Frame {
	origin: string
	parent: Frame | null
	executeJavaScript: ReturnType<typeof vi.fn>
}
const frame = (origin: string, parent: Frame | null, shows: boolean | Error = false): Frame => ({
	origin,
	parent,
	executeJavaScript: vi.fn(async () => {
		if (shows instanceof Error) throw shows
		return shows
	}),
})

/** A page whose answers about its hidden parts are given in turn; the last one stays. */
function page(
	answers: { secrets?: PageBox[]; frames?: PageBox[] }[],
	{ main = frame('https://a.test', null), others = [] as Frame[], size = [100, 100] } = {},
) {
	let asked = 0
	const capturePage = vi.fn(async () => image(white(size[0]!, size[1]!)))
	const contents = {
		executeJavaScriptInIsolatedWorld: vi.fn(async () => {
			const answer = answers[Math.min(asked++, answers.length - 1)]
			return { secrets: answer?.secrets ?? [], frames: answer?.frames ?? [] }
		}),
		mainFrame: Object.assign(main, { framesInSubtree: [main, ...others] }),
		capturePage,
	}
	return { contents: contents as unknown as WebContents, capturePage }
}

const view = { x: 0, y: 0, width: 100, height: 100 }
const box = { x: 10, y: 10, width: 5, height: 5 }

describe('what is painted out of a picture of the page', () => {
	it('covers a field where it is drawn: at the page’s scale and the screen’s', async () => {
		// Two points to a page pixel, two pixels to a point.
		const { contents } = page([{ secrets: [box] }], { size: [200, 200] })
		const bytes = (await pagePicture(contents, images, view, 2)) as Uint8Array
		expect(grey(bytes)).toEqual({ x: 40, y: 40, width: 20, height: 20, count: 400 })
	})

	it('covers it in a part of the page where it falls in that part', async () => {
		const part = { x: 10, y: 20, width: 50, height: 50 }
		const { contents, capturePage } = page(
			[{ secrets: [{ x: 8, y: 15, width: 10, height: 10 }] }],
			{
				size: [50, 50],
			},
		)
		const bytes = (await pagePicture(contents, images, view, 2, part)) as Uint8Array
		expect(capturePage).toHaveBeenCalledWith(part)
		expect(grey(bytes)).toEqual({ x: 6, y: 10, width: 20, height: 20, count: 400 })
	})

	it('takes the picture again when a field moved while it was taken', async () => {
		const moved = { ...box, y: 50 }
		const { contents, capturePage } = page([{ secrets: [box] }, { secrets: [moved] }])
		const bytes = (await pagePicture(contents, images, view, 1)) as Uint8Array
		expect(capturePage).toHaveBeenCalledTimes(2)
		// Where it is in the picture kept, not where it was.
		expect(grey(bytes)).toEqual({ x: 10, y: 50, width: 5, height: 5, count: 25 })
	})

	it('gives no picture of a page whose field does not hold still', async () => {
		const { contents, capturePage } = page(
			[0, 1, 2, 3, 4].map((at) => ({ secrets: [{ ...box, y: at * 10 }] })),
		)
		expect(await pagePicture(contents, images, view, 1)).toBeUndefined()
		expect(capturePage).toHaveBeenCalledTimes(3)
	})

	const embedded = { x: 0, y: 0, width: 30, height: 30 }
	const other = { x: 60, y: 60, width: 30, height: 30 }

	it.each([
		['one of another site that shows a password', true],
		['one that cannot be asked', new Error('gone')],
	])('covers every frame for %s', async (_name, shows) => {
		const main = frame('https://a.test', null)
		const foreign = frame('https://b.test', main, shows)
		const { contents } = page([{ secrets: [], frames: [embedded, other] }], {
			main,
			others: [foreign],
		})
		const bytes = (await pagePicture(contents, images, view, 1)) as Uint8Array
		expect(grey(bytes)?.count).toBe(1800)
	})

	it('leaves frames that show none as they are', async () => {
		const main = frame('https://a.test', null)
		const { contents } = page([{ frames: [embedded] }], {
			main,
			others: [frame('https://b.test', main, false)],
		})
		const bytes = (await pagePicture(contents, images, view, 1)) as Uint8Array
		expect(grey(bytes)).toBeUndefined()
	})

	it('asks every frame the page’s own walk could not have read', async () => {
		const main = frame('https://a.test', null)
		const same = frame('https://a.test', main)
		const sandboxed = frame('null', main)
		const foreign = frame('https://b.test', main)
		// Of the page's own origin, but held by a frame that is not.
		const nested = frame('https://a.test', foreign)
		const { contents } = page([{ frames: [embedded] }], {
			main,
			others: [same, sandboxed, foreign, nested],
		})
		await pagePicture(contents, images, view, 1)
		for (const asked of [sandboxed, foreign, nested])
			expect(asked.executeJavaScript).toHaveBeenCalled()
		expect(same.executeJavaScript).not.toHaveBeenCalled()
		expect(main.executeJavaScript).not.toHaveBeenCalled()
	})

	it('paints only inside the picture', () => {
		const out = paintOut(image(white(10, 10)), images, [{ x: -5, y: 8, width: 8, height: 8 }])
		expect(grey(out.toPNG())).toEqual({ x: 0, y: 8, width: 3, height: 2, count: 6 })
	})
})

describe('the part of the page a picked element’s picture shows', () => {
	it('keeps the page around it, inside the view', () => {
		const wide = { x: 0, y: 0, width: 1000, height: 800 }
		expect(around({ x: 200, y: 200, width: 40, height: 20 }, 1, wide)).toEqual({
			x: 120,
			y: 120,
			width: 200,
			height: 180,
		})
		expect(around({ x: 0, y: 0, width: 2000, height: 20 }, 1, wide)).toEqual({
			x: 0,
			y: 0,
			width: 1000,
			height: 100,
		})
		// An element scrolled out of sight has no picture.
		expect(around({ x: 0, y: -500, width: 40, height: 20 }, 1, wide)).toBeUndefined()
	})

	it('is made smaller when it is very large, keeping its shape', async () => {
		const part = { x: 0, y: 0, width: 1500, height: 750 }
		const { contents } = page([{}], { size: [3000, 1500] })
		const bytes = (await pagePicture(contents, images, part, 1, part)) as Uint8Array
		expect(decoded(bytes)).toMatchObject({ width: 1200, height: 600 })
	})
})
