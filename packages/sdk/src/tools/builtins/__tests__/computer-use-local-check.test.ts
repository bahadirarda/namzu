import { crc32, deflateSync } from 'node:zlib'
import { encode } from 'fast-png'
import { afterEach, describe, expect, it, vi } from 'vitest'

// Counts every PNG encode, the test's own pictures included: a test reads the count around the call.
const pngEncodes = vi.hoisted(() => ({ count: 0 }))
vi.mock('fast-png', async (importOriginal) => {
	const actual = await importOriginal<typeof import('fast-png')>()
	return {
		...actual,
		encode: (...args: Parameters<typeof actual.encode>) => {
			pngEncodes.count += 1
			return actual.encode(...args)
		},
	}
})
import type { ComputerUseHost, WindowInfo } from '../../../types/computer-use/index.js'
import type { ToolContext, ToolResult } from '../../../types/tool/index.js'
import {
	JPEG_MIN_PNG_BYTES,
	STANDARD_SCREENSHOT_LIMITS,
	THUMBNAIL_HEIGHT,
	THUMBNAIL_WIDTH,
	compareThumbnails,
	fitPng,
	regionsChanged,
	thumbnailOf,
} from '../computer-use-image.js'
import {
	type ComputerUseObservation,
	type ComputerUseTimingRecord,
	DEFAULT_SCREENSHOT_FORMAT,
	createComputerUseTool,
	screenshotTargetSize,
} from '../computer-use.js'

/**
 * The local change check after a pixel action, and the format of the pictures the model gets.
 * The desktop is a fake whose window picture the test edits between calls.
 */

const WIDTH = 320
const HEIGHT = 200

interface Look {
	/** A dark block drawn on the page: a control that appeared, or a checkbox that was ticked. */
	block?: { x: number; y: number; width: number; height: number }
	/** More dark marks on a flat page. */
	blocks?: { x: number; y: number; width: number; height: number; shade?: number }[]
	/** Added to a few pixels everywhere, like a blinking caret or a clock. */
	noise?: number
}

interface Size {
	width: number
	height: number
	/** Random grain across the whole range: a PNG that is large, and a JPEG that is smaller. */
	noisy?: boolean
	/** A flat page: cheap at 4K, and nothing to hide a glyph. */
	flat?: boolean
}

function picture(look: Look = {}, size: Size = { width: WIDTH, height: HEIGHT }): Buffer {
	if (size.flat) return flatPicture(look, size)
	const { width: pw, height: ph } = size
	// A wallpaper-like grain, the same in every call: a flat fill would pack smaller as a PNG,
	// and the same grain before and after is what "nothing changed" looks like.
	const data = new Uint8Array(pw * ph * 3)
	let seed = 11
	for (let i = 0; i < data.length; i += 1) {
		seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff
		data[i] = size.noisy ? (seed >> 16) % 256 : 230 + (seed % 7)
	}
	if (look.block) {
		const { x, y, width, height } = look.block
		for (let row = y; row < y + height; row += 1)
			for (let col = x; col < x + width; col += 1)
				data.fill(40, (row * pw + col) * 3, (row * pw + col) * 3 + 3)
	}
	if (look.noise) {
		// One pixel in 400, a few levels off: far below what a person would call a change.
		for (let i = 0; i < data.length; i += 1200) data[i] = (data[i] as number) - look.noise
	}
	return Buffer.from(encode({ width: pw, height: ph, data, channels: 3, depth: 8 }))
}

/**
 * A PNG written with the platform's own zlib: the pages here are flat and 4K, and the PNG library's
 * encoder takes seconds over one under coverage, which is what this suite was spending its time on.
 * Only flat RGBA pages go through it; the bytes are an ordinary PNG the reader decodes as any other.
 */
function rgbaPng(width: number, height: number, pixels: Uint8Array): Buffer {
	const stride = width * 4
	const raw = Buffer.alloc((stride + 1) * height)
	for (let row = 0; row < height; row += 1) {
		// Filter type 0 (none) for every row, then the row.
		raw.set(pixels.subarray(row * stride, (row + 1) * stride), row * (stride + 1) + 1)
	}
	const chunk = (type: string, body: Buffer): Buffer => {
		const head = Buffer.alloc(8)
		head.writeUInt32BE(body.length, 0)
		head.write(type, 4, 'ascii')
		const crc = Buffer.alloc(4)
		crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0)
		return Buffer.concat([head, body, crc])
	}
	const header = Buffer.alloc(13)
	header.writeUInt32BE(width, 0)
	header.writeUInt32BE(height, 4)
	header.set([8, 6, 0, 0, 0], 8)
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', header),
		chunk('IDAT', deflateSync(raw, { level: 1 })),
		chunk('IEND', Buffer.alloc(0)),
	])
}

