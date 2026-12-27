import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { ATSPI_SCRIPT } from '../adapters/linux-atspi/helper-script.js'
import {
	type AtspiNodeRecord,
	actionsOf,
	buildTree,
	roleName,
	statesOf,
	windowInfo,
} from '../adapters/linux-atspi/parse.js'
import { type AtspiRunner, AtspiSurface, atspiAvailable } from '../adapters/linux-atspi/surface.js'
import { LinuxWaylandAdapter } from '../adapters/linux-wayland.js'
import { LinuxX11Adapter } from '../adapters/linux-x11.js'
import { ForegroundLadder } from '../foreground/ladder.js'
import { ScreenLease } from '../foreground/lease.js'
import { UnixInputMonitor } from '../foreground/unix-monitor.js'
import { notSentText } from '../presence/notice.js'
import { FakeClock, memoryLeaseFs } from './foreground-fakes.js'

const here = dirname(fileURLToPath(import.meta.url))
const dump = JSON.parse(readFileSync(join(here, 'fixtures/atspi/text-editor-window.json'), 'utf8'))

const WINDOWS = {
	ok: true,
	windows: [
		{
			id: '0:0:4242',
			title: 'notes.txt - Text Editor',
			app: 'Text Editor',
			pid: 4242,
			bounds: [100, 80, 900, 600],
			active: true,
			iconified: false,
		},
		{
			id: '1:0:99',
			title: 'Terminal',
			app: 'Terminal',
			pid: 99,
			bounds: [0, 0, 0, 0],
			active: false,
			iconified: true,
		},
	],
}

function runner(
	handlers: Record<string, (request: Record<string, unknown>) => Record<string, unknown>>,
) {
	const asked: Record<string, unknown>[] = []
	const run: AtspiRunner = async (request) => {
		asked.push(request)
		const handler = handlers[String(request.op)]
		return handler ? handler(request) : { ok: false, error: 'bad_request' }
	}
	return { run, asked }
}

describe('reading a window from AT-SPI', () => {
	it('names roles as the other trees do and drops geometry a compositor hides', () => {
		expect(roleName('push button')).toBe('PushButton')
		expect(roleName('')).toBe('Unknown')
		const [editor, terminal] = WINDOWS.windows.map(windowInfo)
		expect(editor).toMatchObject({
			focused: true,
			minimized: false,
			delivery: 'background',
			bounds: { width: 900 },
		})
		expect(terminal).toMatchObject({ minimized: true, bounds: { width: 0 } })
	})

	it('marks a password field by the role the system gives it, whatever it is named', () => {
		const field = (role: string) => ({ role, name: 'Code', states: [] }) as never
		expect(statesOf(field('password text'))).toContain('secure')
		expect(statesOf(field('text'))).not.toContain('secure')
	})

	it('works out what each control can be asked to do', () => {
		const node = (extra: Partial<AtspiNodeRecord>): AtspiNodeRecord => ({
			path: [0],
			role: 'push button',
			name: 'x',
			value: null,
			states: [],
			actions: [],
			ifaces: [],
			bounds: null,
			children: [],
			hidden: 0,
			...extra,
		})
		expect(actionsOf(node({ ifaces: ['a'], actions: ['click'] }))).toEqual(['invoke'])
		expect(actionsOf(node({ role: 'check box', ifaces: ['a'], actions: ['toggle'] }))).toEqual([
			'toggle',
		])
		expect(
			actionsOf(node({ role: 'text', ifaces: ['t', 'e', 'c'], states: ['editable', 'focusable'] })),
		).toEqual(['set_value', 'focus'])
		expect(actionsOf(node({ role: 'text', ifaces: ['t', 'e'], states: ['read_only'] }))).toEqual([])
		expect(actionsOf(node({ role: 'list item', ifaces: [] }))).toEqual(['select'])
		expect(actionsOf(node({ role: 'label' }))).toEqual([])
	})

	it('builds the tree from the recorded dump: containers pass through, only controls get refs', () => {
		const built = buildTree(dump.root, { windowId: '0:0:4242', app: 'Text Editor', pid: 4242 })
		const root = built.element
		expect(root.role).toBe('Frame')
		const names = (root.children ?? []).map((c) => `${c.role}:${c.name}`)
		// The anonymous Filler is gone, its children sit under the window.
		expect(names).toEqual([
			'PushButton:Save',
			'CheckBox:Wrap text',
			'Text:Document',
			'Label:Saved',
			'List:Recent',
			'MenuItem:Quit',
		])
		const save = root.children?.[0]
		expect(save).toMatchObject({ actions: ['invoke', 'focus'], bounds: { x: 120, y: 90 } })
		expect(save?.ref).toMatch(/^at[0-9a-f]{8}$/)
		expect(root.children?.[1]?.states).toContain('checked')
		expect(root.children?.[2]).toMatchObject({ value: 'hello', actions: ['set_value', 'focus'] })
		expect(root.children?.[3]?.ref).toBe('')
		// A list the helper left unread keeps a count and a ref to open it by.
		const recent = root.children?.[4]
		expect(recent).toMatchObject({ hiddenChildren: 40 })
		expect(built.refs.get(recent?.ref ?? '')).toMatchObject({ region: true, path: [0, 4] })
		// An element with no geometry carries none.
		expect(root.children?.[5]?.bounds).toBeUndefined()
		// The same control keeps its ref across two readings.
		expect(
			buildTree(dump.root, { windowId: '0:0:4242', app: 'Text Editor', pid: 4242 }).element
				.children?.[0]?.ref,
		).toBe(save?.ref)
	})

	it('filters by text and by role, keeping the elements above a match', () => {
		const byText = buildTree(dump.root, { windowId: 'w', app: 'a', pid: 1, query: 'wrap' }).element
		expect(byText.children?.map((c) => c.name)).toEqual(['Wrap text'])
		const byRole = buildTree(dump.root, {
			windowId: 'w',
			app: 'a',
			pid: 1,
			role: 'PushButton,text',
		}).element
		expect(byRole.children?.map((c) => c.name)).toEqual(['Save', 'Document'])
	})

	it('ships a helper script that sends no input event', () => {
		expect(ATSPI_SCRIPT).toContain('do_action')
		expect(ATSPI_SCRIPT).not.toMatch(/generate_(mouse|keyboard)_event|xdotool|XTest/)
	})
})

