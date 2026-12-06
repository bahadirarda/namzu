import type { ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runStage, stageCapMs } from './update-stage.js'

class FakeChild extends EventEmitter {
	pid = 4242
	killed = false
	kill() {
		this.killed = true
		return true
	}
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function setup() {
	const child = new FakeChild()
	const spawned: { file: string; args: string[] }[] = []
	const lowered: number[] = []
	const deps = {
		spawn: (file: string, args: string[]) => {
			spawned.push({ file, args })
			return child as unknown as ChildProcess
		},
		lower: (pid: number) => lowered.push(pid),
	}
	return { child, spawned, lowered, deps }
}

describe('runStage', () => {
	it('runs the installer as --stage /S at a lower priority and reports success on exit 0', async () => {
		const { child, spawned, lowered, deps } = setup()
		const done = runStage('C:\\cache\\Setup.exe', deps)
		expect(spawned).toEqual([{ file: 'C:\\cache\\Setup.exe', args: ['--stage', '/S'] }])
		expect(lowered).toEqual([4242])
		child.emit('exit', 0)
		await expect(done).resolves.toEqual({ ok: true, code: 0 })
	})

	it('reports a non-zero exit as not staged', async () => {
		const { child, deps } = setup()
		const done = runStage('Setup.exe', deps)
		child.emit('exit', 2)
		await expect(done).resolves.toEqual({ ok: false, reason: 'exit', code: 2 })
	})

	it('stops the installer after the cap and reports a timeout', async () => {
		const { child, deps } = setup()
		const done = runStage('Setup.exe', deps)
		await vi.advanceTimersByTimeAsync(stageCapMs)
		expect(child.killed).toBe(true)
		await expect(done).resolves.toEqual({ ok: false, reason: 'timeout' })
	})

	it('reports a spawn error and survives a priority that cannot be lowered', async () => {
		const { child, deps } = setup()
		const done = runStage('Setup.exe', {
			...deps,
			lower: () => {
				throw new Error('denied')
			},
		})
		child.emit('error', new Error('ENOENT'))
		await expect(done).resolves.toEqual({ ok: false, reason: 'spawn' })
		const thrown = await runStage('Setup.exe', {
			spawn: () => {
				throw new Error('boom')
			},
		})
		expect(thrown).toEqual({ ok: false, reason: 'spawn' })
	})
})
