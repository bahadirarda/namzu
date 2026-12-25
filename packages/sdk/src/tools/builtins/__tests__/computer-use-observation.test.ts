import { encode } from 'fast-png'
import { describe, expect, it, vi } from 'vitest'
import type {
	ComputerUseAction,
	ComputerUseHost,
	ComputerUseResult,
	UiSnapshot,
	WindowInfo,
} from '../../../types/computer-use/index.js'
import type { ToolContext, ToolResult } from '../../../types/tool/index.js'
import { type ComputerUseObservation, createComputerUseTool } from '../computer-use.js'

/**
 * What a host that shows a person the computer work needs from the tool: which application a call
 * works on, which calls close or delete, the picture the model received, and the first use of each
 * application.
 */

const png = Buffer.from(
	encode({
		width: 1600,
		height: 1000,
		data: new Uint8Array(1600 * 1000 * 3).fill(120),
		channels: 3,
		depth: 8,
	}),
)

const win = (id: string, app: string, x: number, focused: boolean): WindowInfo => ({
	id,
	title: `${app} window`,
	app,
	pid: 100 + Number(id),
	bounds: { x, y: 0, width: 800, height: 1000 },
	focused,
	minimized: false,
})

function makeHost(): ComputerUseHost {
	const windows = [win('1', 'Notepad', 0, true), win('2', 'Edge', 800, false)]
	return {
		id: 'obs-host',
		capabilities: {
			displayServer: 'win32',
			screenshot: true,
			mouse: true,
			keyboard: true,
			cursorPosition: true,
			clipboard: false,
			windows: true,
			uiTree: true,
		},
		async getDisplayGeometry() {
			return { width: 1600, height: 1000, scaleFactor: 1 }
		},
		async execute(action: ComputerUseAction): Promise<ComputerUseResult> {
			return action.type === 'screenshot'
				? {
						type: 'screenshot',
						result: {
							data: png,
							mimeType: 'image/png',
							width: 1600,
							height: 1000,
							display: { id: 'p', x: 0, y: 0, width: 1600, height: 1000, scaleFactor: 1 },
						},
					}
				: { type: 'ok' }
		},
		listWindows: async () => windows,
		focusWindow: async (id) => ({ ok: true, focusedId: id }),
		async uiSnapshot(): Promise<UiSnapshot> {
			return {
				windowId: '1',
				title: 'Save',
				app: 'Notepad',
				root: {
					ref: '',
					role: 'Window',
					name: 'Save',
					children: [
						{ ref: 'h:five', role: 'Button', name: 'Beş', actions: ['invoke'] },
						{ ref: 'h:dont', role: 'Button', name: 'Kaydetme', actions: ['invoke'] },
					],
				},
			}
		},
		async uiAct() {
			return { ok: true }
		},
	}
}

const context = (id = 'call-1'): ToolContext => ({
	sessionId: '0190a5b2-7c3d-7e4f-8a9b-0c1d2e3f4a5b' as never,
	turnId: '4adf3fdd-2823-4640-be0a-5d21fe28b6d2' as never,
	workingDirectory: '/tmp',
	abortSignal: new AbortController().signal,
	env: {},
	log: () => {},
	toolUseId: id,
})

async function run(
	tool: ReturnType<typeof createComputerUseTool>,
	input: unknown,
	id?: string,
): Promise<ToolResult> {
	return tool.execute(tool.inputSchema.parse(input), context(id))
}

