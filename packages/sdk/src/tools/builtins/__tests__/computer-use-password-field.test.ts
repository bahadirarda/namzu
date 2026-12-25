import { encode } from 'fast-png'
import { describe, expect, it } from 'vitest'
import type { ComputerUseHost, UiElement, WindowInfo } from '../../../types/computer-use/index.js'
import type { ToolContext, ToolResult } from '../../../types/tool/index.js'
import {
	type ComputerUseAdvisor,
	type ComputerUseToolOptions,
	createComputerUseTool,
} from '../computer-use.js'

const png = Buffer.from(
	encode({
		width: 640,
		height: 400,
		data: new Uint8Array(640 * 400 * 3).fill(90),
		channels: 3,
		depth: 8,
	}),
)

const USER: UiElement = {
	ref: 'h:user',
	role: 'Edit',
	name: 'User',
	actions: ['set_value'],
}
const SECRET: UiElement = {
	ref: 'h:secret',
	role: 'Edit',
	name: 'Password',
	states: ['password'],
	actions: ['set_value'],
}
const focused = (element: UiElement): UiElement => ({
	...element,
	states: [...(element.states ?? []), 'focused'],
})

/** A window whose controls the test changes under the tool, as a person or the program would. */
function makeHost(app: string, options: { windows?: boolean } = {}) {
	const win: WindowInfo = {
		id: '0x1',
		title: 'Sign in',
		app,
		pid: 5,
		bounds: { x: 0, y: 0, width: 640, height: 400 },
		focused: true,
		minimized: false,
	}
	const listed = options.windows !== false
	/** Everything that would have put words or keys into the window. */
	const sent: string[] = []
	const screen: { controls: UiElement[]; onClick?: () => void } = {
		controls: [USER, SECRET],
	}
	const clicked = (type: string) => {
		if (type === 'mouse_click') screen.onClick?.()
		else sent.push(type)
	}
	const host: ComputerUseHost = {
		id: 'password-host',
		capabilities: {
			displayServer: 'win32',
			screenshot: true,
			mouse: true,
			keyboard: true,
			cursorPosition: true,
			clipboard: false,
			windows: listed,
			windowCapture: listed,
			windowScroll: true,
			uiTree: true,
		},
		getDisplayGeometry: async () => ({ width: 640, height: 400, scaleFactor: 1 }),
		execute: async (action) => {
			if (action.type === 'screenshot')
				return {
					type: 'screenshot',
					result: {
						data: png,
						mimeType: 'image/png',
						width: 640,
						height: 400,
						display: { id: 'd', x: 0, y: 0, width: 640, height: 400, scaleFactor: 1 },
					},
				}
			clicked(action.type)
			return { type: 'ok' }
		},
		...(listed
			? {
					listWindows: async () => [win],
					captureWindow: async () => ({
						data: png,
						mimeType: 'image/png' as const,
						width: 640,
						height: 400,
						window: win,
						captureId: 'w1',
					}),
					executeWindow: async (_: string, action: { type: string }) => {
						clicked(action.type)
						return { delivery: 'delivered_unverified' as const, retrySafety: 'unsafe' as const }
					},
				}
			: {}),
		uiSnapshot: async (_windowId, read) => ({
			...(listed ? { windowId: '0x1' } : {}),
			app,
			title: 'Sign in',
			root: {
				ref: '',
				role: 'Window',
				name: 'Sign in',
				children: screen.controls.filter(
					(control) => !read?.query || control.name.includes(read.query),
				),
			},
		}),
		uiAct: async (ref, action, value) => {
			sent.push(`${action} ${ref} ${value ?? ''}`.trim())
			return { ok: true }
		},
	} as ComputerUseHost
	return { host, sent, screen }
}

const CONTEXT: ToolContext = {
	sessionId: '0190a5b2-7c3d-7e4f-8a9b-0c1d2e3f4a5b' as never,
	turnId: '4adf3fdd-2823-4640-be0a-5d21fe28b6d2' as never,
	workingDirectory: '/tmp',
	abortSignal: new AbortController().signal,
	env: {},
	log: () => {},
}

/** An advisor that is sure of the control whose description holds `name`. */
const picks = (name: string): ComputerUseAdvisor => ({
	acts: true,
	pick: async ({ candidates }) => {
		const chosen = candidates.find((candidate) => candidate.description.includes(name))
		return chosen ? { ranked: [{ ref: chosen.ref, confidence: 0.99 }] } : undefined
	},
})

