import { describe, expect, it, vi } from 'vitest'
import { SubprocessComputerUseHost } from '../SubprocessComputerUseHost.js'
import type { Adapter } from '../adapters/types.js'
import { FOREGROUND_NEVER_TEXT, type ForegroundPolicy } from '../foreground/types.js'
import { FakeClock, FakeMonitor, baseState, makeLadder } from './foreground-fakes.js'

const SUBJECT = { app: 'Editor', exe: 'editor.exe', pid: 77 }

function adapterFor(
	displayServer: 'win32' | 'x11',
	calls: string[] = [],
): Adapter & { calls: string[] } {
	return {
		calls,
		capabilities: {
			displayServer,
			screenshot: true,
			mouse: true,
			keyboard: true,
			cursorPosition: true,
			clipboard: false,
			windowCapture: true,
		},
		getDisplayGeometry: async () => ({ width: 1, height: 1, scaleFactor: 1 }),
		execute: async (action) => {
			calls.push(`execute:${action.type}`)
			return { type: 'ok' }
		},
		executeWindow: async (_id, action) => {
			calls.push(`window:${action.type}`)
			return { delivery: 'delivered', retrySafety: 'safe' } as never
		},
		focusWindow: async () => {
			calls.push('focus')
			return { ok: true, focusedId: '1' }
		},
	} as Adapter & { calls: string[] }
}

describe('computerUse.foreground in the ladder', () => {
	it('never: refuses before the helper starts, the lease is taken or anything is raised', async () => {
		const { ladder, monitor, fs } = makeLadder({ policy: () => 'never' })
		const burst = vi.fn(async () => 'sent')
		const outcome = await ladder.run({ subject: SUBJECT, sendsInput: true }, burst)
		expect(outcome).toEqual({
			kind: 'blocked',
			block: { code: 'refused_by_setting', detail: FOREGROUND_NEVER_TEXT },
		})
		expect(burst).not.toHaveBeenCalled()
		expect(monitor.started).toBe(0)
		expect(monitor.calls).toEqual([])
		expect(monitor.begins).toEqual([])
		expect(fs.files.size).toBe(0)
	})

	it('never: refuses even when the user is idle and an approver would say yes', async () => {
		const approve = vi.fn(async () => 'allow' as const)
		const { ladder } = makeLadder({ policy: () => 'never', approve })
		const outcome = await ladder.run({ subject: SUBJECT }, async () => 1)
		expect(outcome.kind).toBe('blocked')
		expect(approve).not.toHaveBeenCalled()
	})

	it('reads the setting at every burst: a change applies at once, both ways', async () => {
		let policy: ForegroundPolicy = 'ask'
		const { ladder } = makeLadder({ policy: () => policy })
		expect((await ladder.run({ subject: SUBJECT }, async () => 1)).kind).toBe('ran')
		policy = 'never'
		expect(await ladder.run({ subject: SUBJECT }, async () => 1)).toMatchObject({
			kind: 'blocked',
			block: { code: 'refused_by_setting' },
		})
		policy = 'ask'
		expect((await ladder.run({ subject: SUBJECT }, async () => 1)).kind).toBe('ran')
	})

	it('ask and no setting at all behave as before: the user is asked once after the wait', async () => {
		for (const policy of [undefined, () => 'ask' as const]) {
			const clock = new FakeClock()
			const start = clock.time
			const monitor = new FakeMonitor()
			monitor.state_ = () => ({ ...baseState, userIdleMs: clock.time - start > 20_000 ? 600 : 0 })
			const approve = vi.fn(async () => 'allow' as const)
			const { ladder } = makeLadder({
				monitor,
				clock,
				approve,
				...(policy ? { policy } : {}),
			})
			expect((await ladder.run({ subject: SUBJECT }, async () => 1)).kind).toBe('ran')
			expect(approve).toHaveBeenCalledTimes(1)
		}
	})

	it('allow: waits for the same still moment but never asks', async () => {
		const clock = new FakeClock()
		const start = clock.time
		const monitor = new FakeMonitor()
		monitor.state_ = () => ({ ...baseState, userIdleMs: clock.time - start > 20_000 ? 600 : 0 })
		const approve = vi.fn(async () => 'deny' as const)
		const { ladder } = makeLadder({ monitor, clock, approve, policy: () => 'allow' })
		expect((await ladder.run({ subject: SUBJECT }, async () => 1)).kind).toBe('ran')
		expect(approve).not.toHaveBeenCalled()
		expect(clock.time - start).toBeGreaterThanOrEqual(15_000)
	})

	it('allow: a person who never pauses still gets the bounded wait, then a block', async () => {
		const monitor = new FakeMonitor()
		monitor.state_ = () => ({ ...baseState, userIdleMs: 0 })
		const approve = vi.fn(async () => 'allow' as const)
		const { ladder } = makeLadder({ monitor, approve, policy: () => 'allow' })
		const outcome = await ladder.run({ subject: SUBJECT }, async () => 1)
		expect(outcome).toMatchObject({ kind: 'blocked', block: { code: 'user_active' } })
		expect(approve).not.toHaveBeenCalled()
	})
})

