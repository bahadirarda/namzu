import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
	BackgroundJobLimitError,
	BackgroundJobRegistry,
	bindOwner,
} from '../../../runtime/jobs/registry.js'
import { TurnCancelled } from '../../../types/session/cancel-cause.js'
import type { ToolContext } from '../../../types/tool/index.js'
import {
	BashTool,
	DISABLE_BACKGROUND_TASKS_ENV,
	FOREGROUND_HANDOFF_AFTER_MS,
	execHostShell,
	handedOffMessage,
} from '../bash.js'
import { BROAD_SEARCH_NOTE } from '../search-root-note.js'

const { startSpawn, stopTree } = vi.hoisted(() => ({
	startSpawn: vi.fn(),
	stopTree: vi.fn(),
}))

vi.mock('node:child_process', async (importOriginal) => {
	const actual = await importOriginal<typeof import('node:child_process')>()
	return { ...actual, spawn: startSpawn }
})
vi.mock('../../../process/kill-tree.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('../../../process/kill-tree.js')>()),
	killTree: stopTree,
}))

// Set on the machine, this switches handing over off and these cases would test something else.
beforeEach(() => {
	vi.stubEnv(DISABLE_BACKGROUND_TASKS_ENV, '0')
})

afterEach(() => {
	startSpawn.mockReset()
	stopTree.mockReset()
	vi.unstubAllEnvs()
	vi.useRealTimers()
})

/** A live child that stays pending until the test ends it. */
function runningCommand() {
	const stdout = new PassThrough()
	const stderr = new PassThrough()
	const child = Object.assign(new EventEmitter(), {
		pid: 2_147_483_000 as number | undefined,
		stdout,
		stderr,
	})
	startSpawn.mockReturnValue(child)
	return {
		stdout,
		stderr,
		finish: (code: number | null = 0) => {
			stdout.end()
			stderr.end()
			child.emit('close', code, null)
		},
	}
}

function turn(registry?: BackgroundJobRegistry, extra: Partial<ToolContext> = {}): ToolContext {
	return {
		workingDirectory: '/workspace',
		...(registry
			? {
					backgroundJobs: bindOwner(registry, 'turn-1', {
						workingDirectory: '/workspace',
					}),
				}
			: {}),
		...extra,
	} as ToolContext
}

