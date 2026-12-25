import { encode } from 'fast-png'
import { describe, expect, it, vi } from 'vitest'
import type {
	ComputerUseHost,
	UiActResult,
	UiElement,
	UiSnapshot,
	WindowInfo,
} from '../../../types/computer-use/index.js'
import type { ToolContext, ToolResult } from '../../../types/tool/index.js'
import { createComputerUseTool } from '../computer-use.js'

/**
 * How a batch ends and what a pixel action says about itself: the window's
 * controls when they were read, the picture when not; a click refused when
 * its window moved; "no visible change"; and a window the action closed.
 */

const picture = (shade: number): Buffer =>
	Buffer.from(
		encode({
			width: 64,
			height: 64,
			data: new Uint8Array(64 * 64 * 3).fill(shade),
			channels: 3,
			depth: 8,
		}),
	)

const BASE: WindowInfo = {
	id: '0x10',
	title: 'Form',
	app: 'Forms',
	pid: 7,
	bounds: { x: 10, y: 20, width: 64, height: 64 },
	focused: true,
	minimized: false,
}

function button(name: string): UiElement {
	return {
		ref: `h:${name}`,
		role: 'Button',
		name,
		actions: ['invoke'],
	}
}

interface Fixture {
	listed: WindowInfo[]
	shade: number
	captureFails: boolean
	tree: UiElement[]
	actResult: (ref: string) => UiActResult
	sent: string[]
	events: string[]
}

function makeHost(overrides: Partial<Fixture> = {}) {
	const fixture: Fixture = {
		listed: [BASE],
		shade: 90,
		captureFails: false,
		tree: [button('Save'), button('Close')],
		actResult: () => ({ ok: true }),
		sent: [],
		events: [],
		...overrides,
	}
	const host: ComputerUseHost = {
		id: 'verify-host',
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
		getDisplayGeometry: async () => ({ width: 64, height: 64, scaleFactor: 1 }),
		async execute(action) {
			fixture.events.push(`display:${action.type}`)
			return {
				type: 'screenshot',
				result: {
					data: picture(200),
					mimeType: 'image/png',
					width: 64,
					height: 64,
					display: {
						id: 'p',
						x: 0,
						y: 0,
						width: 64,
						height: 64,
						scaleFactor: 1,
					},
				},
			}
		},
		listWindows: async () => fixture.listed,
		focusWindow: async (id) => ({ ok: true, focusedId: id }),
		captureWindow: async (id) => {
			fixture.events.push('capture')
			if (fixture.captureFails) throw new Error('window not found')
			return {
				data: picture(fixture.shade),
				mimeType: 'image/png',
				width: 64,
				height: 64,
				window: fixture.listed.find((w) => w.id === id) ?? BASE,
				captureId: 'w1',
			}
		},
		executeWindow: async (_captureId, action) => {
			fixture.sent.push(action.type)
			return undefined
		},
		async uiSnapshot(): Promise<UiSnapshot> {
			fixture.events.push('tree')
			return {
				windowId: '0x10',
				root: {
					ref: '',
					role: 'Window',
					name: 'Form',
					children: fixture.tree,
				},
				total: fixture.tree.length + 1,
			}
		},
		async uiAct(ref) {
			fixture.sent.push(`act:${ref}`)
			return fixture.actResult(ref)
		},
	}
	return { host, fixture }
}

const context = (): ToolContext => ({
	sessionId: '0190a5b2-7c3d-7e4f-8a9b-0c1d2e3f4a5b' as never,
	turnId: '4adf3fdd-2823-4640-be0a-5d21fe28b6d2' as never,
	workingDirectory: '/tmp',
	abortSignal: new AbortController().signal,
	env: {},
	log: () => {},
})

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

const hasImage = (result: ToolResult): boolean =>
	Array.isArray(result.content) && result.content.some((block) => block.type === 'image')

const click = { type: 'mouse_click', at: { x: 5, y: 5 }, button: 'left' }