/** A flat page with a few dark rectangles: whatever the look draws and nothing else. */
function flatPicture(look: Look, size: Size): Buffer {
	const { width, height } = size
	const data = new Uint8Array(width * height * 4).fill(235)
	for (let i = 3; i < data.length; i += 4) data[i] = 255
	const paint = (rect: { x: number; y: number; width: number; height: number; shade?: number }) => {
		for (let row = rect.y; row < rect.y + rect.height; row += 1)
			for (let col = rect.x; col < rect.x + rect.width; col += 1) {
				const at = (row * width + col) * 4
				data.fill(rect.shade ?? 30, at, at + 3)
			}
	}
	if (look.block) paint(look.block)
	for (const rect of look.blocks ?? []) paint(rect)
	return rgbaPng(width, height, data)
}

const windowFor = (size: Size, x = 0): WindowInfo => ({
	id: '0x10',
	title: 'Form',
	app: 'Forms',
	pid: 7,
	bounds: { x, y: 0, width: size.width, height: size.height },
	focused: true,
	minimized: false,
})

function makeHost(sizeAtStart: Size = { width: WIDTH, height: HEIGHT }) {
	const size = sizeAtStart
	const state = {
		look: {} as Look,
		captures: 0,
		sent: [] as string[],
		windowX: 0,
		moveOnDrag: false,
		/** When set, the host's screen and window change to this size. */
		size: undefined as Size | undefined,
	}
	const host: ComputerUseHost = {
		id: 'local-check-host',
		capabilities: {
			displayServer: 'win32',
			screenshot: true,
			mouse: true,
			keyboard: true,
			cursorPosition: true,
			clipboard: false,
			maxClickCount: 2,
			windows: true,
			windowCapture: true,
		},
		getDisplayGeometry: async () => {
			const now = state.size ?? size
			return { width: now.width, height: now.height, scaleFactor: 1 }
		},
		async execute(action) {
			const size = state.size ?? sizeAtStart
			state.sent.push(action.type)
			return {
				type: 'screenshot',
				result: {
					data: picture(state.look, size),
					mimeType: 'image/png',
					width: size.width,
					height: size.height,
					display: { id: 'p', x: 0, y: 0, width: size.width, height: size.height, scaleFactor: 1 },
				},
			}
		},
		listWindows: async () => [windowFor(state.size ?? size, state.windowX)],
		focusWindow: async (id) => ({ ok: true, focusedId: id }),
		captureWindow: async () => {
			state.captures += 1
			const size = state.size ?? sizeAtStart
			return {
				data: picture(state.look, size),
				mimeType: 'image/png',
				width: size.width,
				height: size.height,
				window: windowFor(size, state.windowX),
				captureId: `w${state.captures}`,
			}
		},
		executeWindow: async (_captureId, action) => {
			state.sent.push(action.type)
			if (action.type === 'mouse_drag' && state.moveOnDrag) state.windowX = 60
			return undefined
		},
	}
	return { host, state }
}

const context = (): ToolContext =>
	({ workingDirectory: '/tmp', abortSignal: new AbortController().signal }) as ToolContext

async function run(
	tool: ReturnType<typeof createComputerUseTool>,
	input: Record<string, unknown>,
	toolContext: ToolContext = context(),
): Promise<ToolResult> {
	return tool.execute(input as never, toolContext)
}

const textOf = (result: ToolResult): string =>
	Array.isArray(result.content)
		? result.content.map((block) => (block.type === 'text' ? block.text : '')).join('\n')
		: result.output

const imageBlock = (result: ToolResult) =>
	Array.isArray(result.content) ? result.content.find((block) => block.type === 'image') : undefined

const BIG: Size = { width: 1280, height: 800, noisy: true }
const NOTHING = 'The screen did not change'
const CLICK = { type: 'mouse_click', at: { x: 40, y: 40 }, button: 'left' }
const TICKED = { block: { x: 30, y: 30, width: 24, height: 24 } }

describe('the thumbnail comparison', () => {
	it('has a fixed size and sees a real change', async () => {
		const before = await thumbnailOf(picture())
		const after = await thumbnailOf(picture(TICKED))
		expect(before).toHaveLength(THUMBNAIL_WIDTH * THUMBNAIL_HEIGHT)
		const difference = compareThumbnails(before, after)
		expect(difference.same).toBe(false)
		expect(difference.changedCells).toBeGreaterThan(0)
	})

	it('ignores noise', async () => {
		const difference = compareThumbnails(
			await thumbnailOf(picture()),
			await thumbnailOf(picture({ noise: 6 })),
		)
		expect(difference.same).toBe(true)
		expect(difference.changedCells).toBe(0)
	})

	it('reads a JPEG the same as the PNG it came from', async () => {
		const png = picture(TICKED, BIG)
		const fitted = await fitPng(png, STANDARD_SCREENSHOT_LIMITS, 'jpeg')
		expect(fitted.mediaType).toBe('image/jpeg')
		const jpeg = fitted.data
		expect(compareThumbnails(await thumbnailOf(png), await thumbnailOf(jpeg)).same).toBe(true)
	})
})