describe('visual panel observations', () => {
	function panel() {
		const base = makeHost()
		const window = win('1', 'Notepad', 0, true)
		const sent: unknown[] = []
		let grabs = 0
		let trees = 0
		const grab = async () => ({
			data: png,
			mimeType: 'image/png' as const,
			width: 1600,
			height: 1000,
			window,
			captureId: `capture-${++grabs}`,
			capturedAtMs: 1024.5,
			modifiers: ['option', 'shift'] as const,
		})
		const host: ComputerUseHost = {
			...base,
			capabilities: {
				...base.capabilities,
				windowCapture: true,
				windowNamedKeys: ['tab', 'pageup', 'fn', 'cmd+q'],
				windowKeyChords: ['ctrl+u', 'cmd+q', 'ctrl+enter', 'cmd+f'],
				mouseClickButtons: ['left', 'right'],
				mouseDragButtons: [],
			},
			captureWindow: grab,
			async freshWindowFrame() {
				throw Error('inspect must not reuse a sampled frame')
			},
			async executeWindow(id, action) {
				sent.push({ id, action })
			},
			async uiSnapshot() {
				trees++
				return {
					windowId: '1',
					root: { role: 'TextField', ref: 'a', name: 'Private', states: ['focused', 'protected'] },
				}
			},
		}
		const tool = createComputerUseTool(host, {
			requireFocusedWindow: true,
			visualWindowObservations: true,
			settleMs: 0,
			screenshotAfterActions: false,
		})
		return { tool, sent, counts: () => ({ grabs, trees }) }
	}
	it('advertises only scoped input and bounded waits on a visual window host', () => {
		expect(panel().tool.commandProfile).toEqual({
			maxCoordinate: 32768,
			maxWaitMs: 10000,
			namedKeys: ['tab', 'pageup'],
			commandChords: ['ctrl+u', 'cmd+f'],
			mouseClickButtons: ['left', 'right'],
			mouseDragButtons: [],
			scroll: true,
			controls: true,
			inspect: true,
		})
		expect(
			createComputerUseTool(makeHost(), {
				requireFocusedWindow: true,
				visualWindowObservations: true,
			}).commandProfile,
		).toBeUndefined()
	})
	it('binds waits to the current turn and subtracts time already spent in review', async () => {
		vi.useFakeTimers()
		try {
			const { tool, counts } = panel()
			const wait = { type: 'wait', ms: 25, until_ms: 25 }
			expect((await run(tool, wait)).success).toBe(false)
			expect(counts().grabs).toBe(0)
			await run(tool, { type: 'screenshot', window_id: '1' })
			expect((await run(tool, { ...wait, until_ms: 500 })).success).toBe(false)
			await vi.advanceTimersByTimeAsync(30)
			const result = await run(tool, wait)
			expect(result.success, result.error).toBe(true)
			expect(performance.now()).toBe(30)
			const otherTurn = { ...context(), turnId: 'next' as never }
			const stale = await tool.execute(tool.inputSchema.parse(wait), otherTurn)
			expect(stale.success).toBe(false)
			expect(counts().grabs).toBe(1)
		} finally {
			vi.useRealTimers()
		}
	})
	it('stops foreground shortcuts when the observed modifiers are still down', async () => {
		const { tool, sent } = panel()
		await run(tool, { type: 'screenshot', window_id: '1' })
		const result = await run(tool, {
			type: 'key',
			keys: 'ctrl+u',
			screenshot_id: 's1',
			delivery_mode: 'foreground',
		})
		expect(result.success).toBe(false)
		expect(result.error).toContain('modifier')
		expect(sent).toEqual([])
	})
	it('inspects a new image without a tree, rebases pixels and rejects the preceding frame', async () => {
		const { tool, sent, counts } = panel()
		const view = { type: 'screenshot', window_id: '1' }
		const initial = await run(tool, view)
		const detail = await run(tool, { ...view, detail: 'high' })
		const meta = (r: ToolResult) =>
			(r.data as { screenshot: { width: number; height: number; id: string } }).screenshot
		expect(meta(initial).width).toBeLessThan(meta(detail).width)
		expect(meta(detail)).toMatchObject({
			id: 's2',
			preparedUtc: expect.stringMatching(/Z$/u),
			repeatedSample: true,
			capturedAtMs: 1024.5,
			modifiers: ['option', 'shift'],
			receivedAtMs: expect.any(Number),
			preparedAtMs: expect.any(Number),
		})
		expect(Array.isArray(detail.content) && detail.content[0]).toMatchObject({
			type: 'text',
			text: expect.stringContaining('Repeated source sample'),
		})
		expect(counts()).toEqual({ grabs: 2, trees: 0 })
		const click = {
			type: 'mouse_click',
			button: 'left',
			at: { x: Math.floor(meta(detail).width / 2), y: Math.floor(meta(detail).height / 2) },
		}
		expect((await run(tool, { ...click, screenshot_id: 's1' })).success).toBe(false)
		expect(sent).toEqual([])
		const result = await run(tool, { ...click, screenshot_id: 's2' })
		expect(result.success, result.error).toBe(true)
		expect(sent).toEqual([
			{
				id: 'capture-2',
				action: expect.objectContaining({ type: 'mouse_click', at: { x: 800, y: 500 } }),
			},
		])
	})
	it('refuses an unbound detailed look and keeps protected-field checks local', async () => {
		const { tool, sent, counts } = panel()
		expect((await run(tool, { type: 'screenshot', detail: 'high' })).success).toBe(false)
		expect(counts().grabs).toBe(0)
		await run(tool, { type: 'screenshot', window_id: '1' })
		const result = await run(tool, { type: 'type_text', text: 'demo', screenshot_id: 's1' })
		expect(result.success).toBe(false)
		expect(result.error).toContain('protected')
		expect(counts().trees).toBe(1)
		expect(sent).toEqual([])
	})
})

