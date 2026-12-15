import { encode } from 'fast-png'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ComputerUseHost, WindowInfo } from '../../../types/computer-use/index.js'
import type { ToolContext, ToolResult } from '../../../types/tool/index.js'
import {
	STANDARD_SCREENSHOT_LIMITS,
	THUMBNAIL_HEIGHT,
	THUMBNAIL_WIDTH,
	compareThumbnails,
	fitPng,
	thumbnailOf,
} from '../computer-use-image.js'
import {
	type ComputerUseTimingRecord,
	DEFAULT_SCREENSHOT_FORMAT,
	createComputerUseTool,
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
	/** Added to a few pixels everywhere, like a blinking caret or a clock. */
	noise?: number
}

function picture(look: Look = {}): Buffer {
	// A wallpaper-like grain, the same in every call: a flat fill would pack smaller as a PNG,
	// and the same grain before and after is what "nothing changed" looks like.
	const data = new Uint8Array(WIDTH * HEIGHT * 3)
	let seed = 11
	for (let i = 0; i < data.length; i += 1) {
		seed = (seed * 1103515245 + 12345) & 0x7fffffff
		data[i] = 230 + (seed % 7)
	}
	if (look.block) {
		const { x, y, width, height } = look.block
		for (let row = y; row < y + height; row += 1)
			for (let col = x; col < x + width; col += 1)
				data.fill(40, (row * WIDTH + col) * 3, (row * WIDTH + col) * 3 + 3)
	}
	if (look.noise) {
		// One pixel in 400, a few levels off: far below what a person would call a change.
		for (let i = 0; i < data.length; i += 1200) data[i] = (data[i] as number) - look.noise
	}
	return Buffer.from(encode({ width: WIDTH, height: HEIGHT, data, channels: 3, depth: 8 }))
}

const WINDOW: WindowInfo = {
	id: '0x10',
	title: 'Form',
	app: 'Forms',
	pid: 7,
	bounds: { x: 0, y: 0, width: WIDTH, height: HEIGHT },
	focused: true,
	minimized: false,
}

function makeHost() {
	const state = { look: {} as Look, captures: 0, sent: [] as string[] }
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
		getDisplayGeometry: async () => ({ width: WIDTH, height: HEIGHT, scaleFactor: 1 }),
		async execute(action) {
			state.sent.push(action.type)
			return {
				type: 'screenshot',
				result: {
					data: picture(state.look),
					mimeType: 'image/png',
					width: WIDTH,
					height: HEIGHT,
					display: { id: 'p', x: 0, y: 0, width: WIDTH, height: HEIGHT, scaleFactor: 1 },
				},
			}
		},
		listWindows: async () => [WINDOW],
		focusWindow: async (id) => ({ ok: true, focusedId: id }),
		captureWindow: async () => {
			state.captures += 1
			return {
				data: picture(state.look),
				mimeType: 'image/png',
				width: WIDTH,
				height: HEIGHT,
				window: WINDOW,
				captureId: `w${state.captures}`,
			}
		},
		executeWindow: async (_captureId, action) => {
			state.sent.push(action.type)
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

const NOTHING = 'Nothing on the screen changed'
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
		const png = picture(TICKED)
		const jpeg = (await fitPng(png, STANDARD_SCREENSHOT_LIMITS, 'jpeg')).data
		expect(compareThumbnails(await thumbnailOf(png), await thumbnailOf(jpeg)).same).toBe(true)
	})
})

describe('the picture format', () => {
	it('names JPEG as the default', () => {
		expect(DEFAULT_SCREENSHOT_FORMAT).toBe('jpeg')
	})

	it('sends JPEG to the model unless PNG is asked for', async () => {
		const jpegTool = createComputerUseTool(makeHost().host, { settleMs: 0 })
		const jpeg = await run(jpegTool, { type: 'screenshot', window_id: '0x10' })
		const block = imageBlock(jpeg)
		expect(block).toMatchObject({ type: 'image', mediaType: 'image/jpeg' })
		expect(Buffer.from((block as { data: string }).data, 'base64').subarray(0, 3)).toEqual(
			Buffer.from([0xff, 0xd8, 0xff]),
		)
		expect(jpeg.data).toMatchObject({ screenshot: { mimeType: 'image/jpeg' } })

		const pngTool = createComputerUseTool(makeHost().host, { settleMs: 0, screenshotFormat: 'png' })
		const png = await run(pngTool, { type: 'screenshot', window_id: '0x10' })
		expect(imageBlock(png)).toMatchObject({ mediaType: 'image/png' })
		expect(png.data).toMatchObject({ screenshot: { mimeType: 'image/png' } })
	})

	it('follows a function asked before every capture', async () => {
		let format: 'png' | 'jpeg' = 'jpeg'
		const tool = createComputerUseTool(makeHost().host, {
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
				seed = (seed * 1103515245 + 12345) & 0x7fffffff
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

	it('names the action: double click, scroll and key press', async () => {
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
		expect(textOf(await run(tool, { type: 'key', keys: 'Enter' }))).toContain(
			`${NOTHING} after this key press.`,
		)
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
		expect(state.captures - capturesBefore).toBe(2)
		expect(textOf(result)).toContain(NOTHING)
		expect(records.at(-1)?.checks?.[0]).toMatchObject({ before: 'fresh', unchanged: true })
		// The model's coordinates still mean the picture it saw: the next click is not refused as stale.
		expect((await run(tool, CLICK)).success).toBe(true)
	})
})