function build(app: string, options: ComputerUseToolOptions = {}, listed = true) {
	const made = makeHost(app, { windows: listed })
	const tool = createComputerUseTool(made.host, {
		settleMs: 0,
		browserWindows: 'act',
		...options,
	})
	const run = async (input: unknown, context: ToolContext = CONTEXT): Promise<ToolResult> =>
		tool.execute(tool.inputSchema.parse(input), context)
	return { ...made, tool, run }
}

const SNAPSHOT = { type: 'ui_snapshot', window_id: '0x1' }
const APPS = ['brave-browser', 'notepad']

/** One field only its state marks, one only its name gives away: each sign is enough alone. */
const MARKED: UiElement = { ...SECRET, name: 'Account' }
const NAMED: UiElement = { ...SECRET, states: [] }

describe.each([
	{ sign: 'its state', field: MARKED },
	{ sign: 'its name', field: NAMED },
])('a value is not set into a password field known by $sign', ({ field }) => {
	const made = (app: string, options: ComputerUseToolOptions = {}, listed = true) => {
		const built = build(app, options, listed)
		built.screen.controls = [USER, field]
		return built
	}

	it.each(APPS)('refuses ui_act set_value in %s', async (app) => {
		const { run, sent } = made(app)
		await run(SNAPSHOT)
		const result = await run({ type: 'ui_act', ref: 'e2', action: 'set_value', value: 'hunter2' })
		expect(result.success).toBe(false)
		expect(result.error).toContain('does not type into a password field')
		expect(sent).toEqual([])
	})

	it.each(APPS)('refuses ui_do set_value on the field named exactly, in %s', async (app) => {
		const { run, sent } = made(app, { advisor: picks('nothing') })
		await run(SNAPSHOT)
		const result = await run({
			type: 'ui_do',
			target: field.name,
			action: 'set_value',
			value: 'hunter2',
		})
		expect(result.success).toBe(false)
		expect(result.error).toContain('does not type into a password field')
		expect(sent).toEqual([])
	})

	it.each(APPS)('refuses ui_do set_value when the advisor picks it, in %s', async (app) => {
		const { run, sent } = made(app, { advisor: picks(field.name) })
		await run(SNAPSHOT)
		const result = await run({
			type: 'batch',
			actions: [{ type: 'ui_do', target: 'the second box', action: 'set_value', value: 'hunter2' }],
		})
		expect(result.success).toBe(false)
		expect(result.error).toContain('does not type into a password field')
		expect(sent).toEqual([])
	})

	it.each(APPS)('refuses both on a control with no window behind it, in %s', async (app) => {
		const { run, sent } = made(app, { advisor: picks(field.name) }, false)
		await run({ type: 'ui_snapshot' })
		for (const input of [
			{ type: 'ui_act', ref: 'e2', action: 'set_value', value: 'hunter2' },
			{ type: 'ui_do', target: 'the second box', action: 'set_value', value: 'hunter2' },
		]) {
			const result = await run(input)
			expect(result.success).toBe(false)
			expect(result.error).toContain('does not type into a password field')
		}
		expect(sent).toEqual([])
	})

	it('refuses text while the field has the focus', async () => {
		const { run, sent, screen } = made('notepad')
		screen.controls = [USER, focused(field)]
		await run({ type: 'screenshot', window_id: '0x1' })
		const result = await run({ type: 'type_text', text: 'hunter2' })
		expect(result.success).toBe(false)
		expect(sent).toEqual([])
	})
})