describe('foreground draft verification', () => {
	const type = { type: 'type_text', text: 'draft' }
	const enter = { type: 'key', keys: 'Enter' }
	const field = (name: string): UiElement => ({
		ref: `h:${name}`,
		role: 'AXTextField',
		name,
		value: '',
		actions: ['set_value'],
	})
	const set = { type: 'ui_act', action: 'set_value', ref: 'e1', value: 'Demo' }
	const invoke = { type: 'ui_act', action: 'invoke', ref: 'e2' }

	it.each([
		[set, click],
		[set, invoke],
		[set, { type: 'ui_act', action: 'toggle', ref: 'e2' }],
		[set, { type: 'key', keys: 'Cmd+Return' }],
		[{ type: 'ui_do', action: 'set_value', target: 'Name', value: 'Demo' }, enter],
	])('verifies the draft after %j before %j', async (write, submit) => {
		const { host, fixture } = makeHost({
			tree: [field('Name'), button('Send')],
			actResult: () => ({ ok: true, delivery: 'delivered_verified' }),
		})
		const tool = createComputerUseTool(host, {
			requireFocusedWindow: true,
			settleMs: 0,
			advisor: { acts: true, pick: async () => undefined },
		})
		await run(tool, { type: 'screenshot', window_id: BASE.id })
		await run(tool, { type: 'ui_snapshot', window_id: BASE.id })
		const result = await run(tool, { type: 'batch', actions: [write, submit, enter] })
		expect(result.success).toBe(false)
		expect(result.error).toContain('Verify the draft and target')
		expect(result.data).toMatchObject({
			steps: [
				{ status: 'done', delivery: 'delivered_verified' },
				{ status: 'failed' },
				{ status: 'not run' },
			],
		})
		expect(fixture.sent).toEqual(['act:h:Name'])
	})

	it('allows two field writes and a separately reviewed action', async () => {
		const { host, fixture } = makeHost({ tree: [field('Name'), field('Alias'), button('Next')] })
		const tool = createComputerUseTool(host, { requireFocusedWindow: true, settleMs: 0 })
		await run(tool, { type: 'ui_snapshot', window_id: BASE.id })
		const result = await run(tool, {
			type: 'batch',
			actions: [set, { ...set, ref: 'e2', value: 'Example' }],
		})
		expect(result.success).toBe(true)
		expect(fixture.sent).toEqual(['act:h:Name', 'act:h:Alias'])
		expect((await run(tool, { ...invoke, ref: 'e3' })).success).toBe(true)
		expect(fixture.sent).toEqual(['act:h:Name', 'act:h:Alias', 'act:h:Next'])
	})

	it('keeps non-foreground field batches unchanged', async () => {
		const { host, fixture } = makeHost({ tree: [field('Name'), button('Next')] })
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'ui_snapshot', window_id: BASE.id })
		expect((await run(tool, { type: 'batch', actions: [set, invoke] })).success).toBe(true)
		expect(fixture.sent).toEqual(['act:h:Name', 'act:h:Next'])
	})

	it.each([
		enter,
		{ type: 'key', keys: 'RETURN' },
		{ type: 'key', keys: 'ctrl+Enter' },
		{ type: 'key', keys: ' Cmd + SHIFT + return ' },
		{ type: 'key', keys: 'shift+enter' },
		click,
		{ type: 'ui_act', action: 'invoke', ref: 'e1' },
		{ type: 'ui_act', action: 'toggle', ref: 'e1' },
		{ type: 'ui_do', action: 'invoke', target: 'Send' },
	])('stops before %j and returns one observation without repeating the text', async (submit) => {
		const { host, fixture } = makeHost({ tree: [button('Send')] })
		const tool = createComputerUseTool(host, {
			requireFocusedWindow: true,
			settleMs: 0,
			advisor: { acts: true, pick: async () => undefined },
		})
		expect(tool.description).toContain('verify the draft')
		await run(tool, { type: 'screenshot', window_id: BASE.id })
		fixture.events.length = 0
		const result = await run(tool, { type: 'batch', actions: [type, submit, enter] })
		expect(result.success).toBe(false)
		expect(result.error).toContain('Text input was already sent')
		expect(text(result)).toContain('Do not type it again')
		expect(text(result)).toContain('Verify the draft and target')
		expect(result.data).toMatchObject({
			steps: [{ status: 'done' }, { status: 'failed' }, { status: 'not run' }],
			screenshot: { id: 's2', window: { id: BASE.id } },
		})
		expect(hasImage(result)).toBe(true)
		expect(fixture.sent).toEqual(['type_text'])
		expect(fixture.events).toEqual(['capture'])
	})

	it('does not recapture a stale frame for a click held back after typing', async () => {
		vi.useFakeTimers({ toFake: ['Date'] })
		try {
			const { host, fixture } = makeHost()
			const tool = createComputerUseTool(host, { requireFocusedWindow: true, settleMs: 0 })
			await run(tool, { type: 'screenshot', window_id: BASE.id })
			fixture.events.length = 0
			vi.setSystemTime(Date.now() + 60_000)
			const result = await run(tool, {
				type: 'batch',
				actions: [type, { type: 'wait', ms: 0 }, { type: 'key', keys: 'Left' }, click],
			})
			expect(result.error).toContain('Text input was already sent')
			expect(fixture.sent).toEqual(['type_text', 'key'])
			expect(fixture.events).toEqual(['capture'])
		} finally {
			vi.useRealTimers()
		}
	})

	it('allows editing keys with typing, and a later action on the returned frame', async () => {
		const { host, fixture } = makeHost()
		const tool = createComputerUseTool(host, { requireFocusedWindow: true, settleMs: 0 })
		await run(tool, { type: 'screenshot', window_id: BASE.id })
		const result = await run(tool, {
			type: 'batch',
			screenshot_id: 's1',
			actions: [type, { type: 'key', keys: 'cmd+right' }, { type: 'key', keys: 'Backspace' }],
		})
		expect(result.success).toBe(true)
		expect(result.data).toHaveProperty('screenshot.id', 's2')
		expect((await run(tool, { ...enter, screenshot_id: 's2' })).success).toBe(true)
		expect(fixture.sent).toEqual(['type_text', 'key', 'key', 'key'])
	})

	it('keeps mixed batches available outside foreground-only mode', async () => {
		const { host, fixture } = makeHost()
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'screenshot', window_id: BASE.id })
		const result = await run(tool, { type: 'batch', actions: [type, enter, click] })
		expect(result.success).toBe(true)
		expect(fixture.sent).toEqual(['type_text', 'key', 'mouse_click'])
	})
})

