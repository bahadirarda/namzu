/**
 * The native helper's foreground monitor and presence overlay, client side:
 * what is asked of the helper and how its answers become the interfaces the
 * ladder and the host already use. The helper is a fake that answers with the
 * lines of `conformance/namzu-native/`, which the Rust side is held to as well.
 */
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { NativeWin32Adapter } from '../adapters/win32-native.js'
import { interferenceNote } from '../foreground/guard.js'
import { ForegroundLadder } from '../foreground/ladder.js'
import { createWindowsForegroundLadder } from '../foreground/windows.js'
import { NativeForegroundMonitor } from '../native/foreground-monitor.js'
import { NativePresence } from '../native/presence.js'
import type { NativeChannel } from '../native/process.js'
import { WindowsPresence } from '../presence/presence.js'
import { createWindowsPresence } from '../presence/windows.js'

const vectors = JSON.parse(
	readFileSync(
		fileURLToPath(new URL('../../../../conformance/namzu-native/protocol.json', import.meta.url)),
		'utf8',
	),
) as { replies: { name: string; op: string; wire: Record<string, unknown> }[] }

function vector(name: string): Record<string, unknown> {
	const found = vectors.replies.find((r) => r.name === name)
	if (!found) throw new Error(`no vector named ${name}`)
	return found.wire
}

const flush = async (): Promise<void> => {
	for (let i = 0; i < 10; i++) await Promise.resolve()
}

class FakeHelper implements NativeChannel {
	readonly requests: Record<string, any>[] = []
	killed = false
	/** Replies by op, without an id. */
	answers: Record<string, Record<string, unknown>> = {
		hello: {
			ok: true,
			version: '0.1.0',
			buildHash: 'abc',
			arch: 'x86_64',
			osBuild: '26100',
			caps: ['monitor', 'rawinput', 'presence', 'foreground', 'lease'],
			dpiAwareness: 'perMonitorV2',
		},
		'monitor.start': vector('monitor.start, both watched'),
		'monitor.poll': vector('monitor.poll, input and a foreground change'),
		'foreground.get': vector('foreground.get, a window and its target'),
		'lease.begin': vector('lease.begin, held'),
		'lease.end': vector("lease.end, with the count of a person's input"),
		'presence.act': vector('presence.act'),
		'presence.hide': vector('presence.hide'),
		'presence.glow_on': vector('presence.glow_on, two monitors kept out of capture'),
		'presence.glow_off': vector('presence.glow_off'),
		'presence.heartbeat': vector('presence.heartbeat'),
	}
	private line: ((line: string) => void) | undefined

	write(line: string): void {
		const request = JSON.parse(line) as Record<string, any>
		this.requests.push(request)
		const answer = this.answers[request.op]
		if (answer) this.line?.(JSON.stringify({ ...answer, id: request.id }))
	}
	onLine(handler: (line: string) => void): void {
		this.line = handler
	}
	onExit(): void {}
	kill(): void {
		this.killed = true
	}
	ops(): string[] {
		return this.requests.map((r) => r.op)
	}
	last(op: string): Record<string, any> {
		const found = [...this.requests].reverse().find((r) => r.op === op)
		if (!found) throw new Error(`no ${op} request`)
		return found
	}
}

function monitor(fake: FakeHelper, toHelperPath?: (p: string) => string): NativeForegroundMonitor {
	return new NativeForegroundMonitor({
		executable: 'namzu-native.exe',
		spawnHelper: () => fake,
		...(toHelperPath ? { toHelperPath } : {}),
	})
}

