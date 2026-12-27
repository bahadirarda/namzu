import { encode } from 'fast-png'
import { describe, expect, it } from 'vitest'
import type { ComputerUseHost, UiElement, WindowInfo } from '../../../types/computer-use/index.js'
import type { ToolContext, ToolResult } from '../../../types/tool/index.js'
import { createComputerUseTool } from '../computer-use.js'

const png = Buffer.from(
	encode({
		width: 640,
		height: 400,
		data: new Uint8Array(640 * 400 * 3).fill(90),
		channels: 3,
		depth: 8,
	}),
)

const win: WindowInfo = {
	id: '0x1',
	title: 'Message',
	app: 'mail',
	pid: 5,
	bounds: { x: 0, y: 0, width: 640, height: 400 },
	focused: true,
	minimized: false,
}

const button = (ref: string, name: string, focused = false): UiElement => ({
	ref,
	role: 'Button',
	name,
	actions: ['invoke'],
	...(focused ? { states: ['focused'] } : {}),
})

const field = (focused = false): UiElement => ({
	ref: 'h:body',
	role: 'Edit',
	name: 'Send a message',
	actions: ['set_value'],
	...(focused ? { states: ['focused'] } : {}),
})

/** A host in memory: what was sent is recorded, and `focus` says which control has the keyboard. */
function mail(focus: 'send' | 'body' | 'ok' = 'body') {
	const sent: string[] = []
	const state = { focus, clickMoves: undefined as 'send' | undefined }
	const host: ComputerUseHost = {
		id: 'mail-host',
		capabilities: {
			displayServer: 'win32',
			screenshot: true,
			mouse: true,
			keyboard: true,
			cursorPosition: true,
			clipboard: false,
			windows: true,
			windowCapture: true,
			windowScroll: true,
			uiTree: true,
		},
		getDisplayGeometry: async () => ({ width: 640, height: 400, scaleFactor: 1 }),
		execute: async () => {
			sent.push('display')
			return { type: 'ok' }
		},
		listWindows: async () => [win],
		captureWindow: async () => ({
			data: png,
			mimeType: 'image/png',
			width: 640,
			height: 400,
			window: win,
			captureId: 'w1',
		}),
		executeWindow: async (_capture, action) => {
			sent.push(action.type)
			if (action.type === 'mouse_click' && state.clickMoves) state.focus = state.clickMoves
			return { delivery: 'delivered_unverified', retrySafety: 'unsafe' }
		},
		uiSnapshot: async () => ({
			title: 'Message',
			root: {
				ref: '',
				role: 'Window',
				name: 'Message',
				children: [
					field(state.focus === 'body'),
					button('h:send', 'Send', state.focus === 'send'),
					button('h:ok', 'OK', state.focus === 'ok'),
					button('h:del', 'Delete'),
					button('h:pay', 'Pay now'),
					button('h:loeschen', 'Löschen'),
					button('h:close', 'Close'),
					button('h:next', 'Next'),
					{ ref: 'h:pick', role: 'ComboBox', name: 'Action', actions: ['set_value'] },
				],
			},
		}),
		uiAct: async () => {
			sent.push('uiAct')
			return { ok: true }
		},
	}
	return { host, sent, state }
}