describe('foreground visual input', () => {
	it.each([
		{ keyboard: { type: 'type_text', text: 'hello' }, wait: false },
		{ keyboard: { type: 'type_text', text: 'hello' }, wait: true },
		{ keyboard: { type: 'key', keys: 'Backspace' }, wait: false },
		{ keyboard: { type: 'key', keys: 'Backspace' }, wait: true },
	])(
		'returns the click frame before a keyboard step ($keyboard.type, wait=$wait)',
		async ({ keyboard, wait }) => {
			const { host, fixture } = makeHost()
			const tool = createComputerUseTool(host, { requireFocusedWindow: true, settleMs: 0 })
			expect(tool.description).toContain('End the batch after mouse_click')
			expect(tool.description).not.toContain('click a field, type, press ENTER')
			await run(tool, { type: 'screenshot', window_id: BASE.id })
			fixture.events.length = 0
			host.executeWindow = async (_, action) => {
				fixture.sent.push(action.type)
				fixture.shade = 120
				// The window identity and layout stayed the same. The focused field changed.
				fixture.tree = [
					{ ref: 'secret', role: 'Edit', name: 'Password', states: ['focused', 'secure'] },
				]
				return { delivery: 'delivered_unverified', retrySafety: 'unsafe' }
			}
			const result = await run(tool, {
				type: 'batch',
				actions: [click, ...(wait ? [{ type: 'wait', ms: 0 }] : []), keyboard, click],
			})
			expect(result.success).toBe(false)
			expect(result.error).toContain('The click was already sent')
			expect(result.error).toContain('This keyboard input was not sent')
			expect(text(result)).toContain('Do not repeat completed steps')
			expect(text(result)).toContain('Verify the focused window and field')
			expect(result.data).toMatchObject({
				steps: [
					{ status: 'done', delivery: 'delivered_unverified' },
					...(wait ? [{ status: 'done' }] : []),
					{ status: 'failed' },
					{ status: 'not run' },
				],
				screenshot: { id: 's2', window: { id: BASE.id } },
			})
			expect(hasImage(result)).toBe(true)
			expect(fixture.events).toEqual(['capture'])
			expect(fixture.sent).toEqual(['mouse_click'])
			// A subsequent control check must still prevent typing into the newly focused field.
			await run(tool, { type: 'ui_snapshot', window_id: BASE.id })
			expect((await run(tool, keyboard)).error).toContain('password field')
			expect(fixture.sent).toEqual(['mouse_click'])
		},
	)

	it('reports focus loss after a click without sending the pending keys to the new window', async () => {
		const { host, fixture } = makeHost()
		const tool = createComputerUseTool(host, { requireFocusedWindow: true, settleMs: 0 })
		await run(tool, { type: 'screenshot', window_id: BASE.id })
		host.executeWindow = async (_, action) => {
			fixture.sent.push(action.type)
			fixture.listed = [
				{ ...BASE, focused: false },
				{ ...BASE, id: '0x11', title: 'Dialog' },
			]
			return { delivery: 'delivered_verified', retrySafety: 'unsafe' }
		}
		const result = await run(tool, {
			type: 'batch',
			actions: [click, { type: 'key', keys: 'Enter' }],
		})
		expect(result.success).toBe(false)
		expect(result.error).toContain('unfocused window 0x10')
		expect(result.error).toContain('Do not repeat completed steps')
		expect(result.data).toHaveProperty('screenshot.window.id', BASE.id)
		expect(fixture.sent).toEqual(['mouse_click'])
	})

	it('allows independent controls and keyboard sequences after inspecting the click result', async () => {
		const { host, fixture } = makeHost()
		const tool = createComputerUseTool(host, { requireFocusedWindow: true, settleMs: 0 })
		await run(tool, { type: 'screenshot', window_id: BASE.id })
		const clicked = await run(tool, click)
		expect(hasImage(clicked)).toBe(true)
		const typed = await run(tool, {
			type: 'batch',
			screenshot_id: 's2',
			actions: [
				{ type: 'key', keys: 'Right' },
				{ type: 'type_text', text: 'hello' },
			],
		})
		expect(typed.success).toBe(true)
		const pressed = await run(tool, {
			type: 'batch',
			actions: [
				{ type: 'ui_act', ref: 'e1', action: 'invoke' },
				{ type: 'ui_act', ref: 'e2', action: 'invoke' },
			],
		})
		expect(pressed.success).toBe(true)
		expect(fixture.sent).toEqual(['mouse_click', 'key', 'type_text', 'act:h:Save', 'act:h:Close'])
	})

	it('inspects the same terminal image, clicks once and returns the next window frame', async () => {
		const { host, fixture } = makeHost({ listed: [{ ...BASE, app: 'Terminal' }] })
		const tool = createComputerUseTool(host, { requireFocusedWindow: true, settleMs: 0 })
		const before = await run(tool, { type: 'screenshot', window_id: BASE.id })
		expect(hasImage(before)).toBe(true)
		expect(text(before)).not.toContain('works in the background')
		expect(before.data).toHaveProperty('screenshot.id', 's1')
		const detail = await run(tool, {
			type: 'zoom',
			screenshot_id: 's1',
			region: { x: 1, y: 1, width: 20, height: 20 },
		})
		expect(detail.data).toHaveProperty('zoom.screenshot', 's1')
		expect(fixture.events).toEqual(['capture'])
		const after = await run(tool, { ...click, screenshot_id: 's1' })
		expect(after.success).toBe(true)
		expect(hasImage(after)).toBe(true)
		expect(after.data).toHaveProperty('screenshot.id', 's2')
		expect(after.data).toHaveProperty('screenshot.window.id', BASE.id)
		expect(text(after)).not.toContain('ui_snapshot')
		expect(fixture.events).toEqual(['capture', 'capture'])
		expect(fixture.sent).toEqual(['mouse_click'])
		expect((await run(tool, { ...click, screenshot_id: 's1' })).success).toBe(false)
		for (const input of [
			{ type: 'type_text', text: 'Selam' },
			{ type: 'key', keys: 'Backspace' },
		]) {
			const blocked = await run(tool, input)
			expect(blocked.success).toBe(false)
			expect(blocked.error).toContain('keyboard restriction')
			expect(blocked.error).not.toContain('shell')
		}
		expect(fixture.sent).toEqual(['mouse_click'])
	})

	it('keeps a plain follow-up on the newer window and never widens a failed capture', async () => {
		const terminal = { ...BASE, id: '0x20', app: 'Terminal' }
		const { host, fixture } = makeHost({ listed: [{ ...BASE, focused: false }, terminal] })
		const tool = createComputerUseTool(host, { requireFocusedWindow: true, settleMs: 0 })
		await run(tool, { type: 'ui_snapshot', window_id: BASE.id })
		await run(tool, { type: 'screenshot', window_id: terminal.id })
		const next = await run(tool, { type: 'screenshot' })
		expect(next.data).toHaveProperty('screenshot.window.id', terminal.id)
		fixture.captureFails = true
		const gone = await run(tool, { type: 'screenshot' })
		expect(gone.success).toBe(false)
		expect(gone.error).toContain('No display screenshot')
		expect(fixture.events).toEqual(['tree', 'capture', 'capture', 'capture'])
	})

	it('never moves the pointer using an unscoped display frame in the focused panel', async () => {
		const { host, fixture } = makeHost()
		const tool = createComputerUseTool(host, { requireFocusedWindow: true, settleMs: 0 })
		const view = await run(tool, { type: 'screenshot', display_reason: 'check windows' })
		expect(view.success).toBe(true)
		expect((await run(tool, { type: 'mouse_move', to: { x: 1, y: 1 } })).success).toBe(false)
		expect(fixture.events).not.toContain('display:mouse_move')
	})

	it('keeps protected-field checks in editable windows and never clicks for a move', async () => {
		const { host, fixture } = makeHost({
			tree: [
				{ ref: 'password', role: 'TextField', name: 'Password', states: ['focused', 'secure'] },
			],
		})
		const tool = createComputerUseTool(host, { requireFocusedWindow: true, settleMs: 0 })
		expect(tool.description).toContain('No additional control lookup is required')
		expect(tool.description).not.toContain('Click coordinates only in a window whose tree')
		await run(tool, { type: 'screenshot', window_id: BASE.id })
		expect(fixture.events).toEqual(['capture', 'tree'])
		expect((await run(tool, { type: 'type_text', text: 'draft' })).error).toContain(
			'password field',
		)
		const move = await run(tool, { type: 'mouse_move', to: { x: 1, y: 1 } })
		expect(move.success).toBe(false)
		expect(move.error).not.toContain('display screenshot')
		expect(fixture.sent).toEqual([])
	})
})