describe('computerUse.foreground in the host', () => {
	it('never: a display click, typing or key is not sent and says why', async () => {
		const adapter = adapterFor('win32')
		const host = new SubprocessComputerUseHost({
			adapter,
			foreground: { policy: () => 'never' },
		})
		for (const action of [
			{ type: 'mouse_click', at: { x: 1, y: 1 }, button: 'left' },
			{ type: 'type_text', text: 'hi' },
			{ type: 'key', keys: 'ctrl+s' },
			{ type: 'mouse_move', to: { x: 2, y: 2 } },
		] as const) {
			await expect(host.execute(action)).resolves.toEqual({
				type: 'ok',
				delivery: 'not_delivered',
				retrySafety: 'safe',
				detail: FOREGROUND_NEVER_TEXT,
			})
		}
		expect(adapter.calls).toEqual([])
	})

	it('never: looking still works, and so does asking for the cursor', async () => {
		const adapter = adapterFor('win32')
		const host = new SubprocessComputerUseHost({ adapter, foreground: { policy: () => 'never' } })
		await host.execute({ type: 'screenshot' })
		await host.execute({ type: 'cursor_position' })
		expect(adapter.calls).toEqual(['execute:screenshot', 'execute:cursor_position'])
	})

	it('never: bringing a window to the front is refused, nothing is raised', async () => {
		const adapter = adapterFor('win32')
		const host = new SubprocessComputerUseHost({ adapter, foreground: { policy: () => 'never' } })
		await expect(host.focusWindow('1')).resolves.toMatchObject({
			ok: false,
			delivery: 'not_delivered',
			retrySafety: 'safe',
			detail: FOREGROUND_NEVER_TEXT,
		})
		expect(adapter.calls).toEqual([])
	})

	it('never on Windows: window input still goes to the background route', async () => {
		const adapter = adapterFor('win32')
		const host = new SubprocessComputerUseHost({ adapter, foreground: { policy: () => 'never' } })
		await host.executeWindow('c1', { type: 'mouse_click', at: { x: 1, y: 1 }, button: 'left' })
		expect(adapter.calls).toEqual(['window:mouse_click'])
	})

	it('never: an explicit foreground request for a window is refused before the adapter, with no ladder built', async () => {
		const adapter = adapterFor('win32')
		const host = new SubprocessComputerUseHost({ adapter, foreground: { policy: () => 'never' } })
		const result = await host.executeWindow('c1', {
			type: 'type_text',
			text: 'x',
			delivery_mode: 'foreground',
		})
		expect(result).toEqual({
			delivery: 'not_delivered',
			retrySafety: 'safe',
			detail: FOREGROUND_NEVER_TEXT,
		})
		expect(adapter.calls).toEqual([])
	})

	it('never on Linux, which has only real input: window input is refused too', async () => {
		const adapter = adapterFor('x11')
		const host = new SubprocessComputerUseHost({
			adapter,
			env: { DISPLAY: ':0' },
			platform: 'linux',
			foreground: { policy: () => 'never' },
		})
		await host.initialize()
		const result = await host.executeWindow('c1', { type: 'type_text', text: 'x' })
		expect(result).toEqual({
			delivery: 'not_delivered',
			retrySafety: 'safe',
			detail: FOREGROUND_NEVER_TEXT,
		})
		expect(adapter.calls).toEqual([])
	})

	it('ask and allow leave every action alone', async () => {
		for (const policy of ['ask', 'allow'] as const) {
			const adapter = adapterFor('win32')
			const host = new SubprocessComputerUseHost({ adapter, foreground: { policy: () => policy } })
			await host.execute({ type: 'type_text', text: 'hi' })
			await host.focusWindow('1')
			expect(adapter.calls).toEqual(['execute:type_text', 'focus'])
		}
	})

	it('reads the setting at every call', async () => {
		let policy: ForegroundPolicy = 'ask'
		const adapter = adapterFor('win32')
		const host = new SubprocessComputerUseHost({ adapter, foreground: { policy: () => policy } })
		await host.execute({ type: 'key', keys: 'a' })
		policy = 'never'
		await host.execute({ type: 'key', keys: 'b' })
		policy = 'ask'
		await host.execute({ type: 'key', keys: 'c' })
		expect(adapter.calls).toEqual(['execute:key', 'execute:key'])
	})
})