/** The mode in which only a send, a deletion or a payment is asked about. */
function fullAccess(focus?: 'send' | 'body' | 'ok') {
	const desk = mail(focus)
	const tool = createComputerUseTool(desk.host, {
		settleMs: 0,
		confirmCommits: true,
		askOnlyCommits: () => true,
	})
	return { ...desk, tool }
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

async function looked(focus?: 'send' | 'body' | 'ok') {
	const desk = fullAccess(focus)
	await run(desk.tool, { type: 'screenshot', window_id: '0x1' })
	await run(desk.tool, { type: 'ui_snapshot', window_id: '0x1' })
	const ref = (name: string) => {
		const found = Array.from({ length: 16 }, (_, n) => `e${n + 1}`).find((each) =>
			desk.tool.describeUiRef(each)?.includes(`"${name}"`),
		)
		if (!found) throw new Error(`no control named ${name}`)
		return found
	}
	return { ...desk, ref }
}

describe('where only sending, deleting and paying are asked about', () => {
	it.each(['Send', 'Delete', 'Pay now'])('asks about a press on %s', async (name) => {
		const { tool, ref } = await looked()
		expect(tool.consequence({ type: 'ui_act', ref: ref(name), action: 'invoke' })).toContain(name)
	})

	it.each(['OK', 'Close', 'Next'])('asks nothing about a press on %s', async (name) => {
		const { tool, ref } = await looked()
		expect(tool.consequence({ type: 'ui_act', ref: ref(name), action: 'invoke' })).toBeUndefined()
	})

	it.each([
		{ type: 'key', keys: 'CTRL+ENTER' },
		{ type: 'key', keys: 'CMD+ENTER' },
		{ type: 'key', keys: 'CTRL+SHIFT+DELETE' },
		{ type: 'key', keys: 'ENTER', commits: true },
		{ type: 'mouse_click', at: { x: 5, y: 5 }, commits: true },
		{ type: 'type_text', text: 'Hello\n', commits: true },
	])('asks about %j', (input) => {
		expect(fullAccess().tool.consequence(input)).toBeDefined()
	})

	it.each([
		{ type: 'key', keys: 'ALT+F4' },
		{ type: 'key', keys: 'CTRL+W' },
		{ type: 'key', keys: 'CTRL+L' },
		{ type: 'key', keys: 'ENTER' },
		{ type: 'key', keys: 'CTRL+ENTER', commits: false },
		{ type: 'mouse_click', at: { x: 5, y: 5 } },
		{ type: 'type_text', text: 'send, delete and pay' },
	])('asks nothing about %j', (input) => {
		expect(fullAccess().tool.consequence(input)).toBeUndefined()
	})

	const presses = [
		[{ type: 'key', keys: 'SPACE' }, 'presses SPACE'],
		[{ type: 'key', keys: 'ENTER' }, 'presses ENTER'],
		[{ type: 'type_text', text: ' ' }, 'presses Space'],
		[{ type: 'type_text', text: '\n' }, 'presses Enter'],
		[{ type: 'type_text', text: 'thanks\n' }, 'presses Enter'],
	] as const

	it.each(presses)('asks about %j while Send has the keyboard', async (input, asked) => {
		const { tool } = await looked('send')
		expect(tool.consequence(input)).toBe(asked)
		expect(tool.consequence({ ...input, commits: false })).toBeUndefined()
	})

	it.each(presses)('asks nothing about %j while a text field has the keyboard', async (input) => {
		const { tool, sent } = await looked('body')
		expect(tool.consequence(input)).toBeUndefined()
		expect((await run(tool, input)).success).toBe(true)
		expect(sent).toHaveLength(1)
	})

	it('asks nothing about typed words that press nothing while Send has the keyboard', async () => {
		const { tool } = await looked('send')
		expect(tool.consequence({ type: 'type_text', text: 'two words' })).toBeUndefined()
	})

	it('holds back Space when a click put the keyboard on Send inside the same call', async () => {
		const { tool, sent, state } = await looked('body')
		state.clickMoves = 'send'
		const batch = {
			type: 'batch',
			actions: [
				{ type: 'mouse_click', at: { x: 5, y: 5 } },
				{ type: 'key', keys: 'SPACE' },
			],
		}
		expect(tool.consequence(batch)).toBeUndefined()
		const result = await run(tool, batch)
		expect(result.success).toBe(false)
		expect(`${result.error}${result.output}`).toContain('the person is asked first')
		expect(sent).toEqual(['mouse_click'])
		// Run by itself, it is the step the person is asked about.
		expect(tool.consequence({ type: 'key', keys: 'SPACE' })).toBe('presses SPACE')
	})

	it('removes text with Delete in a text field without asking', async () => {
		const { tool, sent } = await looked('body')
		const key = { type: 'key', keys: 'DELETE' }
		expect(tool.consequence(key)).toBeUndefined()
		expect((await run(tool, key)).success).toBe(true)
		expect(sent).toEqual(['key'])
	})

	it.each(['DELETE', 'SHIFT+DELETE'])('sends no %s outside a text field unasked', async (keys) => {
		const { tool, sent } = await looked('ok')
		const key = { type: 'key', keys }
		const result = await run(tool, key)
		expect(result.success).toBe(false)
		expect(result.error).toContain('the person is asked first')
		expect(sent).toEqual([])
		expect(tool.consequence(key)).toBe(`presses ${keys}`)
	})

	it('asks about a combo box by the one word chosen in it, not by what is said of the step', async () => {
		const { tool, ref } = await looked()
		const set = (value: string) => ({
			type: 'ui_act',
			ref: ref('Action'),
			action: 'set_value',
			value,
		})
		expect(tool.consequence(set('Delete'))).toBeDefined()
		expect(tool.consequence({ ...set('Archive'), intent: 'so it can be sent' })).toBeUndefined()
		expect(tool.consequence(set('Delete old drafts after a week'))).toBeUndefined()
	})

	// A spoken task marked to be asked about keeps its own card before it for this reason: each of
	// these can send or delete, and the step raises a question only when it says so itself.
	it('asks about a press by place or name, Return and a typed break only when the step says it sends', async () => {
		const { tool, ref } = await looked('body')
		const click = { type: 'mouse_click', at: { x: 5, y: 5 } }
		const byName = { type: 'ui_act', ref: ref('Löschen'), action: 'invoke' }
		const enter = { type: 'key', keys: 'ENTER' }
		const lineBreak = { type: 'type_text', text: 'bis morgen\n' }
		const asks = (input: object) => tool.requiresApproval?.(tool.inputSchema.parse(input))
		const batched = (last: object) => ({ type: 'batch', actions: [click, last] })
		for (const step of [click, byName, enter, lineBreak]) {
			expect(asks(step), step.type).toBe(false)
			expect(asks(batched(step)), step.type).toBe(false)
			expect(asks({ ...step, commits: true }), step.type).toBe(true)
			expect(asks(batched({ ...step, commits: true })), step.type).toBe(true)
		}
	})

	it('says nothing of a focus, which the other modes are told of', async () => {
		const { tool, ref } = await looked()
		const focus = { type: 'ui_act', ref: ref('Delete'), action: 'focus' }
		expect(tool.consequence(focus)).toBeUndefined()

		const desk = mail()
		const other = createComputerUseTool(desk.host, { settleMs: 0, confirmCommits: true })
		await run(other, { type: 'ui_snapshot', window_id: '0x1' })
		const at = Array.from({ length: 12 }, (_, n) => `e${n + 1}`).find((each) =>
			other.describeUiRef(each)?.includes('"Delete"'),
		)
		expect(other.consequence({ type: 'ui_act', ref: at, action: 'focus' })).toContain('Delete')
	})

	it('tells the model that only those three are asked about', () => {
		const { tool } = fullAccess()
		expect(tool.description).toContain('sends, deletes or pays')
		expect(tool.description).not.toMatch(/sign-in|accepting terms|install/i)
	})
})
