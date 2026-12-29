/**
 * No key and no press into a password field on Linux. The helper's look for password fields is run
 * as it is, by a python3, against recorded trees in place of the accessibility bindings; what the
 * adapters do with the answer is tried with the commands recorded and nothing sent.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import type { ComputerUseAction } from '@namzu/sdk'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ATSPI_SCRIPT } from '../adapters/linux-atspi/helper-script.js'
import { type AtspiRunner, AtspiSurface } from '../adapters/linux-atspi/surface.js'
import { LinuxWaylandAdapter } from '../adapters/linux-wayland.js'
import { LinuxX11Adapter } from '../adapters/linux-x11.js'
import { PASSWORD_CUT_SHORT, PASSWORD_NOT_PRESSED, PASSWORD_NOT_TYPED } from '../secure-fields.js'

const commands = vi.hoisted(() => ({ sent: [] as string[][], onSend: (_args: string[]) => {} }))

vi.mock('../util/spawn.js', async (original) => ({
	...(await original<typeof import('../util/spawn.js')>()),
	runCommandOrThrow: async (command: string, args: readonly string[]) => {
		if (command === 'xdotool' && args[0] === 'getdisplaygeometry')
			return { exitCode: 0, stdout: Buffer.from('1600 900\n'), stderr: Buffer.alloc(0) }
		if (command !== 'xdpyinfo' && command !== 'xrdb') {
			commands.sent.push([command, ...args])
			commands.onSend([command, ...args])
		}
		return { exitCode: 0, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) }
	},
}))

beforeEach(() => {
	commands.sent = []
	commands.onSend = () => {}
})

interface Node {
	role: string
	name?: string
	states?: string[]
	bounds?: number[]
	children?: Node[]
	/** How many of this control its parent holds. */
	times?: number
	/** It does not say what is at a point. */
	deaf?: true
}

const shown = (role: string, over: Omit<Node, 'role'> = {}): Node => ({
	role,
	...over,
	states: ['showing', ...(over.states ?? [])],
})

const ACCOUNT = [220, 180, 200, 24]
const CODE = [220, 220, 200, 24]
const CONTINUE = [220, 270, 100, 30]

/** A sign-in window whose password field says nothing of it in its name. */
function signIn(
	focused: 'account' | 'code' | 'inside-code' | 'nothing',
	window: { bounds?: number[]; active?: boolean } = {},
): Node {
	const has = (name: string) => (focused === name ? ['focused'] : [])
	return shown('frame', {
		name: 'Sign in',
		states: window.active === false ? [] : ['active'],
		bounds: window.bounds ?? [200, 120, 600, 400],
		children: [
			shown('filler', {
				children: [
					shown('entry', { name: 'Account', bounds: ACCOUNT, states: has('account') }),
					shown('password text', {
						name: 'Code',
						bounds: CODE,
						states: has('code'),
						children: [shown('text', { bounds: CODE, states: has('inside-code') })],
					}),
					shown('push button', { name: 'Continue', bounds: CONTINUE }),
					// A page that is not on show holds a password field too.
					{ role: 'password text', name: 'Old', bounds: [0, 0, 10, 10], states: ['focused'] },
				],
			}),
		],
	})
}

/** The accessibility bindings, answered from a recorded tree. */
const BINDINGS = String.raw`
import sys, json, types
windows = json.loads(sys.argv[2])
class Names:
    def __getattr__(self, name):
        return name.lower().replace('_', ' ')
class Extents:
    def __init__(self, b):
        self.x, self.y, self.width, self.height = b
class Node:
    def __init__(self, d):
        self.d = d
        self.kids = [Node(c) for c in d.get('children', []) for _ in range(c.get('times', 1))]
    def covers(self, x, y):
        b = self.d.get('bounds')
        if b is None:
            return any(k.covers(x, y) for k in self.kids)
        return b[0] <= x < b[0] + b[2] and b[1] <= y < b[1] + b[3]
    def at(self, x, y):
        if self.d.get('deaf'):
            raise RuntimeError('no answer')
        return next((k for k in reversed(self.kids) if k.covers(x, y)), None)
    def get_role(self): return self.d['role']
    def get_role_name(self): return self.d['role']
    def get_name(self): return self.d.get('name', '')
    def get_process_id(self): return 42
    def get_child_count(self): return len(self.kids)
    def get_child_at_index(self, i): return self.kids[i]
    def get_state_set(self):
        have = self.d.get('states', [])
        return types.SimpleNamespace(contains=lambda s: s in have)
    def get_component_iface(self):
        return types.SimpleNamespace(get_extents=lambda _c: Extents(self.d['bounds']),
                                     get_accessible_at_point=lambda x, y, _c: self.at(x, y))
desktop = Node({'role': 'desktop', 'children': [{'role': 'application', 'name': 'signin', 'children': windows}]})
Atspi = types.SimpleNamespace(Role=Names(), StateType=Names(), CoordType=Names(), get_desktop=lambda _i: desktop)
gi = types.ModuleType('gi')
gi.require_version = lambda *_a: None
gi.repository = types.ModuleType('gi.repository')
gi.repository.Atspi = Atspi
sys.modules['gi'] = gi
sys.modules['gi.repository'] = gi.repository
exec(compile(sys.argv[1], 'helper', 'exec'), {'__name__': '__main__'})
`

