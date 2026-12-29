/**
 * No key and no press into a password field on Windows, from the mark the accessibility host
 * reports, on recorded trees: a sign-in form whose password field says nothing of it in its name.
 */
import type {
	ComputerUseAction,
	ComputerUseResult,
	DisplayInfo,
	UiElement,
	WindowInputAction,
	WindowInputResult,
	WindowScreenshotResult,
} from '@namzu/sdk'
import { describe, expect, it } from 'vitest'
import { toNode } from '../a11y/a11y.js'
import {
	A11yError,
	type A11yNode,
	type A11ySnapshot,
	type A11ySnapshotRequest,
	type A11yWindow,
	type AccessibilityBackend,
} from '../a11y/index.js'
import { CuaDriverAdapter } from '../adapters/cua-driver/adapter.js'
import type { Adapter } from '../adapters/types.js'
import { guardSecureFields, markSecureElements } from '../adapters/win32-secure.js'
import { Win32Adapter } from '../adapters/win32.js'
import {
	PASSWORD_CUT_SHORT,
	PASSWORD_NOT_PRESSED,
	PASSWORD_NOT_TYPED,
	writesNothing,
} from '../secure-fields.js'
import { type FakeServerScript, fakeSpawner, toolResult } from './fake-mcp-process.js'

const node = (over: Partial<A11yNode> & { index: number; role: string }): A11yNode => ({
	parent: over.index === 0 ? -1 : 0,
	depth: over.index === 0 ? 0 : 1,
	bounds: { x: 0, y: 0, width: 800, height: 600 },
	enabled: true,
	offscreen: false,
	focused: false,
	actions: [],
	...over,
})

const ACCOUNT = { x: 200, y: 100, width: 200, height: 24 }
const CODE = { x: 200, y: 140, width: 200, height: 24 }
const CONTINUE = { x: 200, y: 190, width: 100, height: 30 }

/** The form; `focused` is the index of the control that has the keyboard, none for a window behind. */
const form = (focused?: number): A11yNode[] =>
	[
		node({ index: 0, role: 'Window', name: 'Sign in' }),
		node({ index: 1, role: 'Edit', name: 'Account', bounds: ACCOUNT, actions: ['value'] }),
		node({ index: 2, role: 'Edit', name: 'Code', bounds: CODE, actions: ['value'], secure: true }),
		node({ index: 3, role: 'Button', name: 'Continue', bounds: CONTINUE, actions: ['invoke'] }),
	].map((n) => (n.index === focused ? { ...n, focused: true } : n))

const win = (over: Partial<A11yWindow> = {}): A11yWindow => ({
	windowId: '0x111',
	processId: 42,
	processName: 'signin.exe',
	title: 'Sign in',
	bounds: { x: 0, y: 0, width: 800, height: 600 },
	minimized: false,
	focused: true,
	z: 0,
	...over,
})

class Host {
	nodes: A11yNode[] = form(1)
	windows: A11yWindow[] = [win()]
	/** The code the host fails to list with; none where it lists. */
	listFails: string | undefined
	readFails = false
	truncated = false
	/** A browser that has not built its page: the first read shows the window frame alone. */
	unbuilt = false
	readonly reads: A11ySnapshotRequest[] = []

	backend(): AccessibilityBackend {
		return {
			id: 'fake',
			isReady: true,
			warm: () => undefined,
			ready: async () => true,
			listWindows: async () => {
				if (this.listFails) throw new A11yError(this.listFails, 'no list')
				return this.windows
			},
			listDisplays: async () => [],
			snapshot: async (request: A11ySnapshotRequest): Promise<A11ySnapshot> => {
				this.reads.push(request)
				if (this.readFails) throw new Error('the window did not answer')
				const all = this.unbuilt && this.reads.length === 1 ? this.nodes.slice(0, 1) : this.nodes
				// As the hosts do: past the limit, only what has the keyboard or is a password field.
				const max = request.maxNodes ?? 400
				return {
					windowId: request.windowId,
					revision: this.reads.length,
					nodes: all.filter((n, i) => i < max || n.focused || n.secure),
					total: all.length,
					truncated: this.truncated || all.length > max,
					skeleton: false,
					readMs: 1,
				}
			},
			seq: async () => 1,
			waitForChange: async () => ({ changed: false, timedOut: true, settledMs: 0 }),
			identity: async () => {
				throw new Error('not used')
			},
			resolve: async () => {
				throw new Error('not used')
			},
			close: async () => undefined,
		} as AccessibilityBackend
	}
}