describe('the picture format', () => {
	it('names PNG as the default', () => {
		expect(DEFAULT_SCREENSHOT_FORMAT).toBe('png')
	})

	it('sends PNG unless the host opts into JPEG, and JPEG only for a large capture', async () => {
		const plain = createComputerUseTool(makeHost(BIG).host, { settleMs: 0 })
		expect(imageBlock(await run(plain, { type: 'screenshot', window_id: '0x10' }))).toMatchObject({
			mediaType: 'image/png',
		})
		const jpegTool = createComputerUseTool(makeHost(BIG).host, {
			settleMs: 0,
			screenshotFormat: 'jpeg',
		})
		const jpeg = await run(jpegTool, { type: 'screenshot', window_id: '0x10' })
		const block = imageBlock(jpeg)
		expect(block).toMatchObject({ type: 'image', mediaType: 'image/jpeg' })
		expect(Buffer.from((block as { data: string }).data, 'base64').subarray(0, 3)).toEqual(
			Buffer.from([0xff, 0xd8, 0xff]),
		)
		expect(jpeg.data).toMatchObject({ screenshot: { mimeType: 'image/jpeg' } })

		const pngTool = createComputerUseTool(makeHost(BIG).host, {
			settleMs: 0,
			screenshotFormat: 'png',
		})
		const png = await run(pngTool, { type: 'screenshot', window_id: '0x10' })
		expect(imageBlock(png)).toMatchObject({ mediaType: 'image/png' })
		expect(png.data).toMatchObject({ screenshot: { mimeType: 'image/png' } })
	})

	it('follows a function asked before every capture', async () => {
		let format: 'png' | 'jpeg' = 'jpeg'
		const tool = createComputerUseTool(makeHost(BIG).host, {
			settleMs: 0,
			screenshotFormat: () => format,
		})
		expect(imageBlock(await run(tool, { type: 'screenshot', window_id: '0x10' }))).toMatchObject({
			mediaType: 'image/jpeg',
		})
		format = 'png'
		expect(imageBlock(await run(tool, { type: 'screenshot', window_id: '0x10' }))).toMatchObject({
			mediaType: 'image/png',
		})
	})

	it('never sends more bytes than the PNG would have been', async () => {
		const flat = Buffer.from(
			encode({
				width: WIDTH,
				height: HEIGHT,
				data: new Uint8Array(WIDTH * HEIGHT * 3).fill(200),
				channels: 3,
				depth: 8,
			}),
		)
		const sent = await fitPng(flat, STANDARD_SCREENSHOT_LIMITS, 'jpeg')
		expect(sent.mediaType).toBe('image/png')
		expect(sent.data.length).toBeLessThanOrEqual(flat.length)
	})

	it('passes a capture it cannot decode on as it always did, when it needs no resizing', async () => {
		// A PNG header with no picture behind it: only its size can be read.
		const header = Buffer.alloc(33)
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header)
		header.writeUInt32BE(640, 16)
		header.writeUInt32BE(400, 20)
		const sent = await fitPng(header, STANDARD_SCREENSHOT_LIMITS, 'jpeg')
		expect(sent).toMatchObject({ mediaType: 'image/png', width: 640, height: 400 })
		expect(sent.data).toBe(header)
	})

	it('is smaller than the PNG for the same capture', async () => {
		// A wallpaper-like gradient with a little grain: PNG keeps every grain, JPEG does not need to.
		const data = new Uint8Array(1280 * 800 * 3)
		let seed = 7
		for (let y = 0; y < 800; y += 1)
			for (let x = 0; x < 1280; x += 1) {
				seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff
				const base = 128 + 90 * Math.sin(x / 90) * Math.cos(y / 70)
				const at = (y * 1280 + x) * 3
				data[at] = base + (seed % 5)
				data[at + 1] = base * 0.8 + ((seed >> 4) % 5)
				data[at + 2] = base * 0.6 + ((seed >> 8) % 5)
			}
		const png = Buffer.from(encode({ width: 1280, height: 800, data, channels: 3, depth: 8 }))
		const jpeg = await fitPng(png, STANDARD_SCREENSHOT_LIMITS, 'jpeg')
		expect(jpeg.mediaType).toBe('image/jpeg')
		expect(jpeg.data.length).toBeLessThan(png.length)
	})
})