const python = spawnSync('python3', ['-I', '-c', 'pass']).status === 0

/** The helper itself over `windows`, as it is read now. */
const helper =
	(windows: () => Node[]): AtspiRunner =>
	async (request) =>
		JSON.parse(
			execFileSync('python3', ['-I', '-c', BINDINGS, ATSPI_SCRIPT, JSON.stringify(windows())], {
				input: JSON.stringify(request),
				encoding: 'utf8',
			}),
		)

const PROGRAMS = {
	hasXdotool: true,
	hasMaim: false,
	hasXclip: false,
	hasBuiltinCapture: true,
	hasGrim: true,
	hasWtype: true,
	hasYdotool: true,
}

// The constructors are the adapters' own; `create` would probe this machine.
const x11 = (run: AtspiRunner): LinuxX11Adapter =>
	new (LinuxX11Adapter as never as new (...args: unknown[]) => LinuxX11Adapter)(PROGRAMS, {
		atspi: new AtspiSurface({ run }),
	})
const wayland = (run: AtspiRunner): LinuxWaylandAdapter =>
	new (LinuxWaylandAdapter as never as new (...args: unknown[]) => LinuxWaylandAdapter)(
		PROGRAMS,
		new AtspiSurface({ run }),
	)

const type = (text: string): ComputerUseAction => ({ type: 'type_text', text })
const key = (keys: string): ComputerUseAction => ({ type: 'key', keys })
const click = (x: number, y: number): ComputerUseAction => ({
	type: 'mouse_click',
	at: { x, y },
	button: 'left',
})
const refused = (detail: string) => ({
	type: 'ok',
	delivery: 'not_delivered',
	retrySafety: 'safe',
	detail,
})

// Each call starts a python3, several times in a test.
describe.skipIf(!python)('a password field on Linux', { timeout: 60_000 }, () => {
	it('takes no text and no key, and lets the field be left', async () => {
		const adapter = x11(helper(() => [signIn('code')]))
		expect(await adapter.execute(type('4951'))).toEqual(refused(PASSWORD_NOT_TYPED))
		expect(await adapter.execute(key('Return'))).toEqual(refused(PASSWORD_NOT_TYPED))
		expect(commands.sent).toEqual([])
		expect(await adapter.execute(key('Tab'))).toEqual({ type: 'ok' })
		expect(commands.sent).toEqual([['xdotool', 'key', '--', 'Tab']])
	})

	it('is known where the keyboard is on a text inside it', async () => {
		const adapter = wayland(helper(() => [signIn('inside-code')]))
		expect(await adapter.execute(type('4951'))).toEqual(refused(PASSWORD_NOT_TYPED))
		expect(commands.sent).toEqual([])
	})

	it('does not keep an ordinary field or button beside it from being used', async () => {
		const adapter = x11(helper(() => [signIn('account')]))
		expect(await adapter.execute(type('ada'))).toEqual({ type: 'ok' })
		expect(await adapter.execute(key('Return'))).toEqual({ type: 'ok' })
		expect(await adapter.execute(click(230, 190))).toEqual({ type: 'ok' })
		expect(await adapter.execute(click(230, 280))).toEqual({ type: 'ok' })
		expect(commands.sent).toHaveLength(4)
	})

	it('is not pressed', async () => {
		const adapter = x11(helper(() => [signIn('account')]))
		expect(await adapter.execute(click(230, 230))).toEqual(refused(PASSWORD_NOT_PRESSED))
		expect(commands.sent).toEqual([])
		// A window behind, at the same place, is under the one in front.
		const behind = x11(
			helper(() => [
				shown('frame', {
					states: ['active'],
					bounds: [200, 120, 600, 400],
					children: [shown('push button')],
				}),
				signIn('nothing', { active: false }),
			]),
		)
		expect(await behind.execute(click(230, 230))).toEqual({ type: 'ok' })
	})

	it('stops a text at the Tab that reaches it', async () => {
		let focused: 'account' | 'code' = 'account'
		commands.onSend = (args) => {
			if (args.at(-1)?.endsWith('\t')) focused = 'code'
		}
		const adapter = x11(helper(() => [signIn(focused)]))
		expect(await adapter.execute(type('ada\t4951'))).toMatchObject({
			delivery: 'delivered_unverified',
			detail: PASSWORD_CUT_SHORT,
			interrupted: true,
		})
		expect(commands.sent).toEqual([['xdotool', 'type', '--delay', '12', '--', 'ada\t']])
	})

	it('may be anywhere in a window that does not say where it is', async () => {
		const unplaced = () => [signIn('account', { bounds: [0, 0, 600, 400] })]
		const adapter = wayland(helper(unplaced))
		expect(await adapter.execute(click(900, 700))).toMatchObject({ delivery: 'not_delivered' })
		// A window at the corner that fills the desktop's width is where it says.
		const whole = x11(helper(() => [signIn('account', { bounds: [0, 0, 1600, 900] })]))
		expect(await whole.execute(click(900, 700))).toEqual({ type: 'ok' })
		// Without a password field on show it is as before.
		const plain = wayland(
			helper(() => [shown('frame', { states: ['active'], bounds: [0, 0, 600, 400] })]),
		)
		expect(await plain.execute(click(900, 700))).toEqual({ type: 'ok' })
	})
})