const DISPLAYS: DisplayInfo[] = [
	{ id: 'one', x: 0, y: 0, width: 800, height: 600, scaleFactor: 1, primary: true },
	{ id: 'two', x: -800, y: 0, width: 800, height: 600, scaleFactor: 1, primary: false },
]

/** A backend that records what reaches it. `onSend` changes the form as the input would. */
function fakeAdapter(onSend: (action: ComputerUseAction | WindowInputAction) => void = () => {}) {
	const sent: (ComputerUseAction | WindowInputAction)[] = []
	const adapter: Adapter = {
		capabilities: {} as Adapter['capabilities'],
		getDisplayGeometry: async () => ({ width: 800, height: 600, scaleFactor: 1 }),
		listDisplays: async () => DISPLAYS,
		execute: async (action): Promise<ComputerUseResult> => {
			sent.push(action)
			onSend(action)
			if (action.type === 'screenshot')
				return {
					type: 'screenshot',
					result: {
						data: Buffer.alloc(0),
						mimeType: 'image/png',
						width: 800,
						height: 600,
						display: DISPLAYS[1] as DisplayInfo,
					},
				}
			return { type: 'ok' }
		},
		captureWindow: async () =>
			({
				data: Buffer.alloc(0),
				mimeType: 'image/png',
				// Half the window's size, as a scaled picture is.
				width: 400,
				height: 300,
				window: {
					id: '0x111',
					title: 'Sign in',
					app: 'signin',
					pid: 42,
					bounds: { x: 0, y: 0, width: 800, height: 600 },
					minimized: false,
					focused: false,
				},
				captureId: 'shot-1',
			}) as WindowScreenshotResult,
		executeWindow: async (_captureId, action): Promise<WindowInputResult> => {
			sent.push(action)
			onSend(action)
			return { delivery: 'delivered_verified', retrySafety: 'unsafe' }
		},
	}
	return { adapter, sent }
}

const type = (text: string) => ({ type: 'type_text' as const, text })
const key = (keys: string) => ({ type: 'key' as const, keys })
const click = (x: number, y: number) => ({
	type: 'mouse_click' as const,
	at: { x, y },
	button: 'left' as const,
})
const refused = (detail: string) => ({
	type: 'ok',
	delivery: 'not_delivered',
	retrySafety: 'safe',
	detail,
})

function guarded(host: Host, onSend?: Parameters<typeof fakeAdapter>[0]) {
	const fake = fakeAdapter(onSend)
	return { ...fake, secured: guardSecureFields(fake.adapter, host.backend()) }
}