describe('a click that changes nothing', () => {
	afterEach(() => {
		vi.useRealTimers()
	})

	it('says so in plain words and records the score', async () => {
		const { host } = makeHost()
		const records: ComputerUseTimingRecord[] = []
		const tool = createComputerUseTool(host, {
			settleMs: 0,
			onTiming: (record) => {
				records.push(record)
			},
		})
		await run(tool, { type: 'screenshot', window_id: '0x10' })
		const result = await run(tool, CLICK)
		expect(textOf(result)).toContain(`${NOTHING} after this click.`)
		expect(result.data).toHaveProperty('noVisibleChange', true)
		const clicked = records.at(-1)
		expect(clicked?.checks).toHaveLength(1)
		expect(clicked?.checks?.[0]).toMatchObject({
			unchanged: true,
			changedCells: 0,
			before: 'frame',
		})
		expect(clicked?.stages.local_check).toBeGreaterThanOrEqual(0)
	})

	it('treats a blinking caret as nothing', async () => {
		const { host, state } = makeHost()
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'screenshot', window_id: '0x10' })
		state.look = { noise: 8 }
		expect(textOf(await run(tool, CLICK))).toContain(NOTHING)
	})

	it('stays quiet when something on the screen changed', async () => {
		const { host, state } = makeHost()
		const records: ComputerUseTimingRecord[] = []
		const tool = createComputerUseTool(host, {
			settleMs: 0,
			onTiming: (record) => {
				records.push(record)
			},
		})
		await run(tool, { type: 'screenshot', window_id: '0x10' })
		state.look = TICKED
		const result = await run(tool, CLICK)
		expect(textOf(result)).not.toContain(NOTHING)
		expect(result.data).not.toHaveProperty('noVisibleChange')
		expect(records.at(-1)?.checks?.[0]).toMatchObject({ unchanged: false })
		expect(records.at(-1)?.checks?.[0]?.changedCells).toBeGreaterThan(0)
	})

	it('names the action: double click, then scroll', async () => {
		const { host } = makeHost()
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'screenshot', window_id: '0x10' })
		expect(textOf(await run(tool, { ...CLICK, count: 2 }))).toContain(
			`${NOTHING} after this double click.`,
		)
		expect(
			textOf(
				await run(tool, { type: 'scroll', at: { x: 40, y: 40 }, direction: 'down', amount: 2 }),
			),
		).toContain(`${NOTHING} after this scroll.`)
	})

	it('names a drag', async () => {
		const { host } = makeHost()
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'screenshot', window_id: '0x10' })
		const drag = {
			type: 'mouse_drag',
			from: { x: 40, y: 40 },
			to: { x: 80, y: 40 },
			button: 'left',
		}
		expect(textOf(await run(tool, drag))).toContain(`${NOTHING} after this drag.`)
	})

	it('falls back to the exact-picture comparison when switched off', async () => {
		const { host, state } = makeHost()
		const records: ComputerUseTimingRecord[] = []
		const tool = createComputerUseTool(host, {
			settleMs: 0,
			localCheck: false,
			onTiming: (record) => {
				records.push(record)
			},
		})
		await run(tool, { type: 'screenshot', window_id: '0x10' })
		// Identical pictures are still reported; noise is no longer forgiven.
		expect(textOf(await run(tool, CLICK))).toContain(NOTHING)
		state.look = { noise: 120 }
		expect(textOf(await run(tool, CLICK))).not.toContain(NOTHING)
		expect(records.every((record) => record.checks === undefined)).toBe(true)
	})

	it('takes a fresh look first when the last picture is old, without making it a frame', async () => {
		vi.useFakeTimers({ toFake: ['Date'] })
		const { host, state } = makeHost()
		// As on macOS, a capture retires the previous token even for a local comparison.
		const handles: string[] = []
		host.executeWindow = async (id) => {
			if (id !== `w${state.captures}`) throw new Error('stale capture')
			handles.push(id)
			return undefined
		}
		const records: ComputerUseTimingRecord[] = []
		const tool = createComputerUseTool(host, {
			settleMs: 0,
			localCheckRecentMs: 1000,
			onTiming: (record) => {
				records.push(record)
			},
		})
		await run(tool, { type: 'screenshot', window_id: '0x10' })
		// Make the picture old: a frame older than the limit is not recent enough.
		vi.setSystemTime(Date.now() + 60_000)
		const capturesBefore = state.captures
		const result = await run(tool, CLICK)
		// One capture before the click and one after it.
		expect(result.success).toBe(true)
		expect(handles).toEqual(['w2'])
		expect(state.captures - capturesBefore).toBe(2)
		expect(textOf(result)).toContain(NOTHING)
		expect(records.at(-1)?.checks?.[0]).toMatchObject({ before: 'fresh', unchanged: true })
		// The model's coordinates still mean the picture it saw: the next click is not refused as stale.
		expect((await run(tool, CLICK)).success).toBe(true)
		expect(handles).toEqual(['w2', 'w3'])
	})

	it.each([
		'id',
		'pid',
		'app',
		'title',
		'focus',
		'minimized',
		'bounds',
		'dimensions',
		'pixels',
		'failure',
	])('stops before any input when a refreshed window differs or fails (%s)', async (change) => {
		vi.useFakeTimers({ toFake: ['Date'] })
		const { host, state } = makeHost()
		const tool = createComputerUseTool(host, { settleMs: 0, screenshotAfterActions: false })
		await run(tool, { type: 'screenshot', window_id: '0x10' })
		vi.setSystemTime(Date.now() + 60_000)
		const capture = host.captureWindow
		if (!capture) throw new Error('Expected a window capture host')
		host.captureWindow = async (id) => {
			const shot = await capture(id)
			const window = shot.window
			switch (change) {
				case 'id':
					return { ...shot, window: { ...window, id: '0x12' } }
				case 'pid':
					return { ...shot, window: { ...window, pid: 23 } }
				case 'app':
					return { ...shot, window: { ...window, app: 'Other' } }
				case 'title':
					return { ...shot, window: { ...window, title: 'Other' } }
				case 'focus':
					return { ...shot, window: { ...window, focused: false } }
				case 'minimized':
					return { ...shot, window: { ...window, minimized: true } }
				case 'bounds':
					return { ...shot, window: { ...window, bounds: { ...window.bounds, x: 2 } } }
				case 'dimensions':
					return { ...shot, width: shot.width + 1 }
				case 'pixels':
					return { ...shot, data: picture({ noise: 1 }) }
				default:
					throw new Error('capture failed')
			}
		}
		const result = await run(tool, {
			type: 'batch',
			actions: [{ type: 'type_text', text: 'draft' }, CLICK],
		})
		expect(result.success).toBe(false)
		expect(result.error).toContain('stale or could not be rechecked')
		expect(state.sent).toEqual([])
		expect(state.captures).toBe(2)
	})

	it('stops foreground clicks on native refusal even when the verified capture is unchanged', async () => {
		vi.useFakeTimers({ toFake: ['Date'] })
		const { host } = makeHost()
		const handles: string[] = []
		host.executeWindow = async (id) => {
			handles.push(id)
			if (handles.length === 2)
				return { delivery: 'not_delivered', retrySafety: 'safe', detail: 'focus lost' }
			return undefined
		}
		const tool = createComputerUseTool(host, {
			requireFocusedWindow: true,
			screenshotAfterActions: false,
		})
		await run(tool, { type: 'screenshot', window_id: '0x10' })
		vi.setSystemTime(Date.now() + 60_000)
		const result = await run(tool, { type: 'batch', actions: [CLICK, CLICK, CLICK] })
		expect(result.success).toBe(false)
		expect(result.error).toContain('focus lost')
		expect(handles).toEqual(['w2', 'w2'])
	})

	it('keeps mixed input batches on the verified token outside foreground-only mode until native refusal', async () => {
		vi.useFakeTimers({ toFake: ['Date'] })
		const { host } = makeHost()
		const sent: string[] = []
		host.executeWindow = async (id, action) => {
			sent.push(`${id}:${action.type}`)
			if (action.type === 'type_text')
				return { delivery: 'not_delivered', retrySafety: 'safe', detail: 'focus lost' }
			return undefined
		}
		const tool = createComputerUseTool(host, { screenshotAfterActions: false })
		await run(tool, { type: 'screenshot', window_id: '0x10' })
		vi.setSystemTime(Date.now() + 60_000)
		const result = await run(tool, {
			type: 'batch',
			actions: [CLICK, { type: 'type_text', text: 'draft' }, { type: 'key', keys: 'Enter' }],
		})
		expect(result.success).toBe(false)
		expect(result.error).toContain('focus lost')
		expect(sent).toEqual(['w2:mouse_click', 'w2:type_text'])
	})
})

