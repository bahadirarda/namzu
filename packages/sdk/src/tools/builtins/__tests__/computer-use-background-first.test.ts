import { encode } from 'fast-png'
import { describe, expect, it } from 'vitest'
import type {
	ComputerUseHost,
	ComputerUseResult,
	UiElement,
	UiSnapshot,
	WindowInfo,
	WindowInputAction,
} from '../../../types/computer-use/index.js'
import type { ToolContext, ToolResult } from '../../../types/tool/index.js'
import { createComputerUseTool } from '../computer-use.js'

/**
 * Background first: a task on a window that has a controls tree reads the tree and acts by ref.
 * The harness counts what each scripted task cost the person: whole-screen pictures, window
 * pictures, real pointer input and windows brought to the front.
 */

const png = Buffer.from(
	encode({
		width: 640,
		height: 400,
		data: new Uint8Array(640 * 400 * 3).fill(90),
		channels: 3,
		depth: 8,
	}),
)

const WINDOW: WindowInfo = {
	id: '0x10',
	title: 'Settings',
	app: 'Settings',
	pid: 7,
	bounds: { x: 0, y: 0, width: 640, height: 400 },
	focused: false,
	minimized: false,
}

interface Counts {
	displayShots: number
	windowShots: number
	pointer: number
	foreground: number
}

function tree(controls: boolean): UiSnapshot {
	const child = (name: string, i: number): UiElement => ({
		ref: `h:${i}`,
		role: 'Button',
		name,
		actions: ['invoke'],
	})
	return {
		windowId: '0x10',
		title: 'Settings',
		root: {
			ref: '',
			role: 'Window',
			name: 'Settings',
			children: controls ? ['Wi-Fi', 'Bluetooth', 'Night light'].map(child) : [],
		},
	}
}

