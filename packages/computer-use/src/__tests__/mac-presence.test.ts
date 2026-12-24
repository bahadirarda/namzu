/**
 * The Mac watches the person through the helper app's `presence` command and
 * waits for them before a press or a posted input. Proven without a Mac: a
 * scripted helper answers where the app would. The Swift side is compiled and
 * tried on the owner's Mac.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { type A11yProcess, MacA11yHost } from '../a11y/index.js'
import { MacAxSurface } from '../adapters/darwin-ax.js'
import { keyEventOf } from '../adapters/darwin.js'
import { ForegroundLadder, STOPPED_TEXT } from '../foreground/ladder.js'
import { ScreenLease } from '../foreground/lease.js'
import { createMacProbe } from '../foreground/mac-probe.js'
import { holdForPerson } from '../foreground/quiet.js'
import { UnixInputMonitor } from '../foreground/unix-monitor.js'
import { notSentText } from '../presence/notice.js'
import { FakeClock, memoryLeaseFs } from './foreground-fakes.js'

type Handler = (request: Record<string, unknown>) => Record<string, unknown>

class ScriptedHelper implements A11yProcess {
	readonly asked: Record<string, unknown>[] = []
	private line: ((line: string) => void) | undefined
	constructor(private readonly handlers: Record<string, Handler>) {}
	write(text: string): void {
		const request = JSON.parse(text) as Record<string, unknown>
		this.asked.push(request)
		const handler = this.handlers[String(request.cmd)]
		queueMicrotask(() =>
			this.line?.(
				JSON.stringify(
					handler
						? { id: request.id, ok: true, ...handler(request) }
						: { id: request.id, ok: false, code: 'unknown_command' },
				),
			),
		)
	}
	onLine(handler: (line: string) => void): void {
		this.line = handler
		queueMicrotask(() => handler(JSON.stringify({ ok: true, hello: true, version: 1 })))
	}
	onExit(): void {}
	kill(): void {}
}

const WINDOWS = [
	{
		hwnd: 501,
		pid: 7,
		process: 'TextEdit',
		title: 'Untitled',
		x: 100,
		y: 100,
		width: 1200,
		height: 800,
		minimized: false,
		focused: true,
		z: 0,
	},
]
const node = (
	index: number,
	parent: number,
	role: string,
	name: string,
	extra: Record<string, unknown> = {},
) => ({
	index,
	parent,
	depth: parent < 0 ? 0 : 1,
	role,
	name,
	rect: [10 * index, 20, 100, 30],
	enabled: true,
	offscreen: false,
	focused: false,
	actions: [],
	fp: {
		runtimeId: `7:${index}`,
		automationId: '',
		role,
		nameHash: String(index),
		parentPath: '',
		ordinal: 0,
		processStart: 1000,
	},
	...extra,
})
const TREE = {
	rev: 3,
	app: 'TextEdit',
	title: 'Untitled',
	pid: 7,
	total: 2,
	truncated: false,
	readMs: 5,
	nodes: [
		node(0, -1, 'AXWindow', 'Untitled'),
		node(1, 0, 'AXButton', 'Save', { actions: ['invoke'] }),
	],
}

function host(presence: Handler) {
	const helper = new ScriptedHelper({
		windows: () => ({ windows: WINDOWS }),
		seq: () => ({ seq: 1 }),
		snapshot: () => TREE,
		act: () => ({ done: true }),
		click: () => ({}),
		presence,
	})
	return { helper, host: new MacA11yHost({ spawnHelper: () => helper }) }
}

describe('what the helper says about the person', () => {
	it('reads idle time, Escape, the window in front and the pointer', async () => {
		const { host: h } = host(() => ({
			idleMs: 420,
			escapes: 2,
			front: { windowId: 501, pid: 7, app: 'TextEdit' },
			cursor: { x: 10, y: 20 },
		}))
		expect(await h.presence()).toEqual({
			idleMs: 420,
			escapes: 2,
			front: { windowId: 501, pid: 7, app: 'TextEdit' },
			cursor: { x: 10, y: 20 },
		})
		const { host: h2 } = host(() => ({ idleMs: 5, escapes: 0 }))
		expect(await h2.presence()).toEqual({ idleMs: 5, escapes: 0, front: null })
		const probe = createMacProbe(h)
		await probe.start()
		expect(await probe.read()).toMatchObject({
			idleMs: 420,
			front: { hwnd: '501', pid: 7, exe: 'TextEdit' },
		})
		expect(probe.escape).toBeUndefined() // Escape is seen on a Mac
	})

	it('says it cannot see the person when the helper does not know the command', async () => {
		const helper = new ScriptedHelper({})
		const probe = createMacProbe(new MacA11yHost({ spawnHelper: () => helper }))
		await expect(probe.start()).rejects.toThrow('Cannot see your keyboard and mouse')
	})
})

function ladderFor(h: MacA11yHost, clock = new FakeClock()) {
	const lease = new ScreenLease({
		path: '/h/screen.lease',
		session: 's',
		now: () => clock.now(),
		fs: memoryLeaseFs(),
		pid: 1,
		identity: () => 'x',
		alive: () => true,
	})
	return new ForegroundLadder({
		createMonitor: () => new UnixInputMonitor(createMacProbe(h)),
		leasePath: lease.path,
		clock,
		lease,
	})
}

describe('a press or an input on a Mac waits for the person', () => {
	function surfaceWith(h: MacA11yHost, ladder: ForegroundLadder) {
		return new MacAxSurface({
			host: h,
			scale: async () => 2,
			keyEvent: keyEventOf,
			wait: async () => undefined,
			quiet: (windowId, app) => holdForPerson(ladder, { hwnd: windowId, app }),
		})
	}

	it('holds a control press while the person types in that window and sends nothing', async () => {
		const { host: h, helper } = host(() => ({
			idleMs: 60,
			escapes: 0,
			front: { windowId: 501, pid: 7, app: 'TextEdit' },
		}))
		const surface = surfaceWith(h, ladderFor(h))
		const snap = await surface.uiSnapshot('501')
		const save = snap.root.children?.[0]
		const result = await surface.uiAct(save?.ref ?? '', 'invoke')
		expect(result).toEqual({
			ok: false,
			delivery: 'not_delivered',
			retrySafety: 'safe',
			detail: notSentText('TextEdit', false),
		})
		expect(helper.asked.some((r) => r.cmd === 'act')).toBe(false)
	})

	it('acts at once when the person is in another window', async () => {
		const { host: h, helper } = host(() => ({
			idleMs: 60,
			escapes: 0,
			front: { windowId: 999, pid: 8, app: 'Finder' },
		}))
		const surface = surfaceWith(h, ladderFor(h))
		const snap = await surface.uiSnapshot('501')
		const result = await surface.uiAct(snap.root.children?.[0]?.ref ?? '', 'invoke')
		expect(result.ok).toBe(true)
		expect(helper.asked.some((r) => r.cmd === 'act')).toBe(true)
	})

	it('stops when Escape is pressed while it waits', async () => {
		let reads = 0
		const { host: h, helper } = host(() => {
			reads += 1
			return {
				idleMs: 60,
				escapes: reads >= 3 ? 1 : 0,
				front: { windowId: 501, pid: 7, app: 'TextEdit' },
			}
		})
		const ladder = ladderFor(h)
		const surface = surfaceWith(h, ladder)
		const snap = await surface.uiSnapshot('501')
		const result = await surface.uiAct(snap.root.children?.[0]?.ref ?? '', 'invoke')
		expect(result.detail).toBe(STOPPED_TEXT)
		expect(ladder.stopped).toBe(true)
		expect(helper.asked.some((r) => r.cmd === 'act')).toBe(false)
	})
})

describe('the helper source', () => {
	it('answers presence from the system counters and taps keys only to listen, for live voice', () => {
		const source = readFileSync(
			join(dirname(fileURLToPath(import.meta.url)), '../../helper-macos/main.swift'),
			'utf8',
		)
		expect(source).toContain('case "presence": return presenceReply()')
		expect(source).toContain('secondsSinceLastEventType(.hidSystemState')
		expect(source).toContain('CGEventSource.keyState(.combinedSessionState')
		// One tap, which cannot change or hold back what it sees, and only a live voice command starts it.
		expect(source.match(/CGEvent\.tapCreate\([^)]*\)?/g)).toHaveLength(1)
		expect(source).toMatch(/CGEvent\.tapCreate\([^\n]*options: \.listenOnly,/)
		expect(source.match(/keyListener\.live\(\)/g)).toHaveLength(1)
		// The whole condition: a session that only counts Escapes starts nothing.
		expect(source).toMatch(
			/^ +if liveVoiceCommands\.contains\(cmd\), req\["escapesOnly"\] as\? Bool != true \{ keyListener\.live\(\) \}$/m,
		)
		// Every one is asked by a voice session alone: no look, and nothing a task sends.
		const commands = source.match(/let liveVoiceCommands: Set<String> = \[([^\]]*)\]/)?.[1]
		expect(commands?.match(/\w+/g)).toEqual([
			'live_escapes',
			'live_key',
			'live_hotkey',
			'live_text',
			'live_click',
			'live_drag',
			'live_scroll',
			'live_hold',
			'live_move',
		])
	})
})