describe('NativeForegroundMonitor and Escape', () => {
	it("reads the helper's Escape count as the monitor's", async () => {
		const fake = new FakeHelper()
		fake.answers['monitor.poll'] = vector('monitor.poll, an Escape press')
		const m = monitor(fake)
		await m.start()
		expect((await m.state()).escapes).toBe(1)
	})

	it('reads no Escape from a helper that has none to report', async () => {
		const fake = new FakeHelper()
		const { escapes: _gone, ...bare } = vector('monitor.poll, nothing yet') as Record<
			string,
			unknown
		>
		fake.answers['monitor.poll'] = bare
		const m = monitor(fake)
		await m.start()
		expect((await m.state()).escapes).toBe(0)
	})

	it('ends a burst with the Escape presses the helper counted', async () => {
		const fake = new FakeHelper()
		fake.answers['lease.end'] = vector('lease.end, a burst stopped by Escape')
		const m = monitor(fake)
		await m.start()
		expect(await m.end({ restore: true })).toMatchObject({ escapesDuring: 1, inputsDuring: 0 })
	})

	it("takes a person's input from the helper's own flag when it sends no count", async () => {
		const fake = new FakeHelper()
		const { inputsDuring: _gone, ...bare } = vector(
			"lease.end, with the count of a person's input",
		) as Record<string, unknown>
		fake.answers['lease.end'] = bare
		const m = monitor(fake)
		await m.start()
		expect((await m.end({ restore: false })).inputsDuring).toBe(1)
	})

	it('says whether Escape could be registered', async () => {
		const fake = new FakeHelper()
		const m = monitor(fake)
		expect(m.escapeAvailable).toBeUndefined()
		await m.start()
		expect(m.escapeAvailable).toBe(true)
		const other = new FakeHelper()
		other.answers['monitor.start'] = vector(
			'monitor.start, the Escape hotkey is owned by another program',
		)
		const refused = monitor(other)
		await refused.start()
		// The monitor runs without it.
		expect(refused.running).toBe(true)
		expect(refused.escapeAvailable).toBe(false)
	})

	it('takes what Escape a burst got from the burst, since it is held per burst', async () => {
		const fake = new FakeHelper()
		const m = monitor(fake)
		await m.start()
		expect(m.escapeAvailable).toBe(true)
		fake.answers['lease.begin'] = vector(
			'lease.begin, held, the Escape hotkey is owned by another program',
		)
		await m.begin({ leasePath: 'C:\\x.lease', token: 't' })
		expect(m.escapeAvailable).toBe(false)
	})

	it('says nothing of Escape when an older helper does not report it', async () => {
		const fake = new FakeHelper()
		fake.answers['monitor.start'] = { ok: true, input: true, foreground: true }
		const m = monitor(fake)
		await m.start()
		expect(m.escapeAvailable).toBeUndefined()
	})

	function ladderOn(fake: FakeHelper): ForegroundLadder {
		const dir = mkdtempSync(join(tmpdir(), 'namzu-esc-'))
		return new ForegroundLadder({
			createMonitor: () => monitor(fake),
			leasePath: join(dir, 'screen.lease'),
		})
	}

	it('stops the turn on an Escape the helper counted, as the PowerShell monitor did', async () => {
		const fake = new FakeHelper()
		fake.answers['lease.end'] = vector('lease.end, a burst stopped by Escape')
		const ladder = ladderOn(fake)
		ladder.beginTurn('t1')
		const outcome = await ladder.run({ subject: { app: 'the desktop' } }, async () => 1)
		expect(outcome).toMatchObject({ kind: 'ran', stopped: true, interfered: false })
		expect(ladder.stopped).toBe(true)
		const later = await ladder.run({ subject: { app: 'the desktop' } }, async () => 1)
		expect(later).toMatchObject({ kind: 'blocked', block: { code: 'stopped' } })
		ladder.beginTurn('t2')
		expect(ladder.stopped).toBe(false)
	})

	it('ends a burst at the next checkpoint once Escape was pressed, and stops the turn', async () => {
		const fake = new FakeHelper()
		fake.answers['lease.end'] = vector('lease.end, a burst stopped by Escape')
		const ladder = ladderOn(fake)
		ladder.beginTurn('t1')
		let sentAfter = false
		await expect(
			ladder.run({ subject: { app: 'the desktop' } }, async (ctx) => {
				// Only Escape moved: the person's input count is what it was.
				fake.answers['monitor.poll'] = {
					...vector('monitor.poll, an Escape press'),
					inputs: 42,
				}
				await ctx.checkpoint()
				sentAfter = true
			}),
		).rejects.toThrow(/keyboard or mouse/)
		expect(sentAfter).toBe(false)
		expect(ladder.stopped).toBe(true)
	})

	it("treats a person's input during a burst as interference, so the result is not proof", async () => {
		const fake = new FakeHelper()
		const ladder = ladderOn(fake)
		const outcome = await ladder.run({ subject: { app: 'the desktop' } }, async () => 1)
		expect(outcome).toMatchObject({ kind: 'ran', interfered: true, stopped: false })
	})

	it('says that Escape could not be registered, only when it could not', async () => {
		const refusing = new FakeHelper()
		refusing.answers['monitor.start'] = vector(
			'monitor.start, the Escape hotkey is owned by another program',
		)
		// The burst's own answer is the one that counts: the hotkey is held per burst.
		refusing.answers['lease.begin'] = vector(
			'lease.begin, held, the Escape hotkey is owned by another program',
		)
		const outcome = await ladderOn(refusing).run({ subject: { app: 'the desktop' } }, async () => 1)
		if (outcome.kind !== 'ran') throw new Error('did not run')
		expect(outcome.escapeUnavailable).toBe(true)
		expect(interferenceNote(outcome)).toContain('Escape could not be registered')

		const fine = await ladderOn(new FakeHelper()).run(
			{ subject: { app: 'the desktop' } },
			async () => 1,
		)
		if (fine.kind !== 'ran') throw new Error('did not run')
		expect(fine.escapeUnavailable).toBeUndefined()
		expect(interferenceNote({ ...fine, interfered: false })).toBeUndefined()
	})
})