describe('the application a computer call works on', () => {
	it('is the window under a click on the display, and the window in front for keys', async () => {
		const tool = createComputerUseTool(makeHost(), { settleMs: 0 })
		await run(tool, { type: 'screenshot' })
		expect(await tool.appOf({ type: 'mouse_click', at: { x: 100, y: 100 } })).toBe('Notepad')
		expect(await tool.appOf({ type: 'mouse_click', at: { x: 1000, y: 100 } })).toBe('Edge')
		expect(await tool.appOf({ type: 'key', keys: 'CTRL+S' })).toBe('Notepad')
	})

	it('is the window a call names', async () => {
		const tool = createComputerUseTool(makeHost(), { settleMs: 0 })
		expect(await tool.appOf({ type: 'screenshot', window_id: '2' })).toBe('Edge')
		expect(await tool.appOf({ type: 'focus_window', window_id: '9' })).toBeUndefined()
	})

	it('lists every application a batch reaches, not only the first', async () => {
		const tool = createComputerUseTool(makeHost(), { settleMs: 0 })
		await run(tool, { type: 'screenshot' })
		const batch = {
			type: 'batch',
			actions: [
				{ type: 'mouse_click', at: { x: 100, y: 100 } },
				{ type: 'mouse_click', at: { x: 1000, y: 100 } },
				{ type: 'mouse_click', at: { x: 110, y: 110 } },
			],
		}
		expect(await tool.appsOf(batch)).toEqual(['Notepad', 'Edge'])
		expect(await tool.appOf(batch)).toBe('Notepad')
	})

	it('is not guessed when the host cannot list windows', async () => {
		const host = makeHost()
		const { listWindows: _gone, ...bare } = host
		const tool = createComputerUseTool(bare as ComputerUseHost, { settleMs: 0 })
		await run(tool, { type: 'screenshot' })
		expect(await tool.appOf({ type: 'mouse_click', at: { x: 5, y: 5 } })).toBeUndefined()
	})
})

describe('a call that is still put to a person in an allowed application', () => {
	it('is a key that closes or deletes, never an ordinary one', () => {
		const tool = createComputerUseTool(makeHost(), { settleMs: 0 })
		expect(tool.consequence({ type: 'key', keys: 'ALT+F4' })).toBe('presses ALT+F4')
		expect(tool.consequence({ type: 'key', keys: 'ctrl+q' })).toBeDefined()
		expect(tool.consequence({ type: 'key', keys: 'DELETE' })).toBeDefined()
		expect(tool.consequence({ type: 'key', keys: 'CTRL+L' })).toBeUndefined()
		expect(tool.consequence({ type: 'type_text', text: 'delete everything' })).toBeUndefined()
	})

	it('is a control whose name says it discards, sends or closes, in Turkish too', async () => {
		const tool = createComputerUseTool(makeHost(), { settleMs: 0 })
		await run(tool, { type: 'screenshot' })
		await run(tool, { type: 'ui_snapshot', window_id: '1' })
		const dont = [...Array(8).keys()]
			.map((n) => `e${n + 1}`)
			.find((ref) => tool.describeUiRef(ref)?.includes('Kaydetme'))
		const five = [...Array(8).keys()]
			.map((n) => `e${n + 1}`)
			.find((ref) => tool.describeUiRef(ref)?.includes('Beş'))
		expect(dont && tool.consequence({ type: 'ui_act', ref: dont, action: 'invoke' })).toContain(
			'Kaydetme',
		)
		expect(
			five && tool.consequence({ type: 'ui_act', ref: five, action: 'invoke' }),
		).toBeUndefined()
		expect(
			tool.consequence({ type: 'ui_act', ref: 'e1', action: 'invoke', intent: 'delete the file' }),
		).toBeDefined()
	})

	it('is found inside a batch', () => {
		const tool = createComputerUseTool(makeHost(), { settleMs: 0 })
		expect(
			tool.consequence({
				type: 'batch',
				actions: [
					{ type: 'key', keys: 'CTRL+A' },
					{ type: 'key', keys: 'ALT+F4' },
				],
			}),
		).toBe('presses ALT+F4')
	})
})