describe('keys on Windows', () => {
	it('does not type or press a key into the field the system marks, whatever its name', async () => {
		const host = new Host()
		host.nodes = form(2)
		const { secured, sent } = guarded(host)
		expect(await secured.execute(type('4951'))).toEqual(refused(PASSWORD_NOT_TYPED))
		expect(await secured.execute(key('Return'))).toEqual(refused(PASSWORD_NOT_TYPED))
		expect(await secured.execute(key('ctrl+v'))).toEqual(refused(PASSWORD_NOT_TYPED))
		expect(sent).toEqual([])
		// What writes nothing still moves about, so the field can be left.
		await secured.execute(key('shift+Tab'))
		await secured.execute(key('Escape'))
		expect(sent).toEqual([key('shift+Tab'), key('Escape')])
		// Only what has a mark is asked for, of a browser engine's window too.
		expect(host.reads[0]).toEqual({ windowId: '0x111', maxNodes: 1, allowChromium: true })
	})

	it('types into an ordinary field as before, though a password field is beside it', async () => {
		const host = new Host()
		const { secured, sent } = guarded(host)
		expect(await secured.execute(type('ada'))).toEqual({ type: 'ok' })
		expect(await secured.execute(key('Return'))).toEqual({ type: 'ok' })
		expect(sent).toEqual([type('ada'), key('Return')])
	})

	it('reads the keyboard again after a Tab, and stops where it reaches the password field', async () => {
		const host = new Host()
		const { secured, sent } = guarded(host, (action) => {
			if (action.type === 'type_text' && action.text.endsWith('\t')) host.nodes = form(2)
		})
		expect(await secured.execute(type('ada\t4951'))).toEqual({
			type: 'ok',
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
			detail: PASSWORD_CUT_SHORT,
			interrupted: true,
		})
		expect(sent).toEqual([type('ada\t')])
	})

	it('sends nothing where it cannot be read which field has the keyboard', async () => {
		const host = new Host()
		const { secured, sent } = guarded(host)
		host.readFails = true
		expect(await secured.execute(type('ada'))).toMatchObject({ delivery: 'not_delivered' })
		host.readFails = false
		// Nothing shows as having it, and a password field is on show.
		host.nodes = form()
		expect(await secured.execute(type('ada'))).toMatchObject({ delivery: 'not_delivered' })
		expect(sent).toEqual([])
		// A window with no such field and no focus of its own takes text as before.
		host.nodes = form().filter((n) => !n.secure)
		await secured.execute(type('ada'))
		expect(sent).toEqual([type('ada')])
	})

	it('takes text in a window too long to list, which still lists what has a mark', async () => {
		const host = new Host()
		host.truncated = true
		const { secured, sent } = guarded(host)
		// Nothing listed has the keyboard or is a password field, so nothing in the window is either.
		host.nodes = form().filter((n) => !n.secure)
		expect(await secured.execute(type('ada'))).toEqual({ type: 'ok' })
		host.nodes = form(2)
		expect(await secured.execute(type('4951'))).toEqual(refused(PASSWORD_NOT_TYPED))
		expect(sent).toEqual([type('ada')])
	})

	it('looks a second time where a window shows too little to hold its page yet', async () => {
		const host = new Host()
		host.unbuilt = true
		host.nodes = form(2)
		const { secured, sent } = guarded(host)
		expect(await secured.execute(type('4951'))).toEqual(refused(PASSWORD_NOT_TYPED))
		expect(sent).toEqual([])
	})

	it('leaves input as it was on a machine where the host cannot list windows', async () => {
		const host = new Host()
		host.nodes = form(2)
		host.listFails = 'unavailable'
		const { secured, sent } = guarded(host)
		await secured.execute(type('ada'))
		await secured.execute(click(210, 150))
		expect(sent).toHaveLength(2)
	})

	it('sends nothing where a host that is there did not list the windows', async () => {
		const host = new Host()
		host.nodes = form(2)
		const { secured, sent } = guarded(host)
		for (const code of ['timeout', 'helper_exited']) {
			host.listFails = code
			expect(await secured.execute(type('4951'))).toMatchObject({ delivery: 'not_delivered' })
			expect(await secured.execute(click(210, 150))).toMatchObject({ delivery: 'not_delivered' })
		}
		expect(sent).toEqual([])
	})

	it('leaves the adapter alone where there is no host at all', () => {
		const { adapter } = fakeAdapter()
		expect(guardSecureFields(adapter, undefined)).toBe(adapter)
	})

	it('counts as writing every key but those that only move about', () => {
		for (const keys of [
			'Tab',
			'shift+Tab',
			'esc',
			'Page_Down',
			'ArrowLeft',
			'home',
			'shift',
			'ctrl+alt',
		])
			expect(writesNothing(keys), keys).toBe(true)
		for (const keys of [
			'Return',
			'space',
			'a',
			'shift+a',
			'ctrl+v',
			'ctrl+Tab',
			'shift+End',
			'Delete',
		])
			expect(writesNothing(keys), keys).toBe(false)
	})
})

describe('presses on Windows', () => {
	it('does not press the password field, and presses what is beside it', async () => {
		const host = new Host()
		const { secured, sent } = guarded(host)
		expect(await secured.execute(click(210, 150))).toEqual(refused(PASSWORD_NOT_PRESSED))
		expect(
			await secured.execute({
				type: 'mouse_drag',
				from: { x: 210, y: 110 },
				to: { x: 260, y: 150 },
				button: 'left',
			}),
		).toEqual(refused(PASSWORD_NOT_PRESSED))
		await secured.execute(click(210, 200))
		await secured.execute(click(210, 110))
		expect(sent).toEqual([click(210, 200), click(210, 110)])
	})

	it('reads a point on the display it names, or that of the last picture', async () => {
		const host = new Host()
		const { secured } = guarded(host)
		// Display two starts 800 to the left, so its (1010, 150) is the desktop's (210, 150).
		expect(await secured.execute({ ...click(1010, 150), display: 'two' })).toEqual(
			refused(PASSWORD_NOT_PRESSED),
		)
		await secured.execute({ type: 'screenshot', display: 'two' })
		expect(await secured.execute(click(1010, 150))).toEqual(refused(PASSWORD_NOT_PRESSED))
	})

	it('presses a window that covers a password field of another', async () => {
		const host = new Host()
		host.windows = [win({ windowId: '0x222', z: 0 }), win({ focused: false, z: 1 })]
		const backend = host.backend()
		const read = backend.snapshot.bind(backend)
		const { adapter, sent } = fakeAdapter()
		const secured = guardSecureFields(adapter, {
			...backend,
			// The window in front has no password field; the one it covers has one at the point.
			snapshot: async (request) => {
				host.nodes = request.windowId === '0x222' ? form().filter((n) => !n.secure) : form()
				return read(request)
			},
		})
		await secured.execute(click(210, 150))
		expect(sent).toEqual([click(210, 150)])
	})

	it('takes the point of a window picture for a point of the window', async () => {
		const host = new Host()
		host.nodes = form()
		host.windows = [win({ focused: false })]
		const { secured, sent } = guarded(host)
		await secured.captureWindow?.('0x111')
		expect(await secured.executeWindow?.('shot-1', click(105, 75))).toEqual({
			delivery: 'not_delivered',
			retrySafety: 'safe',
			detail: PASSWORD_NOT_PRESSED,
		})
		expect(await secured.executeWindow?.('shot-1', click(105, 100))).toMatchObject({
			delivery: 'delivered_verified',
		})
		// Keys go to that window, whichever is in front.
		host.nodes = form(2)
		expect(await secured.executeWindow?.('shot-1', type('4951'))).toMatchObject({
			delivery: 'not_delivered',
			detail: PASSWORD_NOT_TYPED,
		})
		expect(sent).toEqual([click(105, 100)])
	})

	it('stands in front of the backend the Windows adapter picks', async () => {
		const host = new Host()
		host.nodes = form(2)
		const { adapter, sent } = fakeAdapter()
		const made = await Win32Adapter.create({
			env: {},
			platform: 'win32',
			backend: 'cua-driver',
			a11y: host.backend(),
			resolve: async () => ({ path: '/cache/cua-driver.exe', source: 'configured' as const }),
			createCuaDriverAdapter: () => adapter as unknown as CuaDriverAdapter,
		})
		expect(await made.execute(type('4951'))).toEqual(refused(PASSWORD_NOT_TYPED))
		expect(sent).toEqual([])
	})
})