describe('NativeForegroundMonitor', () => {
	it('starts the watch and is running once it does', async () => {
		const fake = new FakeHelper()
		const m = monitor(fake)
		expect(m.running).toBe(false)
		await m.start()
		expect(fake.ops()).toEqual(['hello', 'monitor.start'])
		expect(m.running).toBe(true)
	})

	it('refuses to start when raw input could not be registered', async () => {
		const fake = new FakeHelper()
		fake.answers['monitor.start'] = vector('monitor.start, raw input refused')
		await expect(monitor(fake).start()).rejects.toThrow(/keyboard and mouse/)
	})

	it('refuses a helper that has no monitor', async () => {
		const fake = new FakeHelper()
		fake.answers.hello = { ...fake.answers.hello, caps: ['uia'] } as Record<string, unknown>
		await expect(monitor(fake).start()).rejects.toThrow(/cannot watch/)
		expect(fake.ops()).not.toContain('monitor.start')
	})

	it('reads the desk as a person has used it, with the front window as a handle', async () => {
		const fake = new FakeHelper()
		const m = monitor(fake)
		await m.start()
		const state = await m.state({ pid: 4120 })
		expect(fake.last('foreground.get').processId).toBe(4120)
		expect(state.userInputs).toBe(42)
		expect(state.escapes).toBe(0)
		expect(state.foreground).toMatchObject({ hwnd: '0x10A2C', pid: 4120, exe: 'CalculatorApp.exe' })
		expect(state.target?.exe).toBeDefined()
		expect(state.desktop).toBe('Default')
	})

	it('begins a burst with the window, the idle gate and the lease file the helper clears if it dies', async () => {
		const fake = new FakeHelper()
		const m = monitor(fake, (p) => `\\\\wsl.localhost\\x${p}`)
		await m.start()
		const begun = await m.begin({
			leasePath: '/home/a/screen.lease',
			token: 't0k',
			raise: '0x10A2C',
			idleMs: 1500,
		})
		expect(fake.last('lease.begin')).toMatchObject({
			windowId: 'w:0000000000010a2c',
			raise: true,
			idleMs: 1500,
			leasePath: '\\\\wsl.localhost\\x/home/a/screen.lease',
			token: 't0k',
		})
		expect(begun.refused).toBe(false)
		expect(begun.userInputs).toBe(42)
	})

	it('begins without a raise when there is no window to raise', async () => {
		const fake = new FakeHelper()
		const m = monitor(fake)
		await m.start()
		await m.begin({ leasePath: 'p', token: 't' })
		expect(fake.last('lease.begin').raise).toBeUndefined()
		expect(fake.last('lease.begin').windowId).toBeUndefined()
	})

	it('begins a burst for the desktop with the front window to watch, nothing raised', async () => {
		const fake = new FakeHelper()
		const m = monitor(fake)
		await m.start()
		await m.begin({ leasePath: 'p', token: 't', watch: '0x10A2C' })
		expect(fake.last('lease.begin')).toMatchObject({ windowId: 'w:0000000000010a2c' })
		expect(fake.last('lease.begin').raise).toBeUndefined()
	})

	it('meets the display adapter in one helper, so the lease it begins is the one input is checked against', async () => {
		const fake = new FakeHelper()
		fake.answers.hello = {
			...fake.answers.hello,
			caps: ['monitor', 'capture', 'input', 'foreground', 'lease'],
		} as Record<string, unknown>
		fake.answers.input = { ok: true, delivered: 1, via: 'sendinput' }
		let started = 0
		const spawnHelper = (): FakeHelper => {
			started++
			return fake
		}
		const m = new NativeForegroundMonitor({ executable: 'namzu-native.exe', spawnHelper })
		const adapter = await NativeWin32Adapter.create({ executable: 'namzu-native.exe', spawnHelper })
		await m.start()
		await m.begin({ leasePath: 'p', token: 't', watch: '0x10A2C' })
		await adapter.execute({ type: 'key', keys: 'a' })
		expect(started).toBe(1)
		expect(fake.ops().filter((op) => op === 'hello')).toHaveLength(1)
		const ops = fake.ops()
		expect(ops.indexOf('input')).toBeGreaterThan(ops.indexOf('lease.begin'))
		// The helper ends with its last holder.
		await adapter.dispose()
		expect(fake.killed).toBe(false)
		await m.dispose()
		expect(fake.killed).toBe(true)
	})

	it('ends a burst with what the helper counted of a person, and no Escape', async () => {
		const fake = new FakeHelper()
		const m = monitor(fake)
		await m.start()
		const end = await m.end({ restore: true, keepCursor: true })
		expect(fake.last('lease.end')).toMatchObject({ restore: true, keepCursor: true })
		expect(end).toMatchObject({
			inputsDuring: 3,
			escapesDuring: 0,
			restoredForeground: true,
			inputMoved: true,
		})
	})

	it('counts no person at all when the helper did not watch the whole burst', async () => {
		const fake = new FakeHelper()
		const {
			inputsDuring: _gone,
			personInputDuringBurst: _also,
			...bare
		} = vector("lease.end, with the count of a person's input") as Record<string, unknown>
		fake.answers['lease.end'] = bare
		const m = monitor(fake)
		await m.start()
		expect((await m.end({ restore: false })).inputsDuring).toBe(0)
	})

	it('releases the lease file only while its token is the one given', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'namzu-lease-'))
		const file = join(dir, 'screen.lease')
		const m = monitor(new FakeHelper())
		writeFileSync(file, JSON.stringify({ token: 'mine' }))
		await m.release({ leasePath: file, token: 'other' })
		expect(existsSync(file)).toBe(true)
		await m.release({ leasePath: file, token: 'mine' })
		expect(existsSync(file)).toBe(false)
		// No file at all is not an error.
		await expect(m.release({ leasePath: file, token: 'mine' })).resolves.toBeUndefined()
	})

	it('never asks for what a key was: no request carries one', async () => {
		const fake = new FakeHelper()
		const m = monitor(fake)
		await m.start()
		await m.state()
		await m.begin({ leasePath: 'p', token: 't' })
		await m.end({ restore: false })
		for (const r of fake.requests) expect(Object.keys(r)).not.toContain('keys')
		expect(fake.ops().filter((o) => o.startsWith('monitor.') || o.startsWith('lease.'))).toEqual([
			'monitor.start',
			'monitor.poll',
			'lease.begin',
			'monitor.poll',
			'lease.end',
		])
	})
})