describe('a running foreground command the person hands to the background', () => {
	it('keeps the note on a search from the top of a disk, which no later result can add', async () => {
		vi.useFakeTimers()
		const registry = new BackgroundJobRegistry()
		const child = runningCommand()
		const pending = BashTool.execute(
			{ command: 'find / -name x', timeout: 600_000 },
			turn(registry),
		)
		vi.advanceTimersByTime(FOREGROUND_HANDOFF_AFTER_MS)
		registry.backgroundForeground('turn-1', 'user')

		const result = await pending

		expect(result.data).toMatchObject({ background: true })
		expect(result.output).toContain(BROAD_SEARCH_NOTE)
		child.finish(0)
	})

	it('is offered only once it has run for two seconds', async () => {
		vi.useFakeTimers()
		const registry = new BackgroundJobRegistry()
		const child = runningCommand()
		const pending = BashTool.execute({ command: 'make all', timeout: 600_000 }, turn(registry))

		vi.advanceTimersByTime(FOREGROUND_HANDOFF_AFTER_MS - 1)
		expect(registry.foregroundCommands('turn-1')).toHaveLength(0)
		expect(registry.backgroundForeground('turn-1', 'user')).toBe(0)

		vi.advanceTimersByTime(1)
		expect(registry.foregroundCommands('turn-1')).toMatchObject([{ command: 'make all' }])

		child.finish(0)
		await pending
		// A finished call withdraws its offer.
		expect(registry.foregroundCommands('turn-1')).toHaveLength(0)
	})

	it('keeps running as a job when the person asks, and the call says so', async () => {
		vi.useFakeTimers()
		const registry = new BackgroundJobRegistry()
		const child = runningCommand()
		const changes: string[] = []
		registry.onForegroundChange((owner) => changes.push(owner))
		const pending = BashTool.execute({ command: 'make all', timeout: 600_000 }, turn(registry))
		child.stdout.write('compiling a\n')
		vi.advanceTimersByTime(FOREGROUND_HANDOFF_AFTER_MS)
		expect(changes).toEqual(['turn-1'])

		expect(registry.backgroundForeground('turn-1', 'user')).toBe(1)
		const result = await pending

		const [job] = registry.list('turn-1')
		expect(job).toMatchObject({ command: 'make all', status: 'running' })
		expect(result.success).toBe(true)
		expect(result.output).toContain('compiling a')
		expect(result.output).not.toContain('STDOUT:')
		expect(result.output).toContain(handedOffMessage(job?.id ?? '', 'user'))
		expect(result.data).toMatchObject({
			jobId: job?.id,
			background: true,
			movedToBackground: true,
			backgroundedBy: 'user',
		})
		expect(result.data).not.toHaveProperty('timedOut')
		expect(result.facts).toMatchObject({ kind: 'command', background: true, continued: true })
		expect(stopTree).not.toHaveBeenCalled()
		// Taken over: the offer is gone and the owner is told once more.
		expect(registry.foregroundCommands('turn-1')).toHaveLength(0)
		expect(changes).toEqual(['turn-1', 'turn-1'])

		const ended = registry.waitForExit(job?.id ?? '')
		child.finish(0)
		await expect(ended).resolves.toMatchObject({ status: 'exited', exitCode: 0 })
	})

	it('says a message from the person is why, when that is why', async () => {
		vi.useFakeTimers()
		const registry = new BackgroundJobRegistry()
		const child = runningCommand()
		const pending = BashTool.execute({ command: 'make all', timeout: 600_000 }, turn(registry))
		vi.advanceTimersByTime(FOREGROUND_HANDOFF_AFTER_MS)
		registry.backgroundForeground('turn-1', 'message')
		const result = await pending
		const [job] = registry.list('turn-1')
		expect(result.output).toContain(handedOffMessage(job?.id ?? '', 'message'))
		expect(result.output).toContain('a message from the person')
		expect(result.data).toMatchObject({ backgroundedBy: 'message' })
		child.finish(0)
	})

	it('also moves a command that only waits, which the deadline would still stop', async () => {
		vi.useFakeTimers()
		const registry = new BackgroundJobRegistry()
		const child = runningCommand()
		const pending = BashTool.execute(
			{ command: 'sleep 20 && echo done', timeout: 600_000 },
			turn(registry),
		)
		vi.advanceTimersByTime(FOREGROUND_HANDOFF_AFTER_MS)
		expect(registry.backgroundForeground('turn-1', 'user')).toBe(1)
		await pending
		expect(registry.list('turn-1')).toHaveLength(1)
		child.finish(0)
	})

	it('offers nothing to another owner', async () => {
		vi.useFakeTimers()
		const registry = new BackgroundJobRegistry()
		const child = runningCommand()
		const pending = BashTool.execute({ command: 'make all', timeout: 600_000 }, turn(registry))
		vi.advanceTimersByTime(FOREGROUND_HANDOFF_AFTER_MS)
		expect(registry.foregroundCommands('turn-2')).toHaveLength(0)
		expect(registry.backgroundForeground('turn-2', 'user')).toBe(0)
		child.finish(0)
		await pending
	})

	it('is not offered when background jobs are switched off', async () => {
		vi.stubEnv(DISABLE_BACKGROUND_TASKS_ENV, '1')
		vi.useFakeTimers()
		const registry = new BackgroundJobRegistry()
		const child = runningCommand()
		const pending = BashTool.execute({ command: 'make all', timeout: 600_000 }, turn(registry))
		vi.advanceTimersByTime(FOREGROUND_HANDOFF_AFTER_MS)
		expect(registry.foregroundCommands('turn-1')).toHaveLength(0)
		child.finish(0)
		await pending
	})

	it('is taken even when the owner is at its job limit, which still refuses a new job', async () => {
		vi.useFakeTimers()
		const registry = new BackgroundJobRegistry({ maxJobsPerOwner: 1 })
		const another = () =>
			registry.start({
				owner: 'turn-1',
				command: 'server',
				workingDirectory: '/workspace',
				spawn: () => ({
					child: Object.assign(new EventEmitter(), {
						pid: 2_147_483_000,
						stdout: new PassThrough(),
						stderr: new PassThrough(),
					}) as never,
				}),
			})
		another()
		const child = runningCommand()
		const pending = BashTool.execute({ command: 'make all', timeout: 600_000 }, turn(registry))
		vi.advanceTimersByTime(FOREGROUND_HANDOFF_AFTER_MS)
		expect(registry.backgroundForeground('turn-1', 'user')).toBe(1)
		const result = await pending
		expect(result.success).toBe(true)
		expect(result.data).toMatchObject({ movedToBackground: true })
		expect(stopTree).not.toHaveBeenCalled()
		expect(registry.list('turn-1').map((job) => [job.command, job.status])).toEqual([
			['server', 'running'],
			['make all', 'running'],
		])
		expect(another).toThrow(BackgroundJobLimitError)
		child.finish(0)
	})
})

