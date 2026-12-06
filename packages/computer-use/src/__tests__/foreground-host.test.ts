import { describe, expect, it } from 'vitest'
import { SubprocessComputerUseHost } from '../SubprocessComputerUseHost.js'
import type { Adapter } from '../adapters/types.js'
import { ComputerUseStoppedError } from '../errors.js'
import { STOPPED_TEXT } from '../foreground/ladder.js'
import { FakeMonitor, baseState, makeLadder } from './foreground-fakes.js'

const adapter: Adapter = {
	capabilities: {
		displayServer: 'win32',
		screenshot: true,
		mouse: true,
		keyboard: true,
		cursorPosition: true,
		clipboard: false,
	},
	getDisplayGeometry: async () => ({ width: 1, height: 1, scaleFactor: 1 }),
	execute: async () => ({ type: 'ok' }),
}

describe('the host and the Escape stop', () => {
	it('fails every call with the same fixed message after Escape, until the next turn', async () => {
		const monitor = new FakeMonitor()
		const { ladder } = makeLadder({ monitor })
		const host = new SubprocessComputerUseHost({
			adapter,
			foreground: { ladder },
		})
		host.beginTurn('t1')
		monitor.during = { inputs: 1, escapes: 1 }
		await ladder.run({ subject: { app: 'x' } }, async () => 1)
		monitor.during = { inputs: 0, escapes: 0 }
		await expect(host.execute({ type: 'screenshot' })).rejects.toBeInstanceOf(
			ComputerUseStoppedError,
		)
		await expect(host.getDisplayGeometry()).rejects.toThrow(STOPPED_TEXT)
		host.beginTurn('t1')
		await expect(host.execute({ type: 'screenshot' })).rejects.toThrow(STOPPED_TEXT)
		host.beginTurn('t2')
		await expect(host.execute({ type: 'screenshot' })).resolves.toEqual({
			type: 'ok',
		})
	})

	it('releases the input monitor when the turn ends', async () => {
		const monitor = new FakeMonitor()
		const { ladder } = makeLadder({ monitor })
		const host = new SubprocessComputerUseHost({
			adapter,
			foreground: { ladder },
		})
		await ladder.run({ subject: { app: 'x' } }, async () => 1)
		await host.endTurn()
		expect(monitor.disposed).toBe(1)
	})

	it('answers every kind of call with the Escape words for the rest of the turn', async () => {
		const monitor = new FakeMonitor()
		const { ladder } = makeLadder({ monitor })
		const wide: Adapter = {
			...adapter,
			listWindows: async () => [],
			focusWindow: async () => ({ ok: true, focusedId: '0x1' }),
			captureWindow: async () => {
				throw new Error('not reached')
			},
			executeWindow: async () => undefined,
			captureRegion: async () => {
				throw new Error('not reached')
			},
			uiSnapshot: async () => {
				throw new Error('not reached')
			},
			uiAct: async () => ({ ok: true, delivery: 'delivered_verified', retrySafety: 'safe' }),
		}
		const host = new SubprocessComputerUseHost({ adapter: wide, foreground: { ladder } })
		host.beginTurn('t1')
		monitor.during = { inputs: 1, escapes: 1 }
		await ladder.run({ subject: { app: 'x' } }, async () => 1)
		monitor.during = { inputs: 0, escapes: 0 }
		const calls: (() => Promise<unknown>)[] = [
			() => host.listWindows(),
			() => host.focusWindow('0x1'),
			() => host.captureWindow('0x1'),
			() => host.executeWindow('c', { type: 'key', keys: 'TAB' }),
			() => host.captureRegion({ x: 0, y: 0, width: 1, height: 1 }),
			() => host.uiSnapshot('0x1'),
			() => host.uiAct('e1', 'invoke'),
			() => host.execute({ type: 'screenshot' }),
		]
		for (const call of calls) await expect(call()).rejects.toThrow(STOPPED_TEXT)
	})

	it("shows why it is paused, and resumes on the person's word", async () => {
		const monitor = new FakeMonitor()
		monitor.state_ = () => ({
			...baseState,
			userIdleMs: 100,
			foreground: { hwnd: '0x20', pid: 20, exe: 'chat.exe', elevated: false },
		})
		const { ladder } = makeLadder({ monitor })
		const host = new SubprocessComputerUseHost({
			adapter,
			foreground: { ladder },
		})
		expect(host.paused).toBeUndefined()
		await ladder.quietFor({ hwnd: '0x20', app: 'Chat' })
		expect(host.paused).toMatchObject({ app: 'Chat' })
		expect(host.resume()).toBe(true)
		expect(host.paused).toBeUndefined()
	})
})