describe('a change too small for the thumbnail', () => {
	// A soft grey, as an anti-aliased glyph is: too faint for a thumbnail cell, plain at full size.
	const rect = (x: number, y: number, width: number, height: number) => ({
		x,
		y,
		width,
		height,
		shade: 185,
	})

	/** A flat page with `marks` painted on it, as the bytes a host would return. */
	function page(size: Size, marks: ReturnType<typeof rect>[] = []): Buffer {
		return picture({ blocks: marks }, { ...size, flat: true })
	}

	for (const [width, height] of [
		[1920, 1080],
		[3840, 2160],
	] as const) {
		const size: Size = { width, height, flat: true }

		it(`sees one 7x10 glyph, a ticked box and not a caret blink at ${width}x${height}`, async () => {
			const x = Math.round(width * 0.4)
			const y = Math.round(height * 0.5)
			const centre = { x: x / width, y: y / height }
			const empty = page(size)
			const withGlyph = page(size, [rect(x + 12, y, 7, 10)])
			// The premise (a thumbnail cannot tell this from an empty page) and the ticked box are
			// shown at 1920x1080; the 4K page only needs the glyph and the quiet case, because every
			// decode of it is the cost of this test and the region read does not depend on the size.
			if (width <= 1920) {
				expect(compareThumbnails(await thumbnailOf(empty), await thumbnailOf(withGlyph)).same).toBe(
					true,
				)
				expect(await regionsChanged(empty, page(size, [rect(x + 10, y, 14, 14)]), [centre])).toBe(
					true,
				)
			}
			expect(await regionsChanged(empty, withGlyph, [centre])).toBe(true)
			// A caret is one or two pixels wide, and a change far from the action point is not looked
			// at here: one picture holds both, so the page is built and decoded once for the two.
			const quiet = page(size, [rect(x + 12, y, 1, 16), rect(20, 20, 7, 10)])
			expect(await regionsChanged(empty, quiet, [centre])).toBe(false)
		})

		it(`reports a click that only drew one glyph as a change at ${width}x${height}`, async () => {
			const { host, state } = makeHost(size)
			const tool = createComputerUseTool(host, { settleMs: 0 })
			await run(tool, { type: 'screenshot', window_id: '0x10' })
			const frame = screenshotTargetSize(width, height, STANDARD_SCREENSHOT_LIMITS)
			const at = { x: Math.round(frame.width * 0.4), y: Math.round(frame.height * 0.5) }
			const sx = (at.x * width) / frame.width
			const sy = (at.y * height) / frame.height
			state.look = { blocks: [rect(Math.round(sx) + 12, Math.round(sy), 7, 10)] }
			const clicked = await run(tool, { type: 'mouse_click', at, button: 'left' })
			expect(textOf(clicked)).not.toContain(NOTHING)
			expect(clicked.data).not.toHaveProperty('noVisibleChange')
		}, 60_000)
	}

	it('ignores a caret blink after a click and still says nothing changed', async () => {
		const size: Size = { width: 1920, height: 1080, flat: true }
		const { host, state } = makeHost(size)
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'screenshot', window_id: '0x10' })
		const frame = screenshotTargetSize(1920, 1080, STANDARD_SCREENSHOT_LIMITS)
		const at = { x: Math.round(frame.width * 0.4), y: Math.round(frame.height * 0.5) }
		const sx = Math.round((at.x * 1920) / frame.width)
		const sy = Math.round((at.y * 1080) / frame.height)
		state.look = { blocks: [rect(sx + 12, sy, 1, 16)] }
		expect(textOf(await run(tool, { type: 'mouse_click', at, button: 'left' }))).toContain(NOTHING)
	}, 60_000)

	it('looks at an action point at the very edge of the screen', async () => {
		const size: Size = { width: 1920, height: 1080, flat: true }
		const { host, state } = makeHost(size)
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'screenshot', window_id: '0x10' })
		state.look = { blocks: [rect(4, 3, 7, 10)] }
		const corner = await run(tool, { type: 'mouse_click', at: { x: 1, y: 1 }, button: 'left' })
		expect(textOf(corner)).not.toContain(NOTHING)
		const frame = screenshotTargetSize(1920, 1080, STANDARD_SCREENSHOT_LIMITS)
		state.look = { blocks: [rect(1920 - 12, 1080 - 14, 7, 10)] }
		const far = await run(tool, {
			type: 'mouse_click',
			at: { x: frame.width - 1, y: frame.height - 1 },
			button: 'left',
		})
		expect(textOf(far)).not.toContain(NOTHING)
	}, 60_000)

	it('aims by fractions when the picture is scaled by different amounts across and down', async () => {
		// 2501x1303 fitted to a frame whose width and height scale a little differently.
		const size: Size = { width: 2501, height: 1303, flat: true }
		const frame = screenshotTargetSize(size.width, size.height, STANDARD_SCREENSHOT_LIMITS)
		expect(size.width / frame.width).not.toBeCloseTo(size.height / frame.height, 3)
		const { host, state } = makeHost(size)
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'screenshot', window_id: '0x10' })
		const at = { x: Math.round(frame.width * 0.9), y: Math.round(frame.height * 0.9) }
		const sx = Math.round((at.x * size.width) / frame.width)
		const sy = Math.round((at.y * size.height) / frame.height)
		state.look = { blocks: [rect(sx - 20, sy - 5, 8, 10)] }
		expect(textOf(await run(tool, { type: 'mouse_click', at, button: 'left' }))).not.toContain(
			NOTHING,
		)
	}, 60_000)

	it('says nothing when the screen was framed differently before the click', async () => {
		const first: Size = { width: 1920, height: 1080, flat: true }
		const records: ComputerUseTimingRecord[] = []
		const { host, state } = makeHost(first)
		const tool = createComputerUseTool(host, {
			settleMs: 0,
			onTiming: (record) => {
				records.push(record)
			},
		})
		await run(tool, { type: 'screenshot', window_id: '0x10' })
		// The picture is as flat as before, but cropped to another size: not comparable.
		state.size = { width: 1280, height: 720, flat: true }
		const text = textOf(await run(tool, CLICK))
		expect(text).not.toContain(NOTHING)
		expect(text).not.toContain('did not change')
		expect(records.at(-1)?.checks).toBeUndefined()
	}, 60_000)
})