describe('the PowerShell host', () => {
	it('keeps the mark its script sends', () => {
		const sent = { index: 1, role: 'Edit', rect: [200, 140, 200, 24], actions: ['value'] }
		expect(toNode({ ...sent, secure: true }).secure).toBe(true)
		expect(toNode(sent).secure).toBeUndefined()
	})
})

describe('the controls a driver reads', () => {
	const read: UiElement = {
		ref: '',
		role: 'Window',
		name: 'Sign in',
		children: [
			{ ref: 'a', role: 'Edit', name: 'Account', bounds: ACCOUNT, value: 'ada' },
			{ ref: 'b', role: 'Edit', name: 'Code', bounds: { ...CODE, x: CODE.x + 2 }, value: 'xx' },
			{ ref: 'c', role: 'Button', name: 'Continue', bounds: CONTINUE },
		],
	}

	it('carry the state `secure` where the host says so, without what the field holds', () => {
		const marked = markSecureElements(read, form())
		expect(marked.children?.map((c) => [c.name, c.states, c.value])).toEqual([
			['Account', undefined, 'ada'],
			['Code', ['secure'], undefined],
			['Continue', undefined, undefined],
		])
		const plain = form().map((n) => ({ ...n, secure: false }))
		expect(markSecureElements(read, plain)).toBe(read)
	})

	it('are marked in the snapshot the driver adapter gives', async () => {
		const host = new Host()
		const script: FakeServerScript = {
			tool: (call) => {
				if (call.name === 'list_windows')
					return toolResult({
						windows: [
							{
								window_id: 0x111,
								pid: 42,
								title: 'Sign in',
								app_name: 'signin.exe',
								bounds: { x: 0, y: 0, width: 800, height: 600 },
								z_index: 1,
							},
						],
					})
				if (call.name === 'get_window_state')
					return toolResult({
						window_title: 'Sign in',
						app_name: 'signin.exe',
						elements: [
							{
								element_index: 0,
								element_token: 't0',
								role: 'Edit',
								label: 'Code',
								actions: ['set_value'],
								frame: { x: CODE.x, y: CODE.y, w: CODE.width, h: CODE.height },
							},
						],
						tree_markdown: '- Window "Sign in"\n  - [0] Edit "Code" [actions=[set_value]]',
					})
				return toolResult({})
			},
		}
		const spawner = fakeSpawner(script)
		const adapter = new CuaDriverAdapter({
			executable: '/cache/cua-driver.exe',
			env: {},
			spawnProcess: spawner.spawnProcess,
			requestTimeoutMs: 1_000,
			startTimeoutMs: 1_000,
			settle: async () => undefined,
			now: () => 0,
			a11y: host.backend(),
		})
		const snapshot = await adapter.uiSnapshot('0x111')
		const code = (element: UiElement): UiElement | undefined =>
			element.name === 'Code' ? element : element.children?.map(code).find(Boolean)
		expect(code(snapshot.root)?.states).toContain('secure')
		await adapter.dispose()
	})
})