describe('the AT-SPI surface', () => {
	it('lists windows, reads the active one and acts by ref', async () => {
		const { run, asked } = runner({
			windows: () => WINDOWS,
			tree: () => dump,
			act: () => ({
				ok: true,
				done: true,
				via: 'editable_text',
				before: 'hello',
				after: 'bye',
				statesBefore: [],
				statesAfter: [],
			}),
		})
		const surface = new AtspiSurface({ run })
		const snap = await surface.uiSnapshot()
		expect(snap).toMatchObject({
			windowId: '0:0:4242',
			app: 'Text Editor',
			title: 'notes.txt - Text Editor',
		})
		expect(asked.find((r) => r.op === 'tree')).toMatchObject({ window: '0:0:4242' })
		const text = snap.root.children?.[2]
		const done = await surface.uiAct(text?.ref ?? '', 'set_value', 'bye')
		expect(done).toEqual({
			ok: true,
			delivery: 'delivered_verified',
			retrySafety: 'safe',
			readBack: { expected: 'bye', observed: 'bye' },
		})
		expect(asked.find((r) => r.op === 'act')).toMatchObject({
			window: '0:0:4242',
			// The window is named by its title too: windows are numbered by position and can swap places.
			title: 'notes.txt - Text Editor',
			path: [0, 2],
			role: 'text',
			name: 'Document',
			action: 'set_value',
			value: 'bye',
		})
	})

	it('reports an invoke as sent but not proven, and a toggle that flipped as proven', async () => {
		let states: string[] = ['checked']
		const { run } = runner({
			windows: () => WINDOWS,
			tree: () => dump,
			act: () => ({
				ok: true,
				done: true,
				via: 'action:toggle',
				statesBefore: ['checked'],
				statesAfter: states,
			}),
		})
		const surface = new AtspiSurface({ run })
		const snap = await surface.uiSnapshot('0:0:4242')
		expect(await surface.uiAct(snap.root.children?.[0]?.ref ?? '', 'invoke')).toMatchObject({
			ok: true,
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
		})
		expect(await surface.uiAct(snap.root.children?.[1]?.ref ?? '', 'toggle')).toMatchObject({
			delivery: 'delivered_unverified',
		})
		states = []
		expect(await surface.uiAct(snap.root.children?.[1]?.ref ?? '', 'toggle')).toMatchObject({
			delivery: 'delivered_verified',
		})
	})

	it('sends nothing for a stale, unknown or region ref and says so', async () => {
		const { run, asked } = runner({
			windows: () => WINDOWS,
			tree: () => dump,
			act: () => ({
				ok: true,
				done: false,
				code: 'STALE_REF',
				detail: 'the control is no longer in the window',
			}),
		})
		const surface = new AtspiSurface({ run })
		const snap = await surface.uiSnapshot()
		expect(await surface.uiAct('at00000000', 'invoke')).toMatchObject({
			ok: false,
			code: 'STALE_REF',
			delivery: 'not_delivered',
			retrySafety: 'safe',
		})
		const region = await surface.uiAct(snap.root.children?.[4]?.ref ?? '', 'invoke')
		expect(region).toMatchObject({ ok: false, delivery: 'not_delivered' })
		expect(region.detail).toContain('ui_snapshot')
		expect(asked.some((r) => r.op === 'act')).toBe(false)
		expect(await surface.uiAct(snap.root.children?.[0]?.ref ?? '', 'invoke')).toMatchObject({
			ok: false,
			code: 'STALE_REF',
			delivery: 'not_delivered',
			retrySafety: 'safe',
		})
	})

	it('opens a region by its ref', async () => {
		const { run, asked } = runner({ windows: () => WINDOWS, tree: () => dump })
		const surface = new AtspiSurface({ run })
		const snap = await surface.uiSnapshot()
		const recent = snap.root.children?.[4]?.ref ?? ''
		const region = await surface.uiSnapshot('0:0:4242', { root: recent })
		expect(region.region).toBe(true)
		expect(asked.filter((r) => r.op === 'tree').at(-1)).toMatchObject({ root: [0, 4] })
		await expect(surface.uiSnapshot('0:0:4242', { root: 'atdeadbeef' })).rejects.toThrow(
			'not a control of this window',
		)
	})

	it('holds a press while the person types in the same application, without sending it', async () => {
		const clock = new FakeClock()
		const lease = new ScreenLease({
			path: '/h/screen.lease',
			session: 's',
			now: () => clock.now(),
			fs: memoryLeaseFs(),
			pid: 1,
			identity: () => 'x',
			alive: () => true,
		})
		const ladder = new ForegroundLadder({
			createMonitor: () =>
				new UnixInputMonitor({
					start: async () => undefined,
					read: async () => ({ idleMs: 50, front: { hwnd: 'pid:4242', pid: 4242, exe: 'gedit' } }),
				}),
			leasePath: lease.path,
			clock,
			lease,
		})
		const { run, asked } = runner({ windows: () => WINDOWS, tree: () => dump })
		const surface = new AtspiSurface({ run, ladder })
		const snap = await surface.uiSnapshot()
		const held = await surface.uiAct(snap.root.children?.[0]?.ref ?? '', 'invoke')
		expect(held).toEqual({
			ok: false,
			delivery: 'not_delivered',
			retrySafety: 'safe',
			detail: notSentText('Text Editor', false),
		})
		expect(asked.some((r) => r.op === 'act')).toBe(false)
	})

	it('refuses to raise a window on Wayland and says the controls do not need it', async () => {
		const { run } = runner({ windows: () => WINDOWS })
		const wayland = new AtspiSurface({ run })
		const result = await wayland.focusWindow('0:0:4242')
		expect(result).toMatchObject({ ok: false, delivery: 'not_delivered', retrySafety: 'safe' })
		expect(result.detail).toContain('Wayland')
		expect(result.detail).toContain('ui_act')
		// Where the display server allows it, the window is raised and read back.
		let raised = 0
		const x11 = new AtspiSurface({
			run,
			raise: async () => {
				raised += 1
				return true
			},
		})
		expect(await x11.focusWindow('0:0:4242')).toMatchObject({ ok: true, focusedId: '0:0:4242' })
		expect(raised).toBe(1)
		expect(await x11.focusWindow('9:9:9')).toMatchObject({ ok: false, delivery: 'not_delivered' })
	})

	it('reads a failed helper as a sentence, and is unavailable without the service', async () => {
		const { run } = runner({
			tree: () => ({ ok: false, error: 'no_atspi' }),
			windows: () => WINDOWS,
			probe: () => ({ ok: false, error: 'no_atspi' }),
		})
		await expect(new AtspiSurface({ run }).uiSnapshot('0:0:4242')).rejects.toThrow(
			'gir1.2-atspi-2.0',
		)
		expect(await atspiAvailable(run)).toBe(false)
		expect(await atspiAvailable(runner({ probe: () => ({ ok: true, apps: 3 }) }).run)).toBe(true)
	})
})

