import { encode } from 'fast-png'
import { describe, expect, it } from 'vitest'
import type {
	ComputerUseHost,
	WindowCaptureOptions,
	WindowInfo,
	WindowScreenshotResult,
} from '../../../types/computer-use/index.js'
import type { ToolContext, ToolResult } from '../../../types/tool/index.js'
import { createComputerUseTool } from '../computer-use.js'

const png = Buffer.from(
	encode({
		width: 800,
		height: 400,
		data: new Uint8Array(800 * 400 * 3).fill(120),
		channels: 3,
		depth: 8,
	}),
)

const WINDOW: WindowInfo = {
	id: '0x1',
	title: 'Remote desktop',
	app: 'viewer.exe',
	pid: 9,
	bounds: { x: 0, y: 0, width: 800, height: 400 },
	focused: true,
	minimized: false,
}

function makeHost(options: { ocrMarks: boolean; marks?: WindowScreenshotResult['marks'] }) {
	const asked: Array<WindowCaptureOptions | undefined> = []
	const clicks: unknown[] = []
	const host: ComputerUseHost = {
		id: 'marks-host',
		capabilities: {
			displayServer: 'win32',
			screenshot: true,
			mouse: true,
			keyboard: true,
			cursorPosition: false,
			clipboard: false,
			windows: true,
			windowCapture: true,
			windowScroll: true,
			...(options.ocrMarks ? { ocrMarks: true } : {}),
		},
		getDisplayGeometry: async () => ({ width: 800, height: 400, scaleFactor: 1 }),
		execute: async () => ({ type: 'ok' }),
		listWindows: async () => [WINDOW],
		captureWindow: async (_id, _signal, captureOptions) => {
			asked.push(captureOptions)
			return {
				data: png,
				mimeType: 'image/png',
				width: 800,
				height: 400,
				window: WINDOW,
				captureId: 'w1',
				...(captureOptions?.marks && options.marks
					? { marks: options.marks, marksDrawn: true }
					: {}),
			}
		},
		executeWindow: async (_captureId, action) => {
			clicks.push(action)
			return { delivery: 'delivered_unverified', retrySafety: 'unsafe' }
		},
	}
	return { host, asked, clicks }
}

function context(): ToolContext {
	return {
		sessionId: '0190a5b2-7c3d-7e4f-8a9b-0c1d2e3f4a5b' as never,
		turnId: '4adf3fdd-2823-4640-be0a-5d21fe28b6d2' as never,
		workingDirectory: '/tmp',
		abortSignal: new AbortController().signal,
		env: {},
		log: () => {},
	}
}

async function run(
	tool: ReturnType<typeof createComputerUseTool>,
	input: unknown,
): Promise<ToolResult> {
	return tool.execute(tool.inputSchema.parse(input), context())
}

const textOf = (result: ToolResult): string =>
	(Array.isArray(result.content) ? result.content : [])
		.filter((block) => block.type === 'text')
		.map((block) => (block as { text: string }).text)
		.join('\n')

const MARKS = [
	{ n: 1, text: 'Save', x: 100, y: 200, width: 40, height: 20 },
	{ n: 2, text: 'Cancel changes', x: 300, y: 200, width: 100, height: 20 },
]

describe('computer_use text marks', () => {
	it('offers marks only when the host says it can read text', () => {
		const withText = createComputerUseTool(makeHost({ ocrMarks: true }).host, { settleMs: 0 })
		const without = createComputerUseTool(makeHost({ ocrMarks: false }).host, { settleMs: 0 })
		expect(JSON.stringify(withText.modelInputSchema)).toContain('"marks"')
		expect(JSON.stringify(without.modelInputSchema)).not.toContain('"marks"')
		expect(withText.description).toContain('marks: true')
		expect(without.description).not.toContain('marks: true')
	})

	it('asks the host for marks and lists each centre in the picture pixels, as untrusted text', async () => {
		const { host, asked } = makeHost({ ocrMarks: true, marks: MARKS })
		const tool = createComputerUseTool(host, { settleMs: 0 })
		const result = await run(tool, { type: 'screenshot', window_id: '0x1', marks: true })
		expect(asked).toEqual([{ marks: true }])
		const text = textOf(result)
		expect(text).toContain('Text marks (drawn on the picture)')
		expect(text).toContain('[1] "Save" at 120,210')
		expect(text).toContain('[2] "Cancel changes" at 350,210')
		expect(text).toContain('window-text-marks')
	})

	it('keeps asking for marks on later pictures of a window it was asked about, and not on others', async () => {
		const { host, asked } = makeHost({ ocrMarks: true, marks: MARKS })
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'screenshot', window_id: '0x1', marks: true })
		await run(tool, { type: 'screenshot', window_id: '0x1' })
		expect(asked).toEqual([{ marks: true }, { marks: true }])
		// The same tool, another window: nothing was asked about that one.
		const other = { ...WINDOW, id: '0x2', focused: false }
		host.listWindows = async () => [WINDOW, other]
		const capture = host.captureWindow as NonNullable<ComputerUseHost['captureWindow']>
		host.captureWindow = async (...args) => ({ ...(await capture(...args)), window: other })
		const second = await run(tool, { type: 'screenshot', window_id: '0x2' })
		expect(second.success).toBe(true)
		expect(asked[2]).toEqual({})
	})

	it('claims nothing about text when the host gave no marks', async () => {
		const { host } = makeHost({ ocrMarks: true })
		const tool = createComputerUseTool(host, { settleMs: 0 })
		const result = await run(tool, { type: 'screenshot', window_id: '0x1', marks: true })
		// No marks and no note from this host: nothing is claimed about text.
		expect(textOf(result)).not.toContain('Text marks')
	})

	it('a click at a listed centre goes to the window and is reported as the host reports it', async () => {
		const { host, clicks } = makeHost({ ocrMarks: true, marks: MARKS })
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'screenshot', window_id: '0x1', marks: true })
		const result = await run(tool, { type: 'mouse_click', at: { x: 120, y: 210 }, button: 'left' })
		expect(clicks).toHaveLength(1)
		expect(clicks[0]).toMatchObject({ type: 'mouse_click', at: { x: 120, y: 210 } })
		expect(result.success).toBe(true)
	})
})