describe('an interrupt while a foreground command runs', () => {
	/** An abort that ends the turn so a waiting message can go first, not a Stop. */
	const madeWay = () => new TurnCancelled('user', { keepCommands: true })

	it('stops the command when the person stopped the reply', async () => {
		vi.useFakeTimers()
		const registry = new BackgroundJobRegistry()
		const child = runningCommand()
		const abort = new AbortController()
		const pending = BashTool.execute(
			{ command: 'make all', timeout: 600_000 },
			turn(registry, { abortSignal: abort.signal }),
		).catch((err: unknown) => err)
		vi.advanceTimersByTime(FOREGROUND_HANDOFF_AFTER_MS)
		abort.abort(new TurnCancelled('user'))
		expect(stopTree).toHaveBeenCalledWith(expect.anything(), 'SIGTERM')
		child.finish(null)
		await pending
		expect(registry.list('turn-1')).toHaveLength(0)
	})

	it('moves the command to the background when the reply ends for a waiting message', async () => {
		vi.useFakeTimers()
		const registry = new BackgroundJobRegistry()
		const child = runningCommand()
		const abort = new AbortController()
		const pending = BashTool.execute(
			{ command: 'make all', timeout: 600_000 },
			turn(registry, { abortSignal: abort.signal }),
		)
		child.stdout.write('compiling a\n')
		abort.abort(madeWay())
		const result = await pending
		const [job] = registry.list('turn-1')
		expect(job).toMatchObject({ command: 'make all', status: 'running' })
		expect(result.output).toContain(handedOffMessage(job?.id ?? '', 'message'))
		expect(result.data).toMatchObject({ backgroundedBy: 'message', movedToBackground: true })
		expect(stopTree).not.toHaveBeenCalled()
		child.finish(0)
	})

	it('moves a command that has run for under two seconds as well', async () => {
		vi.useFakeTimers()
		const registry = new BackgroundJobRegistry()
		const child = runningCommand()
		const abort = new AbortController()
		const pending = BashTool.execute(
			{ command: 'sleep 5 && make', timeout: 600_000 },
			turn(registry, { abortSignal: abort.signal }),
		)
		abort.abort(madeWay())
		await pending
		expect(registry.list('turn-1')).toHaveLength(1)
		child.finish(0)
	})

	it('still hands a stopped command over for a caller of execHostShell that asks', async () => {
		const child = runningCommand()
		const abort = new AbortController()
		const adopt = vi.fn(() => 'job-1')
		const pending = execHostShell('make all', {
			cwd: '/workspace',
			env: {},
			maxBuffer: 1024,
			signal: abort.signal,
			adopt,
			adoptOnInterrupt: true,
		})
		abort.abort(new TurnCancelled('user'))
		await expect(pending).resolves.toMatchObject({ backgroundedJobId: 'job-1' })
		expect(adopt).toHaveBeenCalledOnce()
		expect(stopTree).not.toHaveBeenCalled()
		child.finish(0)
	})

	it('still stops the command when a parent or a budget ended the turn', async () => {
		for (const cause of ['parent', 'budget', 'hook'] as const) {
			startSpawn.mockReset()
			stopTree.mockReset()
			vi.useFakeTimers()
			const registry = new BackgroundJobRegistry()
			const child = runningCommand()
			const abort = new AbortController()
			const pending = BashTool.execute(
				{ command: 'make all', timeout: 600_000 },
				turn(registry, { abortSignal: abort.signal }),
			).catch((err: unknown) => err)
			abort.abort(new TurnCancelled(cause))
			expect(stopTree).toHaveBeenCalledWith(expect.anything(), 'SIGTERM')
			child.finish(null)
			await pending
			expect(registry.list('turn-1')).toHaveLength(0)
		}
	})

	it('still stops the command when nothing can hold a job', async () => {
		vi.useFakeTimers()
		const child = runningCommand()
		const abort = new AbortController()
		const pending = BashTool.execute(
			{ command: 'make all', timeout: 600_000 },
			turn(undefined, { abortSignal: abort.signal }),
		).catch((err: unknown) => err)
		abort.abort(madeWay())
		expect(stopTree).toHaveBeenCalledWith(expect.anything(), 'SIGTERM')
		child.finish(null)
		await pending
	})

	it('still stops the command when background jobs are switched off', async () => {
		vi.stubEnv(DISABLE_BACKGROUND_TASKS_ENV, '1')
		vi.useFakeTimers()
		const registry = new BackgroundJobRegistry()
		const child = runningCommand()
		const abort = new AbortController()
		const pending = BashTool.execute(
			{ command: 'make all', timeout: 600_000 },
			turn(registry, { abortSignal: abort.signal }),
		).catch((err: unknown) => err)
		abort.abort(madeWay())
		expect(stopTree).toHaveBeenCalledWith(expect.anything(), 'SIGTERM')
		child.finish(null)
		await pending
		expect(registry.list('turn-1')).toHaveLength(0)
	})
})