/** Labels in groups of `group`, more of them than one look reads. */
const labels = (count: number, group = 500): Node[] => [
	shown('section', {
		times: count / group,
		children: [shown('label', { times: group })],
	}),
]

/** A window whose password field comes after `before`; `focus` is what has the keyboard in it. */
function longPage(
	before: Node[],
	over: { focus?: 'code' | 'account'; deaf?: true; bounds?: number[] } = {},
): Node {
	const has = (name: string) => (over.focus === name ? ['focused'] : [])
	return shown('frame', {
		states: ['active'],
		bounds: over.bounds ?? [200, 120, 600, 400],
		...(over.deaf ? { deaf: true } : {}),
		children: [
			shown('document web', {
				states: over.focus ? ['focused'] : [],
				children: [
					shown('entry', { bounds: ACCOUNT, states: has('account') }),
					...before,
					shown('password text', { bounds: CODE, states: has('code') }),
					shown('push button', { bounds: CONTINUE }),
				],
			}),
		],
	})
}

describe.skipIf(!python)('a window too long to read whole on Linux', { timeout: 60_000 }, () => {
	it('is asked what is at the point, and takes no press on its password field', async () => {
		// Past the count of one look, and past the count of one container.
		for (const before of [labels(9000), [shown('label', { times: 1000 })]]) {
			const adapter = x11(helper(() => [longPage(before)]))
			expect(await adapter.execute(click(230, 230))).toEqual(refused(PASSWORD_NOT_PRESSED))
			expect(commands.sent).toEqual([])
			expect(await adapter.execute(click(230, 280))).toEqual({ type: 'ok' })
			commands.sent = []
		}
	})

	it('takes no press where it cannot say what is at the point', async () => {
		for (const page of [
			longPage(labels(9000), { deaf: true }),
			// Nor where it does not say where it is.
			longPage(labels(9000), { bounds: [0, 0, 600, 400] }),
		]) {
			const adapter = x11(helper(() => [page]))
			expect(await adapter.execute(click(230, 280))).toMatchObject({ delivery: 'not_delivered' })
		}
		expect(commands.sent).toEqual([])
	})

	it('takes no text where the control with the keyboard was not all read', async () => {
		const adapter = x11(helper(() => [longPage(labels(9000), { focus: 'code' })]))
		expect(await adapter.execute(type('4951'))).toMatchObject({ delivery: 'not_delivered' })
		expect(await adapter.execute(key('Return'))).toMatchObject({ delivery: 'not_delivered' })
		expect(commands.sent).toEqual([])
	})

	it('takes text in an ordinary field of it', async () => {
		const adapter = x11(helper(() => [longPage(labels(9000), { focus: 'account' })]))
		expect(await adapter.execute(type('ada'))).toEqual({ type: 'ok' })
		expect(commands.sent).toHaveLength(1)
	})
})

describe('where the accessibility service does not answer', () => {
	const silent: AtspiRunner = async () => ({ ok: false, error: 'failed' })

	it('sends no press and no writing key, and still moves about', async () => {
		const adapter = x11(silent)
		expect(await adapter.execute(type('ada'))).toMatchObject({ delivery: 'not_delivered' })
		expect(await adapter.execute(click(5, 5))).toMatchObject({ delivery: 'not_delivered' })
		expect(commands.sent).toEqual([])
		await adapter.execute(key('Page_Down'))
		expect(commands.sent).toHaveLength(1)
	})

	it('types where no window reports being in front, as for a program without it', async () => {
		const adapter = x11(async () => ({ ok: true, windows: [] }))
		expect(await adapter.execute(type('ada'))).toEqual({ type: 'ok' })
		expect(await adapter.execute(click(5, 5))).toEqual({ type: 'ok' })
	})

	it('is not asked at all on a machine without it', async () => {
		const adapter = new (LinuxX11Adapter as never as new (...args: unknown[]) => LinuxX11Adapter)(
			PROGRAMS,
			{},
		)
		await adapter.execute(type('ada\tx'))
		expect(commands.sent).toEqual([['xdotool', 'type', '--delay', '12', '--', 'ada\tx']])
	})
})