describe('NativePresence', () => {
	it('shows the overlay for an action: the window by handle, the kind and the point', async () => {
		const fake = new FakeHelper()
		const p = new NativePresence({ executable: 'namzu-native.exe', spawnHelper: () => fake })
		p.mark({ hwnd: 0x10a2c, kind: 'click', at: { x: 640.4, y: 480.6 } })
		await flush()
		expect(fake.last('presence.act')).toEqual({
			id: expect.any(Number),
			op: 'presence.act',
			windowId: 'w:0000000000010a2c',
			kind: 'click',
			at: { x: 640, y: 481 },
		})
		p.mark({ hwnd: 0x10a2c, kind: 'type' })
		await flush()
		expect(fake.last('presence.act').at).toBeUndefined()
	})

	it('hides only a helper that is running', async () => {
		const fake = new FakeHelper()
		const p = new NativePresence({ executable: 'namzu-native.exe', spawnHelper: () => fake })
		p.hide()
		await flush()
		expect(fake.requests).toEqual([])
		p.mark({ hwnd: 1, kind: 'move', at: { x: 1, y: 2 } })
		await flush()
		p.hide()
		await flush()
		expect(fake.ops()).toContain('presence.hide')
	})

	it('does not fail an action when the helper refuses or is missing', async () => {
		const fake = new FakeHelper()
		fake.answers['presence.act'] = { ok: false, code: 'not_found', message: 'no such window' }
		const p = new NativePresence({ executable: 'namzu-native.exe', spawnHelper: () => fake })
		expect(() => p.mark({ hwnd: 9, kind: 'click' })).not.toThrow()
		await flush()
		const none = new NativePresence({
			executable: 'x',
			spawnHelper: () => {
				throw new Error('no such file')
			},
		})
		expect(() => none.mark({ hwnd: 9, kind: 'click' })).not.toThrow()
		await flush()
	})

	it('ends the helper on release', async () => {
		const fake = new FakeHelper()
		const p = new NativePresence({ executable: 'namzu-native.exe', spawnHelper: () => fake })
		p.mark({ hwnd: 1, kind: 'click' })
		await flush()
		p.release()
		expect(fake.killed).toBe(true)
	})
})

