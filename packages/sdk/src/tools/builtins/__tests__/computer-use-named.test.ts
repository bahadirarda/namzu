import { encode } from 'fast-png'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
	ComputerUseHost,
	ComputerUseResult,
	UiElement,
	UiElementAction,
	UiSnapshot,
} from '../../../types/computer-use/index.js'
import type { ToolContext, ToolResult } from '../../../types/tool/index.js'
import { type ComputerUseToolOptions, createComputerUseTool } from '../computer-use.js'

/**
 * `ui_named` finds a control by its role and name when the step runs, so it can
 * act on something the model has not seen. What it may not do unseen: type into
 * a secret, answer a question, or press what sends, deletes or pays.
 */

afterEach(() => {
	vi.useRealTimers()
})

const png = Buffer.from(
	encode({
		width: 64,
		height: 40,
		data: new Uint8Array(64 * 40 * 3).fill(90),
		channels: 3,
		depth: 8,
	}),
)

const button = (name: string, extra: Partial<UiElement> = {}): UiElement => ({
	ref: `h:${name}`,
	role: 'Button',
	name,
	bounds: { x: 1, y: 1, width: 10, height: 10 },
	actions: ['invoke'],
	...extra,
})

const windowOf = (...children: UiElement[]): UiSnapshot => ({
	windowId: '7',
	title: 'Editor',
	app: 'Editor',
	root: { ref: '', role: 'Window', name: 'Editor', children },
})

function fixture(read: (reads: number) => UiSnapshot, options: ComputerUseToolOptions = {}) {
	const acts: { ref: string; action: UiElementAction; value?: string }[] = []
	let reads = 0
	const host: ComputerUseHost = {
		id: 'named-host',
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
		getDisplayGeometry: async () => ({ width: 64, height: 40, scaleFactor: 1 }),
		execute: async (action): Promise<ComputerUseResult> =>
			action.type === 'screenshot'
				? {
						type: 'screenshot',
						result: { data: png, mimeType: 'image/png', width: 64, height: 40 },
					}
				: { type: 'ok' },
		listWindows: async () => [{ id: '7', title: 'Editor', app: 'Editor', focused: true } as never],
		focusWindow: async (id) => ({ ok: true, focusedId: id }),
		uiSnapshot: async () => read(++reads),
		uiAct: async (ref, action, value) => {
			acts.push({ ref, action, ...(value !== undefined ? { value } : {}) })
			return { ok: true }
		},
	}
	const tool = createComputerUseTool(host, { settleMs: 0, maxWaitMs: 0, ...options })
	return { tool, acts }
}

function run(tool: ReturnType<typeof createComputerUseTool>, input: unknown): Promise<ToolResult> {
	const context: ToolContext = {
		sessionId: '0190a5b2-7c3d-7e4f-8a9b-0c1d2e3f4a5b' as never,
		turnId: '4adf3fdd-2823-4640-be0a-5d21fe28b6d2' as never,
		workingDirectory: '/tmp',
		abortSignal: new AbortController().signal,
		env: {},
		log: () => {},
	}
	return tool.execute(tool.inputSchema.parse(input), context)
}

const named = (name: string, extra: Record<string, unknown> = {}) => ({
	type: 'batch',
	actions: [{ type: 'ui_named', role: 'Button', name, action: 'invoke', commits: false, ...extra }],
})

const said = (result: ToolResult) => `${result.output ?? ''}${result.error ?? ''}`

describe('acting on a control named without a ref', () => {
	it('presses the one control of that role and name', async () => {
		const { tool, acts } = fixture(() => windowOf(button('Bold'), button('Italic')))

		const result = await run(tool, named('Italic'))

		expect(result.success).toBe(true)
		expect(acts).toEqual([{ ref: 'h:Italic', action: 'invoke' }])
	})

	it('presses nothing when two controls fit, and names both', async () => {
		const { tool, acts } = fixture(() =>
			windowOf(button('Remove'), button('Remove', { ref: 'h:second' })),
		)

		const result = await run(tool, named('Remove'))

		expect(result.success).toBe(false)
		expect(acts).toEqual([])
		expect(said(result)).toContain('2 controls fit')
	})

	it.each([
		['its state', { role: 'Edit', states: ['password'] }],
		['its name', { role: 'Edit', name: 'Password' }],
	])('never types into a field that is a password by %s', async (_how, extra) => {
		const field = button('Sign-in', {
			actions: ['set_value'],
			...(extra as Partial<UiElement>),
		})
		const { tool, acts } = fixture(() => windowOf(field))

		const result = await run(
			tool,
			named(field.name, { role: 'Edit', action: 'set_value', value: 'x', commits: undefined }),
		)

		expect(result.success).toBe(false)
		expect(acts).toEqual([])
		expect(said(result)).toContain('password field')
	})

	it('does not answer a dialog of words and buttons the model has not seen', async () => {
		const dialog: UiElement = {
			ref: 'h:dialog',
			role: 'Dialog',
			name: 'Replace?',
			children: [
				{ ref: '', role: 'Text', name: 'Replace the file that is there?' },
				button('Replace'),
				button('Cancel'),
			],
		}
		const { tool, acts } = fixture(() => windowOf(dialog))

		const result = await run(tool, named('Replace'))

		expect(result.success).toBe(false)
		expect(acts).toEqual([])
		expect(said(result)).toContain('Replace the file that is there?')
	})

	it('does not run a step that sends, deletes or pays on a control the model has not seen', async () => {
		const { tool, acts } = fixture(() => windowOf(button('Send')))

		const unseen = await run(tool, named('Send', { commits: true }))
		expect(unseen.success).toBe(false)
		expect(acts).toEqual([])

		// The same step after the screen was read.
		await run(tool, { type: 'ui_snapshot', window_id: '7' })
		const seen = await run(tool, named('Send', { commits: true }))
		expect(seen.success).toBe(true)
		expect(acts).toHaveLength(1)
	})

	it('waits for a control that is not there yet', async () => {
		vi.useFakeTimers()
		const { tool, acts } = fixture(
			(reads) => (reads < 3 ? windowOf(button('Open')) : windowOf(button('Save'))),
			{ maxWaitMs: 10_000 },
		)

		const running = run(tool, named('Save'))
		await vi.advanceTimersByTimeAsync(1_000)

		expect((await running).success).toBe(true)
		expect(acts).toEqual([{ ref: 'h:Save', action: 'invoke' }])
	})

	it('says so when the control never appears, having pressed nothing', async () => {
		const { tool, acts } = fixture(() => windowOf(button('Open')))

		const result = await run(tool, named('Save'))

		expect(result.success).toBe(false)
		expect(acts).toEqual([])
		expect(said(result)).toContain('there is no Button')
	})
})