function makeHost(controls: boolean) {
	const counts: Counts = { displayShots: 0, windowShots: 0, pointer: 0, foreground: 0 }
	const host: ComputerUseHost = {
		id: 'bg-host',
		capabilities: {
			displayServer: 'win32',
			screenshot: true,
			mouse: true,
			keyboard: true,
			cursorPosition: true,
			clipboard: false,
			windows: true,
			windowCapture: true,
			uiTree: true,
		},
		getDisplayGeometry: async () => ({ width: 640, height: 400, scaleFactor: 1 }),
		async execute(action): Promise<ComputerUseResult> {
			if (action.type === 'screenshot') {
				counts.displayShots++
				return {
					type: 'screenshot',
					result: {
						data: png,
						mimeType: 'image/png',
						width: 640,
						height: 400,
						display: { id: 'p', x: 0, y: 0, width: 640, height: 400, scaleFactor: 1 },
					},
				}
			}
			if (action.type.startsWith('mouse_') || action.type === 'scroll') counts.pointer++
			return { type: 'ok' }
		},
		listWindows: async () => [WINDOW],
		focusWindow: async (id) => {
			counts.foreground++
			return { ok: true, focusedId: id }
		},
		captureWindow: async () => {
			counts.windowShots++
			return {
				data: png,
				mimeType: 'image/png',
				width: 640,
				height: 400,
				window: WINDOW,
				captureId: `w${counts.windowShots}`,
			}
		},
		executeWindow: async () => undefined,
		uiSnapshot: async () => tree(controls),
		uiAct: async () => ({ ok: true, delivery: 'delivered_verified', retrySafety: 'safe' }),
	}
	return { host, counts }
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

function text(result: ToolResult): string {
	const content = Array.isArray(result.content) ? result.content : []
	return content
		.filter((block): block is { type: 'text'; text: string } => block.type === 'text')
		.map((block) => block.text)
		.join('\n')
}

/** "Open Settings and turn a switch", the way a model works it when it likes to look at the screen. */
async function turnASwitch(tool: ReturnType<typeof createComputerUseTool>) {
	await run(tool, { type: 'list_windows' })
	await run(tool, { type: 'ui_snapshot', window_id: '0x10' })
	await run(tool, { type: 'ui_act', ref: 'e3', action: 'invoke' })
	// A check of the state before saying what it is.
	const look = await run(tool, { type: 'screenshot' })
	await run(tool, { type: 'batch', actions: [{ type: 'ui_act', ref: 'e1', action: 'invoke' }] })
	return look
}

describe('background first', () => {
	it('a task on a window with controls takes no whole-screen picture and no real pointer input', async () => {
		const { host, counts } = makeHost(true)
		const tool = createComputerUseTool(host, { settleMs: 0 })
		const look = await turnASwitch(tool)
		expect(look.success).toBe(true)
		expect(counts.displayShots).toBe(0)
		expect(counts.pointer).toBe(0)
		expect(counts.foreground).toBe(0)
		expect(counts.windowShots).toBeGreaterThan(0)
		expect(text(look)).toContain('the one you are working in')
		expect(tool.usage()).toEqual({
			displayScreenshots: 0,
			windowScreenshots: 1,
			pointerActions: 0,
			windowsBroughtForward: 0,
		})
	})

	it('list_windows says which windows have controls and how input reaches them', async () => {
		const { host } = makeHost(true)
		const tool = createComputerUseTool(host, { settleMs: 0 })
		expect(text(await run(tool, { type: 'list_windows' }))).not.toContain('controls:')
		await run(tool, { type: 'ui_snapshot', window_id: '0x10' })
		expect(text(await run(tool, { type: 'list_windows' }))).toContain('controls: usable')
		const hostSays = createComputerUseTool(
			{
				...host,
				listWindows: async () => [{ ...WINDOW, controls: 'none', delivery: 'read-only' }],
			},
			{ settleMs: 0 },
		)
		const listed = text(await run(hostSays, { type: 'list_windows' }))
		expect(listed).toContain('controls: none')
		expect(listed).toContain('input: read-only')
	})

	it('a window with no controls is looked at as a window, not as the whole screen', async () => {
		const { host, counts } = makeHost(false)
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'ui_snapshot', window_id: '0x10' })
		await run(tool, { type: 'screenshot' })
		expect(counts.displayShots).toBe(0)
		expect(counts.windowShots).toBe(1)
		expect(counts.pointer).toBe(0)
	})

	it('the whole screen is taken when the model gives a reason', async () => {
		const { host, counts } = makeHost(true)
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'ui_snapshot', window_id: '0x10' })
		const shot = await run(tool, { type: 'screenshot', display_reason: 'a dialog opened outside' })
		expect(counts.displayShots).toBe(1)
		expect(text(shot)).toContain('display')
	})

	it('with no window read yet, a plain screenshot is still the display', async () => {
		const { host, counts } = makeHost(true)
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'screenshot' })
		expect(counts.displayShots).toBe(1)
	})

	it('a single ui_act on a read window ends with the control read-back and what changed, not a picture', async () => {
		const { host, counts } = makeHost(true)
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'ui_snapshot', window_id: '0x10' })
		const result = await run(tool, { type: 'ui_act', ref: 'e2', action: 'invoke' })
		expect(counts.displayShots).toBe(0)
		expect(counts.windowShots).toBe(0)
		const blocks = Array.isArray(result.content) ? result.content : []
		expect(blocks.some((block) => block.type === 'image')).toBe(false)
	})

	it('tells the model the order: controls first, a picture only when they cannot answer', () => {
		const { host } = makeHost(true)
		const { description } = createComputerUseTool(host)
		expect(description).toContain('A picture only')
		expect(description).not.toContain('Look at the screen before you say what state')
	})

	it('a host with no controls keeps the look-first line', () => {
		const { host } = makeHost(true)
		const { description } = createComputerUseTool({
			...host,
			capabilities: { ...host.capabilities, uiTree: false },
		})
		expect(description).toContain('Look at the screen before you say what state')
	})

	it('says so when the window cannot be captured any more, and shows the display only when asked', async () => {
		const { host, counts } = makeHost(true)
		const gone: ComputerUseHost = {
			...host,
			captureWindow: async () => {
				throw new Error('window closed')
			},
		}
		const tool = createComputerUseTool(gone, { settleMs: 0 })
		await run(tool, { type: 'ui_snapshot', window_id: '0x10' })
		const shot = await run(tool, { type: 'screenshot' })
		expect(shot.success).toBe(false)
		expect(shot.error).toContain('could not be captured (window closed)')
		expect(shot.error).toContain('No display screenshot was taken')
		expect(counts.displayShots).toBe(0)
		const asked = await run(tool, { type: 'screenshot', display_reason: 'the window closed' })
		expect(asked.success).toBe(true)
		expect(counts.displayShots).toBe(1)
	})

	it('tells a host which calls look past the window being worked in', async () => {
		const { host } = makeHost(true)
		const tool = createComputerUseTool(host, { settleMs: 0 })
		const beyond = (input: unknown) => tool.looksBeyondWindows(tool.inputSchema.parse(input))
		expect(beyond({ type: 'screenshot' })).toBe(true)
		await run(tool, { type: 'ui_snapshot', window_id: '0x10' })
		expect(beyond({ type: 'screenshot' })).toBe(false)
		expect(beyond({ type: 'ui_act', ref: 'e2', action: 'invoke' })).toBe(false)
		expect(beyond({ type: 'screenshot', display_reason: 'a dialog' })).toBe(true)
		expect(beyond({ type: 'list_windows' })).toBe(true)
		expect(beyond({ type: 'wait_for', until: 'window_appears', match: 'Save' })).toBe(true)
	})

	it('a batch of coordinate or keyboard steps after a window was read stays on that window', async () => {
		for (const steps of [
			[{ type: 'key', keys: 'Tab' }],
			[{ type: 'type_text', text: 'hi' }],
			[{ type: 'mouse_click', at: { x: 10, y: 10 } }],
			[{ type: 'wait', ms: 1 }],
		]) {
			const { host, counts } = makeHost(true)
			const tool = createComputerUseTool(host, { settleMs: 0 })
			await run(tool, { type: 'ui_snapshot', window_id: '0x10' })
			await run(tool, { type: 'batch', actions: steps })
			expect(counts.displayShots, JSON.stringify(steps)).toBe(0)
		}
	})

	it.each([
		{ type: 'key', keys: 'ENTER' },
		{ type: 'type_text', text: 'hi' },
	])('sends a first $type in the same call once the controls name the window', async (input) => {
		const { host, counts } = makeHost(true)
		const sent: WindowInputAction[] = []
		host.executeWindow = async (_, action) => {
			sent.push(action)
			return undefined
		}
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'ui_snapshot', window_id: '0x10' })
		const result = await run(tool, input)
		expect(result.success).toBe(true)
		expect(sent).toEqual([input])
		expect(counts.displayShots).toBe(0)
		expect(result.output).not.toContain('send the action again')
	})

	it('still holds a first click, and what a batch plans with it, for a picture to aim on', async () => {
		for (const actions of [
			[{ type: 'mouse_click', at: { x: 10, y: 10 } }],
			[
				{ type: 'key', keys: 'ENTER' },
				{ type: 'mouse_click', at: { x: 10, y: 10 } },
			],
		]) {
			const { host } = makeHost(true)
			const sent: WindowInputAction[] = []
			host.executeWindow = async (_, action) => {
				sent.push(action)
				return undefined
			}
			const tool = createComputerUseTool(host, { settleMs: 0 })
			await run(tool, { type: 'ui_snapshot', window_id: '0x10' })
			const result = await run(tool, { type: 'batch', actions })
			expect(sent).toEqual([])
			expect(result.output).toContain('send the action again')
		}
	})

	it.each([
		{ type: 'mouse_click', at: { x: 100, y: 100 } },
		{ type: 'mouse_drag', from: { x: 10, y: 10 }, to: { x: 100, y: 100 } },
		{ type: 'scroll', at: { x: 100, y: 100 }, direction: 'down', amount: 1 },
	])('holds a $type in the call after a first key, on a picture never shown', async (pointer) => {
		const { host, counts } = makeHost(true)
		const sent: WindowInputAction[] = []
		host.executeWindow = async (_, action) => {
			sent.push(action)
			return undefined
		}
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'ui_snapshot', window_id: '0x10' })
		const key = await run(tool, { type: 'key', keys: 'ENTER' })
		expect(JSON.stringify(key.content)).not.toContain('"image"')
		const result = await run(tool, pointer)
		expect(sent.map((action) => action.type)).toEqual(['key'])
		expect(result.output).toContain('send the action again')
		expect(JSON.stringify(result.content)).toContain('"image"')
		expect(counts.displayShots).toBe(0)
	})

	it('sends a second key after the first in its own call', async () => {
		const { host } = makeHost(true)
		const sent: WindowInputAction[] = []
		host.executeWindow = async (_, action) => {
			sent.push(action)
			return undefined
		}
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'ui_snapshot', window_id: '0x10' })
		await run(tool, { type: 'key', keys: 'ENTER' })
		await run(tool, { type: 'type_text', text: 'hi' })
		expect(sent.map((action) => action.type)).toEqual(['key', 'type_text'])
	})

	it.each(['Code', 'Settings-unnamed'])(
		'holds a first text where the application was not known when the call was judged (%s)',
		async (app) => {
			const { host } = makeHost(true)
			const sent: WindowInputAction[] = []
			host.executeWindow = async (_, action) => {
				sent.push(action)
				return undefined
			}
			host.listWindows = async () => []
			const captureWindow = host.captureWindow as NonNullable<typeof host.captureWindow>
			host.captureWindow = async (...args) => ({
				...(await captureWindow(...args)),
				window: { ...WINDOW, app },
			})
			const tool = createComputerUseTool(host, { settleMs: 0 })
			await run(tool, { type: 'ui_snapshot', window_id: '0x10' })
			const result = await run(tool, { type: 'type_text', text: 'hi' })
			expect(sent).toEqual([])
			expect(result.output).toContain('send the action again')
		},
	)

	it('keeps to the window it works in after a first key and a wait, with another in front', async () => {
		const { host, counts } = makeHost(true)
		const sent: WindowInputAction[] = []
		host.executeWindow = async (_, action) => {
			sent.push(action)
			return undefined
		}
		host.listWindows = async () => [
			{ ...WINDOW, id: '0x20', app: 'Front', title: 'Front', focused: true },
			WINDOW,
		]
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'ui_snapshot', window_id: '0x10' })
		await run(tool, { type: 'key', keys: 'ENTER' })
		await run(tool, { type: 'wait', ms: 1 })
		await run(tool, { type: 'key', keys: 'TAB' })
		await run(tool, { type: 'type_text', text: 'hello' })
		expect(sent.map((action) => action.type)).toEqual(['key', 'key', 'type_text'])
		expect(counts.displayShots).toBe(0)
	})

	it('judges a first text by the application its picture names, where the read named another', async () => {
		const { host } = makeHost(true)
		const sent: WindowInputAction[] = []
		host.executeWindow = async (_, action) => {
			sent.push(action)
			return undefined
		}
		host.listWindows = async () => []
		const uiSnapshot = host.uiSnapshot as NonNullable<typeof host.uiSnapshot>
		host.uiSnapshot = async (...args) => ({ ...(await uiSnapshot(...args)), app: 'Settings' })
		const captureWindow = host.captureWindow as NonNullable<typeof host.captureWindow>
		host.captureWindow = async (...args) => ({
			...(await captureWindow(...args)),
			window: { ...WINDOW, app: 'Code' },
		})
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'ui_snapshot', window_id: '0x10' })
		const result = await run(tool, { type: 'type_text', text: 'hi' })
		expect(sent).toEqual([])
		expect(result.error).toContain('does not type or press keys there')
	})

	it('judges the application of a first key by the window it goes to, not the one in front', async () => {
		const { host } = makeHost(true)
		host.listWindows = async () => [
			WINDOW,
			{ ...WINDOW, id: '0x20', app: 'Front', title: 'Front', focused: true },
		]
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'ui_snapshot', window_id: '0x10' })
		const input = tool.inputSchema.parse({ type: 'key', keys: 'ENTER' })
		expect(await tool.appsOf?.(input)).toEqual(['Settings'])
	})
})