// Each call here decodes, scales and re-encodes a 1600x1000 PNG in plain
// JavaScript. Locally a test takes well under a second; under the coverage
// run on a shared CI runner the same CPU work has taken more than five, so the
// limit is raised for this group only. Nothing here waits on a clock.
describe('what the person is shown of a call', { timeout: 30_000 }, () => {
	it('is the picture the model got, made small, with the click point as fractions', async () => {
		const seen: ComputerUseObservation[] = []
		const tool = createComputerUseTool(makeHost(), {
			settleMs: 0,
			onObservation: (observation) => seen.push(observation),
		})
		// The model looked at the windows before acting, as it is told to.
		await run(tool, { type: 'list_windows' }, 'call-w')
		const look = await run(tool, { type: 'screenshot' }, 'call-0')
		const shot = (look.data as { screenshot: { width: number; height: number } }).screenshot
		await run(tool, { type: 'mouse_click', at: { x: 400, y: 250 } }, 'call-1')
		const click = seen.at(-1) as ComputerUseObservation
		expect(click).toMatchObject({
			toolUseId: 'call-1',
			app: 'Notepad',
			mimeType: 'image/png',
		})
		expect(Math.max(click.width, click.height)).toBeLessThanOrEqual(720)
		expect(Buffer.from(click.data, 'base64').subarray(1, 4).toString()).toBe('PNG')
		// Where the model clicked, as a share of the screenshot it clicked on.
		expect(click.point?.x).toBeCloseTo(400 / shot.width, 3)
		expect(click.point?.y).toBeCloseTo(250 / shot.height, 3)
		expect(click.action.toLowerCase()).toContain('click')
		// A look at the screen has no click point.
		expect(seen[0]?.point).toBeUndefined()
	})

	it('costs the host one window read to place a display call, none to name its application', async () => {
		const host = makeHost()
		let lists = 0
		const listed = host.listWindows as NonNullable<ComputerUseHost['listWindows']>
		host.listWindows = async (signal) => {
			lists++
			return listed(signal)
		}
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'screenshot' })
		await run(tool, { type: 'mouse_click', at: { x: 100, y: 100 } })
		// One read places the call for the app-kind check; naming the app adds none.
		expect(lists).toBe(1)
		// A review screen asking for it before the call does read the windows.
		await tool.appOf({ type: 'mouse_click', at: { x: 100, y: 100 } })
		expect(lists).toBe(2)
	})

	it('never changes the call when the host observer throws', async () => {
		const tool = createComputerUseTool(makeHost(), {
			settleMs: 0,
			onObservation: () => {
				throw new Error('view closed')
			},
		})
		const result = await run(tool, { type: 'screenshot' })
		expect(result.success).toBe(true)
	})

	it('says "Using <app>" once, on the first call that works in it', async () => {
		const tool = createComputerUseTool(makeHost(), { settleMs: 0 })
		await run(tool, { type: 'list_windows' })
		await run(tool, { type: 'screenshot' })
		const first = await run(tool, { type: 'mouse_click', at: { x: 100, y: 100 } })
		expect(first.data).toMatchObject({ firstUseOf: 'Notepad' })
		expect(tool.presentResult?.({ type: 'mouse_click' } as never, first)).toMatchObject({
			label: 'Using Notepad',
		})
		// A lowercase process name reads as a name.
		expect(
			tool.presentResult?.({ type: 'mouse_click' } as never, {
				...first,
				data: { firstUseOf: 'msedge.exe' },
			}),
		).toMatchObject({ label: 'Using Microsoft Edge' })
		const second = await run(tool, { type: 'mouse_click', at: { x: 120, y: 120 } })
		expect(second.data).not.toHaveProperty('firstUseOf')
		const other = await run(tool, { type: 'mouse_click', at: { x: 1000, y: 100 } })
		expect(other.data).toMatchObject({ firstUseOf: 'Edge' })
	})
})