describe("a batch ends with the window's controls", () => {
	it.each(['reuse', 'later action', 'expired', 'foreground'] as const)(
		'ends window typing with the correct observation (%s)',
		async (scenario) => {
			const { host, fixture } = makeHost()
			const fresh = host.uiSnapshot
			if (!fresh) throw new Error('Expected a tree host')
			host.settle = async () => {
				fixture.events.push('settle')
				return { waitedMs: 0, changed: true }
			}
			host.uiSnapshot = async (id, options) => {
				if (options?.observedTreeSequence === undefined) return fresh(id, options)
				fixture.events.push(`reuse:${id}:${options.observedTreeSequence}`)
				if (scenario === 'expired') throw new Error('no longer current')
				return { windowId: BASE.id, root: button('Observed after typing') }
			}
			host.executeWindow = async () => {
				fixture.listed = [BASE, { ...BASE, id: '0x11', title: 'Save As', focused: false }]
				return {
					delivery: 'delivered_verified',
					retrySafety: 'unsafe',
					observedTree: { windowId: BASE.id, sequence: 17 },
				}
			}
			const tool = createComputerUseTool(host)
			await run(tool, { type: 'screenshot', window_id: BASE.id })
			await run(tool, { type: 'ui_snapshot', window_id: BASE.id })
			fixture.events.length = 0
			const result = await run(tool, {
				type: 'batch',
				actions: [
					{
						type: 'type_text',
						text: 'hello',
						...(scenario === 'foreground' ? { delivery_mode: 'foreground' } : {}),
					},
					...(scenario === 'later action' ? [{ type: 'ui_act', ref: 'e1', action: 'invoke' }] : []),
				],
			})
			expect(result.success).toBe(true)
			expect(text(result)).toContain('A new window opened during the batch')
			expect(text(result)).toContain('Save As')
			const reuse = 'reuse:0x10:17'
			expect(fixture.events).toEqual(
				scenario === 'reuse'
					? [reuse]
					: scenario === 'expired'
						? [reuse, 'settle', 'tree']
						: ['settle', 'tree'],
			)
			if (scenario === 'reuse') expect(text(result)).toContain('Observed after typing')
		},
	)

	it('shows what changed in the window instead of a picture, once the window was read', async () => {
		const { host, fixture } = makeHost()
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'ui_snapshot', window_id: '0x10' })
		fixture.tree = [button('Save'), button('Close'), button('Undo')]
		fixture.events.length = 0
		const result = await run(tool, {
			type: 'batch',
			actions: [
				{ type: 'ui_act', ref: 'e1', action: 'invoke' },
				{ type: 'ui_act', ref: 'e2', action: 'invoke' },
			],
		})
		expect(result.success).toBe(true)
		expect(text(result)).toContain('Batch: all 2 actions done.')
		expect(text(result)).toContain('+ [e3] Button "Undo"')
		expect(text(result)).toContain('Undo')
		expect(hasImage(result)).toBe(false)
		expect(fixture.events).not.toContain('capture')
		expect(result.data).toHaveProperty('uiSnapshot.diff', 'changes')
	})

	it('says nothing changed when the window did not', async () => {
		const { host } = makeHost()
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'ui_snapshot', window_id: '0x10' })
		const result = await run(tool, {
			type: 'batch',
			actions: [{ type: 'ui_act', ref: 'e1', action: 'invoke' }],
		})
		expect(text(result)).toContain('no change since')
		expect(hasImage(result)).toBe(false)
	})

	it("ends with a picture when the window's controls were never read", async () => {
		const { host } = makeHost({ tree: [] })
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'screenshot', window_id: '0x10' })
		const result = await run(tool, {
			type: 'batch',
			actions: [{ type: 'key', keys: 'ENTER' }],
		})
		expect(hasImage(result)).toBe(true)
	})

	it('keeps the picture after a pixel step, which needs coordinates for the next one', async () => {
		const { host } = makeHost()
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'ui_snapshot', window_id: '0x10' })
		await run(tool, { type: 'screenshot', window_id: '0x10' })
		const result = await run(tool, { type: 'batch', actions: [click] })
		expect(hasImage(result)).toBe(true)
	})

	it('stops at the first element check that fails and runs nothing after it', async () => {
		const { host, fixture } = makeHost({
			actResult: (ref) =>
				ref === 'h:Close'
					? { ok: false, code: 'STALE_REF', detail: 'the control is gone' }
					: { ok: true },
		})
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'ui_snapshot', window_id: '0x10' })
		fixture.sent.length = 0
		const result = await run(tool, {
			type: 'batch',
			actions: [
				{ type: 'ui_act', ref: 'e1', action: 'invoke' },
				{ type: 'ui_act', ref: 'e2', action: 'invoke' },
				{ type: 'key', keys: 'ENTER' },
			],
		})
		expect(result.success).toBe(false)
		expect(text(result)).toContain('Batch stopped at action 2 of 3')
		expect(text(result)).toContain('3. ')
		expect(text(result)).toContain('not run')
		expect(fixture.sent).toEqual(['act:h:Save', 'act:h:Close'])
	})

	it('tells the model the host settles, so it adds no waits', () => {
		const { host } = makeHost()
		const tool = createComputerUseTool(host, { settleMs: 400 })
		expect(tool.description).toContain('waits for the window to stop changing')
		expect(tool.description).toContain('do not add a wait')
		expect(tool.description).toContain('needs no wait between steps')
	})
})