describe('what is said about scrolls, key presses and window drags', () => {
	it('never second-guesses a key press, whatever it is', async () => {
		const { host } = makeHost()
		const records: ComputerUseTimingRecord[] = []
		const tool = createComputerUseTool(host, {
			settleMs: 0,
			onTiming: (record) => {
				records.push(record)
			},
		})
		await run(tool, { type: 'screenshot', window_id: '0x10' })
		for (const keys of ['ctrl+c', 'Escape', 'shift', 'cmd+a', 'F5', 'Enter', 'Tab', 'a']) {
			const text = textOf(await run(tool, { type: 'key', keys }))
			expect(text, keys).not.toContain(NOTHING)
			expect(records.at(-1)?.checks, keys).toBeUndefined()
		}
	})

	it('never gives advice about repeating, anywhere in what it says', async () => {
		const { host } = makeHost()
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'screenshot', window_id: '0x10' })
		const texts = [
			CLICK,
			{ ...CLICK, count: 2 },
			{ type: 'scroll', at: { x: 40, y: 40 }, direction: 'down', amount: 2 },
			{ type: 'mouse_drag', from: { x: 40, y: 40 }, to: { x: 80, y: 40 }, button: 'left' },
			{ type: 'key', keys: 'Enter' },
		]
		for (const input of texts) {
			const text = textOf(await run(tool, input))
			expect(text).not.toMatch(/missed|repeat/i)
		}
	})

	it('counts a window-frame drag that moved the window as a change', async () => {
		const { host, state } = makeHost()
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'screenshot', window_id: '0x10' })
		const drag = {
			type: 'mouse_drag',
			from: { x: 20, y: 5 },
			to: { x: 80, y: 5 },
			button: 'left',
		}
		expect(textOf(await run(tool, drag))).toContain(NOTHING)
		// The drag moved the window; its picture is the same, its bounds are not.
		state.moveOnDrag = true
		const moved = await run(tool, drag)
		expect(textOf(moved)).not.toContain(NOTHING)
		expect(moved.data).not.toHaveProperty('noVisibleChange')
	})
})