describe('NativePresence, the screen-edge glow', () => {
	/** A heartbeat the test turns by hand. */
	function beating() {
		const beats: (() => void)[] = []
		let cleared = 0
		return {
			beats,
			get cleared() {
				return cleared
			},
			setInterval: (fn: () => void) => {
				beats.push(fn)
				return beats.length
			},
			clearInterval: () => {
				cleared++
			},
		}
	}

	it('turns the glow on once for a run, beats while it lasts, and turns it off', async () => {
		const fake = new FakeHelper()
		const clock = beating()
		const p = new NativePresence({
			executable: 'namzu-native.exe',
			spawnHelper: () => fake,
			...clock,
		})
		p.screenSignal.on(false)
		p.screenSignal.on(false)
		await flush()
		expect(fake.requests.filter((r) => r.op === 'presence.glow_on')).toHaveLength(2)
		expect(fake.last('presence.glow_on').dim).toBeUndefined()
		// One schedule, not one per call.
		expect(clock.beats).toHaveLength(1)
		clock.beats[0]?.()
		await flush()
		expect(fake.ops().filter((o) => o === 'presence.heartbeat')).toHaveLength(1)
		p.screenSignal.on(true)
		await flush()
		expect(fake.last('presence.glow_on').dim).toBe(true)
		p.screenSignal.off()
		await flush()
		expect(fake.ops().at(-1)).toBe('presence.glow_off')
		expect(clock.cleared).toBe(1)
	})

	it('asks for the glow again when the helper was started anew', async () => {
		const fake = new FakeHelper()
		const clock = beating()
		const p = new NativePresence({
			executable: 'namzu-native.exe',
			spawnHelper: () => fake,
			...clock,
		})
		p.screenSignal.on(false)
		await flush()
		const before = fake.requests.filter((r) => r.op === 'presence.glow_on').length
		// A helper that ended and came back has no glow: the next beat asks again, not for a heartbeat.
		;(p as unknown as { glowEpoch: number }).glowEpoch = -5
		clock.beats[0]?.()
		await flush()
		expect(fake.requests.filter((r) => r.op === 'presence.glow_on').length).toBe(before + 1)
	})

	it('does not start a helper only to turn the glow off, and never throws', async () => {
		const fake = new FakeHelper()
		const clock = beating()
		const p = new NativePresence({
			executable: 'namzu-native.exe',
			spawnHelper: () => fake,
			...clock,
		})
		p.screenSignal.off()
		await flush()
		expect(fake.requests).toEqual([])
		const none = new NativePresence({
			executable: 'x',
			spawnHelper: () => {
				throw new Error('no such file')
			},
			...clock,
		})
		expect(() => none.screenSignal.on(false)).not.toThrow()
		await flush()
	})

	it('stops beating when the helper is let go', async () => {
		const fake = new FakeHelper()
		const clock = beating()
		const p = new NativePresence({
			executable: 'namzu-native.exe',
			spawnHelper: () => fake,
			...clock,
		})
		p.screenSignal.on(false)
		await flush()
		p.release()
		expect(clock.cleared).toBe(1)
	})
})