describe('a click on a window that moved', () => {
	it.each([{ pid: 19 }, { title: 'Another document' }, { app: 'Another application' }])(
		'stops when the same focused ID and bounds now refer to %j',
		async (change) => {
			const { host, fixture } = makeHost()
			const tool = createComputerUseTool(host, { settleMs: 0, requireFocusedWindow: true })
			await run(tool, { type: 'screenshot', window_id: BASE.id })
			fixture.listed = [{ ...BASE, ...change }]
			for (const action of [
				click,
				{ type: 'key', keys: 'Tab' },
				{ type: 'type_text', text: 'hello' },
			]) {
				const result = await run(tool, action)
				expect(result.success).toBe(false)
				expect(result.error).toContain('target window changed')
			}
			expect(fixture.sent).toEqual([])
		},
	)

	it.each([true, false])(
		'is refused with requireFocusedWindow=%s',
		async (requireFocusedWindow) => {
			const { host, fixture } = makeHost()
			const tool = createComputerUseTool(host, { settleMs: 0, requireFocusedWindow })
			await run(tool, { type: 'screenshot', window_id: '0x10' })
			fixture.listed = [{ ...BASE, bounds: { x: 300, y: 20, width: 64, height: 64 } }]
			const result = await run(tool, click)
			expect(result.success).toBe(false)
			expect(result.error).toContain('moved or was resized since s1 was taken')
			expect(result.error).toContain('Take a new window screenshot')
			expect(fixture.sent).toEqual([])
		},
	)

	it('is refused when the window was resized', async () => {
		const { host, fixture } = makeHost()
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'screenshot', window_id: '0x10' })
		fixture.listed = [{ ...BASE, bounds: { x: 10, y: 20, width: 80, height: 64 } }]
		const result = await run(tool, {
			type: 'scroll',
			at: { x: 5, y: 5 },
			direction: 'down',
			amount: 2,
		})
		expect(result.success).toBe(false)
		expect(result.error).toContain('resized')
		expect(fixture.sent).toEqual([])
	})

	it('is refused when the window is gone, and goes ahead when it did not move', async () => {
		const { host, fixture } = makeHost()
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'screenshot', window_id: '0x10' })
		const fine = await run(tool, click)
		expect(fine.success).toBe(true)
		expect(fixture.sent).toEqual(['mouse_click'])
		fixture.listed = []
		const gone = await run(tool, click)
		expect(gone.success).toBe(false)
		expect(gone.error).toContain('no longer open')
		expect(fixture.sent).toEqual(['mouse_click'])
	})
})