describe('what the person is shown of a JPEG call', () => {
	it('stays a JPEG for the observer and a PNG when PNG is asked for', async () => {
		for (const format of ['jpeg', 'png'] as const) {
			const { host } = makeHost(BIG)
			const seen: ComputerUseObservation[] = []
			const tool = createComputerUseTool(host, {
				settleMs: 0,
				screenshotFormat: format,
				onObservation: (observation) => seen.push(observation),
			})
			await run(tool, { type: 'screenshot', window_id: '0x10' })
			const shown = seen.at(-1) as ComputerUseObservation
			const bytes = Buffer.from(shown.data, 'base64')
			if (format === 'jpeg') {
				expect(shown.mimeType).toBe('image/jpeg')
				expect([...bytes.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff])
			} else {
				expect(shown.mimeType).toBe('image/png')
				expect(bytes.subarray(1, 4).toString()).toBe('PNG')
			}
		}
	}, 60_000)
})

describe('a viewer that cannot show a JPEG', () => {
	it('gets a PNG while the model still gets a JPEG', async () => {
		const { host } = makeHost(BIG)
		const seen: ComputerUseObservation[] = []
		const tool = createComputerUseTool(host, {
			settleMs: 0,
			screenshotFormat: 'jpeg',
			observationFormat: () => 'png',
			onObservation: (observation) => seen.push(observation),
		})
		const result = await run(tool, { type: 'screenshot', window_id: '0x10' })
		expect(imageBlock(result)).toMatchObject({ mediaType: 'image/jpeg' })
		const shown = seen.at(-1) as ComputerUseObservation
		expect(shown.mimeType).toBe('image/png')
		expect(Buffer.from(shown.data, 'base64').subarray(1, 4).toString()).toBe('PNG')
	}, 60_000)
})

describe('when JPEG is used', () => {
	it('keeps a PNG of about 150 KB or less as it is, without decoding it', async () => {
		const small = picture({}, { width: 640, height: 400, flat: true })
		expect(small.length).toBeLessThan(JPEG_MIN_PNG_BYTES)
		const sent = await fitPng(small, STANDARD_SCREENSHOT_LIMITS, 'jpeg')
		expect(sent.mediaType).toBe('image/png')
		expect(sent.data).toBe(small)
	})

	it('keeps a large PNG with a real alpha channel', async () => {
		const width = 600
		const height = 400
		const data = new Uint8Array(width * height * 4)
		let seed = 3
		for (let i = 0; i < data.length; i += 1) {
			seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff
			data[i] = (seed >> 16) % 256
		}
		for (let i = 3; i < data.length; i += 4) data[i] = i % 8 === 3 ? 120 : 255
		const png = Buffer.from(encode({ width, height, data, channels: 4, depth: 8 }))
		expect(png.length).toBeGreaterThan(JPEG_MIN_PNG_BYTES)
		const sent = await fitPng(png, STANDARD_SCREENSHOT_LIMITS, 'jpeg')
		expect(sent.mediaType).toBe('image/png')
	})
})