describe('the Linux adapters with the accessibility service', () => {
	const atspi = new AtspiSurface({ run: runner({ windows: () => WINDOWS, tree: () => dump }).run })
	it('offer windows and the tree, and never offer a window capture or window input', async () => {
		// The adapters are built through their factories, which probe for tools; both only need grim/maim etc.
		// absent here, so the capability shape is checked on the class by a private route.
		const make = (cls: unknown, probeResult: unknown) =>
			new (cls as any)(probeResult, cls === LinuxX11Adapter ? { atspi } : atspi)
		const x11 = make(LinuxX11Adapter, {
			hasXdotool: true,
			hasMaim: true,
			hasXrandr: true,
			hasXclip: true,
		})
		expect(x11.capabilities).toMatchObject({ displayServer: 'x11', windows: true, uiTree: true })
		expect(x11.capabilities.windowCapture).toBeUndefined()
		expect(x11.backend).toBe('xdotool + at-spi')
		expect((await x11.listWindows()).map((w: { id: string }) => w.id)).toEqual([
			'0:0:4242',
			'1:0:99',
		])
		const wayland = make(LinuxWaylandAdapter, {
			hasGrim: true,
			hasWtype: false,
			hasYdotool: false,
			hasWlCopy: false,
		})
		expect(wayland.capabilities).toMatchObject({
			displayServer: 'wayland',
			windows: true,
			uiTree: true,
		})
		expect(await wayland.focusWindow('0:0:4242')).toMatchObject({
			ok: false,
			delivery: 'not_delivered',
		})
		// Without the service the adapters are what they were.
		const plain = new (LinuxX11Adapter as unknown as new (p: unknown) => LinuxX11Adapter)({
			hasXdotool: true,
			hasMaim: true,
			hasXrandr: true,
			hasXclip: true,
		})
		expect(plain.capabilities.uiTree).toBeUndefined()
		expect(plain.capabilities.windows).toBeUndefined()
	})
})