describe('a pixel click that shows nothing', () => {
	it('says there was no visible change when the picture is the same', async () => {
		const { host } = makeHost()
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'screenshot', window_id: '0x10' })
		const result = await run(tool, click)
		expect(result.success).toBe(true)
		expect(text(result)).toContain('The screen did not change after this click.')
		expect(result.data).toHaveProperty('noVisibleChange', true)
	})

	it('stays quiet when the picture changed', async () => {
		const { host, fixture } = makeHost()
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'screenshot', window_id: '0x10' })
		fixture.shade = 120
		const result = await run(tool, click)
		expect(text(result)).not.toContain('The screen did not change after this click.')
		expect(result.data).not.toHaveProperty('noVisibleChange')
	})
})

describe('an action that closed its window', () => {
	it('says so, and takes no picture of the display instead', async () => {
		const { host, fixture } = makeHost()
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'ui_snapshot', window_id: '0x10' })
		const real = host.uiSnapshot as NonNullable<ComputerUseHost['uiSnapshot']>
		host.uiAct = async (ref) => {
			fixture.sent.push(`act:${ref}`)
			// The window goes away with the press.
			fixture.listed = []
			fixture.captureFails = true
			return { ok: true }
		}
		host.uiSnapshot = async (...args) => {
			if (fixture.captureFails) throw new Error('window not found')
			return real.apply(host, args)
		}
		const result = await run(tool, {
			type: 'batch',
			actions: [{ type: 'ui_act', ref: 'e2', action: 'invoke' }],
		})
		expect(result.success).toBe(true)
		expect(text(result)).toContain('is no longer open: the action closed it')
		expect(result.data).toHaveProperty('windowClosed', '0x10')
		expect(text(result)).toContain('No display screenshot was taken')
		expect(result.data).not.toHaveProperty('screenshot')
		expect(fixture.events).not.toContain('display:screenshot')
		expect(hasImage(result)).toBe(false)
	})
})

describe('a window that opened during a batch', () => {
	it('omits the discovery baseline when post-reads are off and still checks focus at each action', async () => {
		const { host, fixture } = makeHost()
		let lists = 0
		host.listWindows = async () => {
			lists++
			return fixture.listed
		}
		host.uiAct = async (ref) => {
			fixture.sent.push(ref)
			fixture.listed = [{ ...BASE, focused: false }]
			return { ok: true }
		}
		const tool = createComputerUseTool(host, {
			requireFocusedWindow: true,
			screenshotAfterActions: () => false,
		})
		await run(tool, { type: 'ui_snapshot', window_id: BASE.id })
		const result = await run(tool, {
			type: 'batch',
			actions: [
				{ type: 'ui_act', ref: 'e1', action: 'invoke' },
				{ type: 'ui_act', ref: 'e2', action: 'invoke' },
			],
		})
		expect(result.success).toBe(false)
		expect(result.error).toContain('unfocused')
		// One read to tell which application takes the controls, then one focus check a step.
		expect(lists).toBe(3)
		expect(fixture.sent).toEqual(['h:Save'])
		expect(fixture.events).toEqual(['tree'])
	})

	it('is named after the controls of the window that was acted on', async () => {
		const { host, fixture } = makeHost()
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'ui_snapshot', window_id: '0x10' })
		await run(tool, { type: 'screenshot', window_id: '0x10' })
		await run(tool, { type: 'ui_snapshot', window_id: '0x10' })
		await tool.execute(tool.inputSchema.parse({ type: 'list_windows' }), context())
		host.uiAct = async () => {
			fixture.listed = [{ ...BASE, id: '0x99', title: 'Really delete?', app: 'Forms' }, BASE]
			return { ok: true }
		}
		const result = await run(tool, {
			type: 'batch',
			actions: [{ type: 'ui_act', ref: 'e2', action: 'invoke' }],
		})
		expect(text(result)).toContain('A new window opened during the batch')
		expect(text(result)).toContain('0x99')
		expect(text(result)).toContain('Really delete?')
	})

	it('does not name a window that was open before the batch, even when the last list is old', async () => {
		const { host, fixture } = makeHost()
		const tool = createComputerUseTool(host, { settleMs: 0 })
		await run(tool, { type: 'ui_snapshot', window_id: '0x10' })
		await run(tool, { type: 'screenshot', window_id: '0x10' })
		await run(tool, { type: 'ui_snapshot', window_id: '0x10' })
		await tool.execute(tool.inputSchema.parse({ type: 'list_windows' }), context())
		// Opened after the model's last list, before the batch.
		fixture.listed = [{ ...BASE, id: '0x77', title: 'Opened earlier', app: 'Forms' }, BASE]
		const result = await run(tool, {
			type: 'batch',
			actions: [{ type: 'ui_act', ref: 'e2', action: 'invoke' }],
		})
		expect(text(result)).not.toContain('A new window opened during the batch')
		expect(text(result)).not.toContain('Opened earlier')
	})

	it('leaves out a window of an application that is off limits', async () => {
		const { host, fixture } = makeHost()
		const tool = createComputerUseTool(host, { settleMs: 0, deniedApps: ['Vault'] })
		await run(tool, { type: 'ui_snapshot', window_id: '0x10' })
		await run(tool, { type: 'screenshot', window_id: '0x10' })
		await run(tool, { type: 'ui_snapshot', window_id: '0x10' })
		host.uiAct = async () => {
			fixture.listed = [
				{ ...BASE, id: '0x98', title: 'Secret', app: 'Vault' },
				{ ...BASE, id: '0x99', title: 'Really delete?', app: 'Forms' },
				BASE,
			]
			return { ok: true }
		}
		const result = await run(tool, {
			type: 'batch',
			actions: [{ type: 'ui_act', ref: 'e2', action: 'invoke' }],
		})
		expect(text(result)).toContain('Really delete?')
		expect(text(result)).not.toContain('Secret')
	})
})