describe('what else makes a control a password field', () => {
	const setValue = { type: 'ui_act', ref: 'e2', action: 'set_value', value: 'hunter2' }

	it.each([
		{ spelled: 'an accelerator mark', name: 'Pass&word' },
		{ spelled: 'a dotted capital I', name: 'ŞİFRE' },
		{ spelled: 'a decomposed letter', name: 'S\u0327ifre' },
	])('reads a name written with $spelled', async ({ name }) => {
		const { run, sent, screen } = build('notepad')
		screen.controls = [USER, { ...NAMED, name }]
		await run(SNAPSHOT)
		expect((await run(setValue)).success).toBe(false)
		expect(sent).toEqual([])
	})

	it("reads a field's automation id", async () => {
		const { run, sent, screen } = build('notepad')
		screen.controls = [USER, { ...NAMED, name: 'Account', automationId: 'passwordBox' }]
		await run(SNAPSHOT)
		expect((await run(setValue)).success).toBe(false)
		expect(sent).toEqual([])
	})

	const inner: UiElement = { ref: 'h:inner', role: 'Edit', name: '', actions: ['set_value'] }

	it.each([
		{ by: 'its state', holder: { ref: 'h:box', role: 'Group', name: '', states: ['secure'] } },
		{ by: 'its role', holder: { ref: 'h:box', role: 'PasswordText', name: '' } },
	])(
		'holds for a field inside a parent marked by $by, opened by itself too',
		async ({ holder }) => {
			const { run, sent, screen, host } = build('notepad', { advisor: picks('nothing') })
			screen.controls = [{ ...holder, children: [focused(inner)] }]
			await run({ type: 'screenshot', window_id: '0x1' })
			await run(SNAPSHOT)
			expect((await run(setValue)).success).toBe(false)
			host.uiSnapshot = async () => ({ windowId: '0x1', region: true, root: focused(inner) })
			await run({ type: 'ui_snapshot', root: 'e2' })
			expect((await run(setValue)).success).toBe(false)
			expect((await run({ type: 'type_text', text: 'hunter2' })).success).toBe(false)
			expect(sent).toEqual([])
		},
	)

	it('is not passed on by the words of a window title', async () => {
		const { run, sent, screen } = build('notepad')
		screen.controls = [{ ref: '', role: 'Group', name: 'Password manager', children: [USER] }]
		await run(SNAPSHOT)
		const result = await run({ type: 'ui_act', ref: 'e1', action: 'set_value', value: 'ada' })
		expect(result.success).toBe(true)
		expect(sent).toEqual(['set_value h:user ada'])
	})

	it('is learned from the read before typing, for a ref already held', async () => {
		const { run, sent, screen } = build('notepad', { advisor: picks('nothing') })
		screen.controls = [focused(USER)]
		screen.onClick = () => {
			screen.controls = [focused({ ...USER, states: ['password'] })]
		}
		await run({ type: 'screenshot', window_id: '0x1' })
		await run(SNAPSHOT)
		await run({ type: 'mouse_click', at: { x: 5, y: 5 }, button: 'left' })
		expect((await run({ type: 'type_text', text: 'hunter2' })).success).toBe(false)
		const result = await run({
			type: 'ui_do',
			target: 'User',
			action: 'set_value',
			value: 'hunter2',
		})
		expect(result.success).toBe(false)
		expect(sent).toEqual([])
	})
})

describe('the control ui_do takes', () => {
	const first = { type: 'ui_act', ref: 'e1', action: 'set_value', value: 'ada' }
	const second = (target: string) => ({
		type: 'ui_do',
		target,
		action: 'set_value',
		value: 'hunter2',
	})

	it('is judged before a batch runs when its name is exact', async () => {
		const { run, sent } = build('notepad', { advisor: picks('nothing') })
		await run(SNAPSHOT)
		const result = await run({ type: 'batch', actions: [first, second('Password')] })
		expect(result.success).toBe(false)
		expect(sent).toEqual([])
	})

	it('says only its own step was withheld when the advisor chooses it in a batch', async () => {
		const { run, sent } = build('notepad', { advisor: picks('Password') })
		await run(SNAPSHOT)
		const result = await run({ type: 'batch', actions: [first, second('the second box')] })
		expect(result.success).toBe(false)
		expect(result.error).toContain('This action was not sent.')
		expect(result.error).not.toContain('Nothing was done.')
		expect(sent).toEqual(['set_value h:user ada'])
	})

	it('is one of the controls it was offered', async () => {
		const { run, sent } = build('notepad', {
			advisor: { acts: true, pick: async () => ({ ranked: [{ ref: 'e1', confidence: 0.99 }] }) },
		})
		await run(SNAPSHOT)
		await run({ ...SNAPSHOT, query: 'Password' })
		const result = await run(second('the box'))
		expect(result.success).toBe(false)
		expect(sent).toEqual([])
	})
})