describe('choosing the helper', () => {
	it('uses the native overlay when the helper is named, and PowerShell when it is not', () => {
		const env = { NAMZU_NATIVE_HELPER: 'C:\\n\\namzu-native.exe' }
		expect(createWindowsPresence({ env, platform: 'win32' })).toBeInstanceOf(NativePresence)
		expect(createWindowsPresence({ env: {}, platform: 'win32' })).toBeInstanceOf(WindowsPresence)
		expect(createWindowsPresence({ env: {}, platform: 'win32', helper: 'x.exe' })).toBeInstanceOf(
			NativePresence,
		)
	})

	it('has no overlay for a helper on a machine that cannot run it', () => {
		const wslProbes = { exists: () => false, readFile: () => undefined } as never
		expect(
			createWindowsPresence({ env: { NAMZU_NATIVE_HELPER: 'x' }, platform: 'linux', wslProbes }),
		).toBeUndefined()
		expect(
			createWindowsForegroundLadder({
				env: { NAMZU_NATIVE_HELPER: 'x' },
				platform: 'linux',
				wslProbes,
			}),
		).toBeUndefined()
	})

	it('builds the ladder on the native monitor when the helper is named', () => {
		const ladder = createWindowsForegroundLadder({
			env: { NAMZU_NATIVE_HELPER: 'C:\\n\\namzu-native.exe' },
			platform: 'win32',
		})
		expect(ladder).toBeInstanceOf(ForegroundLadder)
	})

	it('starts no process of its own: the helper process is the only one', () => {
		for (const rel of ['../native/presence.ts', '../native/foreground-monitor.ts']) {
			const text = readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
			expect(text).not.toMatch(/child_process|spawn\(|EncodedCommand|Invoke-Expression/)
		}
	})
})