describe('focused window frames', () => {
	it('uses a frame started after dispatch and preserves the floor on a later explicit look', async () => {
		vi.useFakeTimers({ toFake: ['Date'] })
		try {
			const { host, fixture } = makeHost()
			const raw = host.captureWindow as NonNullable<ComputerUseHost['captureWindow']>
			const floors: number[] = []
			vi.setSystemTime(10_000)
			host.freshWindowFrame = async (id, after, signal) => {
				floors.push(after)
				return raw(id, signal)
			}
			host.executeWindow = async (_id, action) => {
				fixture.sent.push(action.type)
				vi.setSystemTime(10_100)
			}
			host.settle = async () => {
				vi.setSystemTime(10_150)
				return { waitedMs: 50, changed: true }
			}
			const tool = createComputerUseTool(host, { requireFocusedWindow: true, settleMs: 100 })
			await run(tool, { type: 'screenshot', window_id: BASE.id })
			expect(floors).toEqual([])
			expect((await run(tool, { ...click, screenshot_id: 's1' })).success).toBe(true)
			expect(floors).toEqual([10_100])
			await run(tool, { type: 'screenshot', window_id: BASE.id })
			expect(floors).toEqual([10_100, 10_100])
		} finally {
			vi.useRealTimers()
		}
	})

	it('starts sampling with the authorized post-focus image before using the latest frame', async () => {
		const { host } = makeHost()
		const raw = vi.fn(host.captureWindow as NonNullable<ComputerUseHost['captureWindow']>)
		const fresh = vi.fn(async (id: string) => raw(id))
		const tool = createComputerUseTool(
			{ ...host, captureWindow: raw, freshWindowFrame: fresh },
			{ requireFocusedWindow: true, settleMs: 0 },
		)
		expect((await run(tool, { type: 'focus_window', window_id: BASE.id })).success).toBe(true)
		expect(raw).toHaveBeenCalledOnce()
		expect(fresh).not.toHaveBeenCalled()
		await run(tool, { type: 'screenshot', window_id: BASE.id })
		expect(fresh).toHaveBeenCalledOnce()
	})

	it('keeps marked screenshots on the original capture path', async () => {
		const { host } = makeHost()
		const raw = vi.fn(host.captureWindow as NonNullable<ComputerUseHost['captureWindow']>)
		const fresh = vi.fn<NonNullable<ComputerUseHost['freshWindowFrame']>>()
		const tool = createComputerUseTool(
			{
				...host,
				capabilities: { ...host.capabilities, ocrMarks: true },
				captureWindow: raw,
				freshWindowFrame: fresh,
			},
			{ requireFocusedWindow: true, settleMs: 0 },
		)
		await run(tool, { type: 'screenshot', window_id: BASE.id, marks: true })
		await run(tool, { ...click, screenshot_id: 's1' })
		expect(fresh).not.toHaveBeenCalled()
		expect(raw).toHaveBeenCalledWith(BASE.id, expect.any(AbortSignal), { marks: true })
		expect(raw.mock.calls.filter((call) => call[2]?.marks)).toHaveLength(2)
	})

	it('returns to explicit capture after a failed sampled observation', async () => {
		const { host } = makeHost()
		const fresh = vi
			.fn<NonNullable<ComputerUseHost['freshWindowFrame']>>()
			.mockRejectedValue(new Error('Target changed'))
		const tool = createComputerUseTool(
			{ ...host, freshWindowFrame: fresh },
			{ requireFocusedWindow: true, settleMs: 0 },
		)
		const take = () => run(tool, { type: 'screenshot', window_id: BASE.id })
		expect((await take()).success).toBe(true)
		expect((await take()).success).toBe(false)
		expect((await take()).success).toBe(true)
		expect(fresh).toHaveBeenCalledOnce()
	})

	it.each([123, 122])(
		'never authorizes continuation on a repeated or older sample at %i',
		async (time) => {
			const { host } = makeHost()
			let sample = 123
			const tool = createComputerUseTool(
				{
					...host,
					interventionRevision: 0,
					checkIntervention: async () => {},
					captureWindow: async (id, signal) => ({
						...(await host.captureWindow!(id, signal)),
						capturedAtMs: sample,
					}),
				},
				{ requireFocusedWindow: true, visualWindowObservations: true, settleMs: 0 },
			)
			await run(tool, { type: 'screenshot', window_id: BASE.id })
			sample = time
			const clicked = await run(tool, { ...click, screenshot_id: 's1' })
			expect(clicked.success).toBe(true)
			expect(text(clicked)).toMatch(/mouse_click@\d+ \((returned|delivered_unverified)\)/u)
			expect(tool.continuationFrame?.('s1')).toBeUndefined()
		},
	)

	it.each(['lost clock', 'held modifier', 'fresh'] as const)(
		'checks keyboard continuation with %s',
		async (state) => {
			const { host, fixture } = makeHost()
			const watched: ComputerUseHost = {
				...host,
				interventionRevision: 0,
				captureWindow: async (id, signal) => ({
					...(await host.captureWindow!(id, signal)),
					capturedAtMs: fixture.sent.length ? (state === 'lost clock' ? undefined : 101) : 100,
					modifiers: fixture.sent.length && state === 'held modifier' ? ['control'] : [],
				}),
			}
			const tool = createComputerUseTool(watched, {
				requireFocusedWindow: true,
				visualWindowObservations: true,
				settleMs: 0,
			})
			await run(tool, { type: 'screenshot', window_id: BASE.id })
			const sent = await run(tool, {
				type: 'key',
				keys: 'cmd+right',
				screenshot_id: 's1',
				delivery_mode: 'foreground',
			})
			expect(sent.success, sent.error).toBe(true)
			expect(fixture.sent).toEqual(['key'])
			expect(tool.continuationFrame?.('s1')).toBe(state === 'fresh' ? 's2' : undefined)
		},
	)

	it('requires a new explicit frame after user intervention, including during capture', async () => {
		const { host, fixture } = makeHost()
		let revision = 0
		let interrupt = false
		const tool = createComputerUseTool(
			{
				...host,
				get interventionRevision() {
					return revision
				},
				captureWindow: async (id, signal) => {
					const image = await host.captureWindow!(id, signal)
					if (interrupt) revision++
					return image
				},
			},
			{
				requireFocusedWindow: true,
				visualWindowObservations: true,
				settleMs: 0,
				screenshotAfterActions: false,
			},
		)
		const shot = { type: 'screenshot', window_id: BASE.id }
		await run(tool, shot)
		revision++
		const old = await run(tool, { ...click, screenshot_id: 's1' })
		expect(old.success).toBe(false)
		expect(old.error).toContain('intervened')
		interrupt = true
		expect((await run(tool, shot)).success).toBe(false)
		expect((await run(tool, { ...click, screenshot_id: 's1' })).success).toBe(false)
		expect(fixture.sent).toEqual([])
		interrupt = false
		expect((await run(tool, shot)).success).toBe(true)
		expect((await run(tool, { ...click, screenshot_id: 's2' })).success).toBe(true)
		expect(fixture.sent).toEqual(['mouse_click'])
	})

	it('never broadens a visual wait to a display screenshot when focus changes', async () => {
		const { host, fixture } = makeHost()
		const tool = createComputerUseTool(host, {
			requireFocusedWindow: true,
			visualWindowObservations: true,
			settleMs: 0,
		})
		await run(tool, { type: 'screenshot', window_id: BASE.id })
		fixture.listed = [{ ...BASE, focused: false }]
		fixture.events.length = 0
		expect((await run(tool, { type: 'wait', ms: 0 })).success).toBe(false)
		expect(fixture.events).toEqual([])
	})

	it('provides a continuation only for a verified new frame and invalidates it on intervention', async () => {
		const { host } = makeHost()
		let revision = 0
		const watched = Object.assign(Object.create(host) as ComputerUseHost, {
			checkIntervention: async () => {},
		})
		Object.defineProperty(watched, 'interventionRevision', { get: () => revision })
		const tool = createComputerUseTool(watched, { requireFocusedWindow: true, settleMs: 0 })
		expect((await run(tool, { type: 'screenshot', window_id: BASE.id })).success).toBe(true)
		expect(tool.continuationFrame?.('s1')).toBeUndefined()
		expect((await run(tool, { ...click, screenshot_id: 's1' })).success).toBe(true)
		expect(tool.continuationFrame?.('s1')).toBe('s2')
		expect(tool.continuationFrame?.('s2')).toBeUndefined()
		revision += 1
		expect(tool.continuationFrame?.('s1')).toBeUndefined()
	})

	it('converts signed axes from desktop points only on a bound gesture or verified pointer', async () => {
		const { host } = makeHost()
		let revision = 0
		const watched: ComputerUseHost = {
			...host,
			get interventionRevision() {
				return revision
			},
			checkIntervention: async () => {},
			captureWindow: async (id, signal) => ({
				...(await host.captureWindow!(id, signal)),
				desktopScale: 2,
			}),
		}
		const tool = createComputerUseTool(watched, {
			requireFocusedWindow: true,
			visualWindowObservations: true,
			settleMs: 0,
		})
		await run(tool, { type: 'screenshot', window_id: BASE.id })
		const move = tool.resolveGesturePoint
		expect(move?.('s1', undefined, '+1', '2')).toBeUndefined()
		expect(move?.('s1', { x: 15, y: 5 }, '-3', '25')).toEqual({ x: 9, y: 25 })
		expect(move?.('s1', { x: 15, y: 5 }, '-8', '25')).toBeUndefined()
		expect((await run(tool, { ...click, screenshot_id: 's1' })).success).toBe(true)
		expect(move?.('s2', undefined, '+3', '-2')).toEqual({ x: 11, y: 1 })
		expect(move?.('s1', undefined, '+3', '-2')).toBeUndefined()
		revision++
		expect(move?.('s2', undefined, '+3', '-2')).toBeUndefined()
	})

	it('does not continue when an action changes the target document', async () => {
		const { host, fixture } = makeHost()
		const watched = { ...host, interventionRevision: 0 }
		watched.executeWindow = async () => {
			fixture.listed = [{ ...BASE, title: 'Another document' }]
		}
		const tool = createComputerUseTool(watched, { requireFocusedWindow: true, settleMs: 0 })
		await run(tool, { type: 'screenshot', window_id: BASE.id })
		expect((await run(tool, { ...click, screenshot_id: 's1' })).success).toBe(true)
		expect(tool.continuationFrame?.('s1')).toBeUndefined()
	})
})