describe('keys and text are not sent while the focus is in a password field', () => {
	it.each(['h', 'ctrl+v', 'space'])('sends no %s in an allowed browser', async (keys) => {
		const { run, sent, screen } = build('brave-browser')
		screen.controls = [USER, focused(SECRET)]
		await run(SNAPSHOT)
		await run({ type: 'screenshot', window_id: '0x1' })
		const result = await run({ type: 'key', keys })
		expect(result.success).toBe(false)
		expect(result.error).toContain('password field')
		expect(sent).toEqual([])
	})

	it.each([
		{ type: 'type_text', text: 'hunter2' },
		{ type: 'key', keys: 'h' },
	])('sends no $type after a click in the same batch moved the focus there', async (keyboard) => {
		const { run, sent, screen } = build('notepad')
		screen.controls = [focused(USER), SECRET]
		screen.onClick = () => {
			screen.controls = [USER, focused(SECRET)]
		}
		await run({ type: 'screenshot', window_id: '0x1' })
		const result = await run({
			type: 'batch',
			actions: [{ type: 'mouse_click', at: { x: 5, y: 5 }, button: 'left' }, keyboard],
		})
		expect(result.success).toBe(false)
		expect(result.error).toContain('field is protected')
		expect(sent).toEqual([])
	})

	it('sends no text after a click in an earlier call moved the focus there', async () => {
		const { run, sent, screen } = build('notepad')
		screen.controls = [focused(USER), SECRET]
		screen.onClick = () => {
			screen.controls = [USER, focused(SECRET)]
		}
		await run({ type: 'screenshot', window_id: '0x1' })
		await run({ type: 'mouse_click', at: { x: 5, y: 5 }, button: 'left' })
		const result = await run({ type: 'type_text', text: 'hunter2' })
		expect(result.success).toBe(false)
		expect(sent).toEqual([])
	})

	it('sends no text after a filtered read that does not show the field', async () => {
		const { run, sent, screen } = build('notepad')
		screen.controls = [USER, focused(SECRET)]
		await run({ type: 'screenshot', window_id: '0x1' })
		await run({ ...SNAPSHOT, query: 'User' })
		const result = await run({ type: 'type_text', text: 'hunter2' })
		expect(result.success).toBe(false)
		expect(sent).toEqual([])
	})

	it('sends no text on a host that lists no windows', async () => {
		const { run, sent, screen } = build('notepad', {}, false)
		screen.controls = [USER, focused(SECRET)]
		await run({ type: 'ui_snapshot' })
		expect((await run({ type: 'screenshot' })).success).toBe(true)
		const result = await run({ type: 'type_text', text: 'hunter2' })
		expect(result.success).toBe(false)
		expect(result.error).toMatch(/password field|field is protected/)
		expect(sent).toEqual([])
	})

	it('sends no text after a control action in the same batch gave the field the focus', async () => {
		const { run, sent, screen, host } = build('notepad')
		const field = { ...SECRET, actions: ['focus' as const] }
		screen.controls = [focused(USER), field]
		host.uiAct = async () => {
			screen.controls = [USER, focused(field)]
			return { ok: true }
		}
		await run({ type: 'screenshot', window_id: '0x1' })
		const result = await run({
			type: 'batch',
			actions: [
				{ type: 'ui_act', ref: 'e2', action: 'focus' },
				{ type: 'type_text', text: 'hunter2' },
			],
		})
		expect(result.success).toBe(false)
		expect(result.error).toContain('field is protected')
		expect(sent).toEqual([])
	})

	it('sends nothing more after a tab in the text moved the focus there', async () => {
		const { run, sent, screen, host } = build('notepad')
		screen.controls = [focused(USER), SECRET]
		host.executeWindow = async (_, action) => {
			sent.push(action.type)
			screen.controls = [USER, focused(SECRET)]
			return { delivery: 'delivered_unverified', retrySafety: 'unsafe' }
		}
		await run({ type: 'screenshot', window_id: '0x1' })
		const result = await run({
			type: 'batch',
			actions: [
				{ type: 'type_text', text: 'ada\t' },
				{ type: 'type_text', text: 'hunter2' },
			],
		})
		expect(result.success).toBe(false)
		expect(sent).toEqual(['type_text'])
	})

	it('looks again in a new turn, where the person may have moved the focus', async () => {
		const { run, sent, screen } = build('notepad')
		screen.controls = [focused(USER), SECRET]
		await run({ type: 'screenshot', window_id: '0x1' })
		screen.controls = [USER, focused(SECRET)]
		const result = await run(
			{ type: 'type_text', text: 'hunter2' },
			{ ...CONTEXT, turnId: '7b0c1f7e-2b1a-4c55-9d0e-3f6a2b9c4d11' as never },
		)
		expect(result.success).toBe(false)
		expect(sent).toEqual([])
	})

	it('knows a password field by its role alone', async () => {
		const { run, sent, screen } = build('notepad')
		screen.controls = [{ ref: 'h:0', role: 'PasswordText', name: '', states: ['focused'] }]
		await run({ type: 'screenshot', window_id: '0x1' })
		const result = await run({ type: 'type_text', text: 'hunter2' })
		expect(result.success).toBe(false)
		expect(sent).toEqual([])
	})

	it('still types into another field after a click', async () => {
		const { run, sent, screen } = build('notepad')
		let clicks = 0
		screen.controls = [USER, focused(SECRET)]
		screen.onClick = () => {
			clicks++
			screen.controls = [focused(USER), SECRET]
		}
		await run({ type: 'screenshot', window_id: '0x1' })
		await run(SNAPSHOT)
		const result = await run({
			type: 'batch',
			actions: [
				{ type: 'mouse_click', at: { x: 5, y: 5 }, button: 'left' },
				{ type: 'type_text', text: 'ada' },
			],
		})
		expect(result.success).toBe(true)
		expect(clicks).toBe(1)
		expect(sent).toEqual(['type_text'])
	})

	it.each([
		{ after: 'a click in an earlier call', turn: CONTEXT.turnId },
		{ after: 'the turn ended', turn: '7b0c1f7e-2b1a-4c55-9d0e-3f6a2b9c4d11' as never },
	])('does not hold what it read against another field after $after', async ({ turn }) => {
		const { run, sent, screen } = build('notepad')
		screen.controls = [USER, focused(SECRET)]
		await run({ type: 'screenshot', window_id: '0x1' })
		await run(SNAPSHOT)
		screen.controls = [focused(USER), SECRET]
		if (turn === CONTEXT.turnId)
			await run({ type: 'mouse_click', at: { x: 5, y: 5 }, button: 'left' })
		const result = await run({ type: 'type_text', text: 'ada' }, { ...CONTEXT, turnId: turn })
		expect(result.success).toBe(true)
		expect(sent).toEqual(['type_text'])
	})

	it('leaves the field by Tab and types in the next one, in one batch', async () => {
		const { run, sent, screen, host } = build('notepad')
		screen.controls = [USER, focused(SECRET)]
		host.executeWindow = async (_, action) => {
			sent.push(action.type)
			screen.controls = [focused(USER), SECRET]
			return { delivery: 'delivered_unverified', retrySafety: 'unsafe' }
		}
		await run({ type: 'screenshot', window_id: '0x1' })
		await run(SNAPSHOT)
		const result = await run({
			type: 'batch',
			actions: [
				{ type: 'key', keys: 'tab' },
				{ type: 'type_text', text: 'ada' },
			],
		})
		expect(result.success).toBe(true)
		expect(sent).toEqual(['key', 'type_text'])
	})

	it('looks again after plain text, which a field can pass the focus on for', async () => {
		const { run, sent, screen, host } = build('notepad')
		screen.controls = [focused(USER), SECRET]
		host.executeWindow = async (_, action) => {
			sent.push(action.type)
			screen.controls = [USER, focused(SECRET)]
			return { delivery: 'delivered_unverified', retrySafety: 'unsafe' }
		}
		await run({ type: 'screenshot', window_id: '0x1' })
		await run(SNAPSHOT)
		const result = await run({
			type: 'batch',
			actions: [
				{ type: 'type_text', text: '123456' },
				{ type: 'type_text', text: 'hunter2' },
			],
		})
		expect(result.success).toBe(false)
		expect(sent).toEqual(['type_text'])
	})

	it('looks again after a newer picture of the window', async () => {
		const { run, sent, screen } = build('notepad')
		screen.controls = [focused(USER), SECRET]
		await run(SNAPSHOT)
		screen.controls = [USER, focused(SECRET)]
		await run({ type: 'screenshot', window_id: '0x1' })
		expect((await run({ type: 'type_text', text: 'hunter2' })).success).toBe(false)
		expect(sent).toEqual([])
	})

	it.each([
		{
			read: 'fails',
			snapshot: async () => {
				throw new Error('busy')
			},
		},
		{
			read: 'shows no focus',
			snapshot: async () => ({
				windowId: '0x1',
				outline: true,
				root: { ref: '', role: 'Window', name: 'Sign in', hiddenChildren: 4 },
			}),
		},
		{
			read: 'is of another window',
			snapshot: async () => ({ windowId: '0x2', root: focused(USER) }),
		},
	])('keeps a protected field it saw when the next read $read', async ({ snapshot }) => {
		const { run, sent, screen, host } = build('notepad')
		screen.controls = [USER, focused(SECRET)]
		await run({ type: 'screenshot', window_id: '0x1' })
		await run(SNAPSHOT)
		await run({ type: 'mouse_click', at: { x: 5, y: 5 }, button: 'left' })
		host.uiSnapshot = snapshot
		const result = await run({ type: 'type_text', text: 'hunter2' })
		expect(result.success).toBe(false)
		expect(result.error).toContain('field is protected')
		expect(sent).toEqual([])
	})
})