describe('a change far from the click', () => {
	const size: Size = { width: 3840, height: 2160, flat: true }
	// A small soft patch in the far corner: a status light, too faint for a thumbnail cell.
	const dot = { x: 3700, y: 80, width: 12, height: 12, shade: 150 }
	const click = { type: 'mouse_click', at: { x: 700, y: 400 }, button: 'left' }

	it('gives the plain line, a fact about the area around the click', async () => {
		const { host, state } = makeHost(size)
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'screenshot', window_id: '0x10' })
		state.look = { blocks: [dot] }
		const text = textOf(await run(tool, click))
		expect(text).toContain(`${NOTHING} after this click.`)
		expect(text).not.toMatch(/missed|repeat/i)
	}, 60_000)
})

describe('the picture format', () => {
	function gradient(w: number, h: number): Buffer {
		const data = new Uint8Array(w * h * 3)
		let seed = 7
		for (let y = 0; y < h; y += 1)
			for (let x = 0; x < w; x += 1) {
				seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff
				const base = 128 + 90 * Math.sin(x / 90) * Math.cos(y / 70)
				const at = (y * w + x) * 3
				data[at] = base + (seed % 5)
				data[at + 1] = base * 0.8 + ((seed >> 4) % 5)
				data[at + 2] = base * 0.6 + ((seed >> 8) % 5)
			}
		return Buffer.from(encode({ width: w, height: h, data, channels: 3, depth: 8 }))
	}

	/** Sharp text-like marks on a flat colour. */
	function textLike(w: number, h: number): Buffer {
		const data = new Uint8Array(w * h * 3).fill(250)
		for (let y = 8; y < h - 8; y += 14)
			for (let x = 12; x < w - 12; x += 7) {
				if ((x * 31 + y * 17) % 5 === 0) continue
				for (let dy = 0; dy < 8; dy += 1)
					for (let dx = 0; dx < 4; dx += 1)
						data.fill(20, ((y + dy) * w + x + dx) * 3, ((y + dy) * w + x + dx) * 3 + 3)
			}
		return Buffer.from(encode({ width: w, height: h, data, channels: 3, depth: 8 }))
	}

	it('keeps a text-like UI picture as PNG when the PNG is smaller', async () => {
		const source = textLike(1568, 882)
		const sent = await fitPng(source, STANDARD_SCREENSHOT_LIMITS, 'jpeg')
		expect(sent.mediaType).toBe('image/png')
	}, 60_000)

	it('sends a photo-like capture over 150 KB as JPEG', async () => {
		const source = gradient(1920, 1080)
		const sent = await fitPng(source, STANDARD_SCREENSHOT_LIMITS, 'jpeg')
		expect(sent.mediaType).toBe('image/jpeg')
	}, 60_000)

	it('encodes one PNG for a small capture and nothing else', async () => {
		const source = picture({}, { width: 640, height: 400, flat: true })
		const before = pngEncodes.count
		const sent = await fitPng(source, STANDARD_SCREENSHOT_LIMITS, 'jpeg')
		expect(sent.mediaType).toBe('image/png')
		expect(pngEncodes.count - before).toBeLessThanOrEqual(1)
	}, 60_000)

	it('encodes at most two pictures for a large one', async () => {
		const source = gradient(1920, 1080)
		const before = pngEncodes.count
		await fitPng(source, STANDARD_SCREENSHOT_LIMITS, 'jpeg')
		// One PNG; the JPEG is the other encode.
		expect(pngEncodes.count - before).toBeLessThanOrEqual(1)
	}, 60_000)
})

describe('the picture a check starts from', () => {
	afterEach(() => {
		vi.useRealTimers()
	})

	it('is cut from the same kind of source as the one it is compared with, after a pause', async () => {
		vi.useFakeTimers({ toFake: ['Date'] })
		// Grainy and larger than the model takes: the "after" is resized, the fresh "before" is not.
		const grainy: Size = { width: 1920, height: 1080, noisy: true }
		const { host, state } = makeHost(grainy)
		const records: ComputerUseTimingRecord[] = []
		const tool = createComputerUseTool(host, {
			settleMs: 0,
			screenshotFormat: 'jpeg',
			onTiming: (record) => {
				records.push(record)
			},
		})
		await run(tool, { type: 'screenshot', window_id: '0x10' })
		vi.setSystemTime(Date.now() + 6_000)
		const captures = state.captures
		const result = await run(tool, { type: 'mouse_click', at: { x: 40, y: 40 }, button: 'left' })
		expect(state.captures - captures).toBe(2)
		expect(records.at(-1)?.checks?.[0]).toMatchObject({ before: 'fresh', unchanged: true })
		expect(records.at(-1)?.checks?.[0]?.changedCells).toBe(0)
		expect(textOf(result)).toContain(NOTHING)
	}, 120_000)
})
