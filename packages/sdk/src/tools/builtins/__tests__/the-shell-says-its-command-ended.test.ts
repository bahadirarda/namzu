import { EventEmitter } from 'node:events'
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../../__fixtures__/temp-dir.js'
import type { TerminalCommand, TerminalCommandExit } from '../../../types/job/index.js'
import type { Sandbox } from '../../../types/sandbox/index.js'
import type { ToolContext } from '../../../types/tool/index.js'
import {
	type PowerShellShell,
	decodePowerShellArgs,
	findPowerShells,
	setHostPowerShellsForTesting,
} from '../../powershell-shell.js'
import { forgetCarriedDirectories } from '../bash-cwd.js'
import { BashTool, DISABLE_BACKGROUND_TASKS_ENV } from '../bash.js'
import { PowerShellTool } from '../powershell.js'

/**
 * A shell call that ends says so on its progress channel, with whether it failed, so a host
 * drawing the running command can end its row before the reply is over. Every way of running
 * one says it: on this machine, in a sandbox, through PowerShell and in a terminal.
 */

const { startSpawn } = vi.hoisted(() => ({ startSpawn: vi.fn() }))
vi.mock('node:child_process', async (importOriginal) => ({
	...(await importOriginal<typeof import('node:child_process')>()),
	spawn: startSpawn,
}))
vi.mock('../../../process/kill-tree.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('../../../process/kill-tree.js')>()),
	killTree: vi.fn(),
}))

const PWSH = '/opt/microsoft/powershell/7/pwsh'
const pwsh = findPowerShells({
	platform: 'linux',
	env: { PATH: '' },
	cwd: '/work',
	isExecutable: (path) => path === PWSH,
})[0] as PowerShellShell

let folder: string
beforeEach(() => {
	folder = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-ended-')))
	setHostPowerShellsForTesting([pwsh], true)
	vi.stubEnv(DISABLE_BACKGROUND_TASKS_ENV, '0')
})
afterEach(() => {
	startSpawn.mockReset()
	setHostPowerShellsForTesting(undefined)
	forgetCarriedDirectories()
	vi.unstubAllEnvs()
	removeTempDir(folder)
})

/** A child process that ends when the test says so. */
function child() {
	const stdout = new PassThrough()
	const stderr = new PassThrough()
	const emitter = Object.assign(new EventEmitter(), {
		pid: 2_147_483_000 as number | undefined,
		stdout,
		stderr,
		stdin: null,
		exitCode: null as number | null,
		signalCode: null,
		unref: () => undefined,
	})
	let started!: () => void
	const spawned = new Promise<void>((resolve) => {
		started = resolve
	})
	startSpawn.mockImplementation(() => {
		started()
		return emitter
	})
	return {
		stdout,
		/** Resolves when the tool has started it. */
		spawned,
		finish: (code: number) => {
			stdout.end()
			stderr.end()
			emitter.exitCode = code
			emitter.emit('exit', code, null)
			emitter.emit('close', code, null)
		},
	}
}

/** What the call reported as it ran; `ended` is on the last report. */
function turn(extra: Partial<ToolContext> = {}) {
	const reports: { message: string; ended?: { failed: boolean }; output?: unknown }[] = []
	const context = {
		workingDirectory: folder,
		sessionId: 'session-1',
		runId: 'run-1',
		log: () => undefined,
		report: (
			message: string,
			_fraction?: number,
			details?: { ended?: { failed: boolean }; output?: unknown },
		) => reports.push({ message, ...details }),
		...extra,
	} as unknown as ToolContext
	return { context, ends: () => reports.flatMap((report) => (report.ended ? [report.ended] : [])) }
}

describe.each([
	['the shell on this machine', BashTool],
	['PowerShell', PowerShellTool],
])('%s', (_, tool) => {
	it.each([
		[0, false],
		[3, true],
	])('says a command that left with %i ended', async (code, failed) => {
		const running = child()
		const t = turn()
		const pending = tool.execute({ command: 'build', timeout: 5000 }, t.context)
		await running.spawned
		running.stdout.write('built\n')
		expect(t.ends()).toEqual([])

		running.finish(code)
		await pending

		expect(t.ends()).toEqual([{ failed }])
	})
})

it('says a PowerShell search that found nothing ended without failing', async () => {
	const running = child()
	const t = turn()
	const pending = PowerShellTool.execute({ command: 'rg nothing', timeout: 5000 }, t.context)
	await running.spawned
	// The script writes this file when the 1 it ends with is the program's own answer.
	const script = decodePowerShellArgs(startSpawn.mock.calls[0]?.[1] as string[])
	const own = /'([^']*ps-status-[^']*)'/.exec(script)?.[1]
	writeFileSync(own as string, '')

	running.finish(1)
	await expect(pending).resolves.toMatchObject({ success: true })

	expect(t.ends()).toEqual([{ failed: false }])
})

describe('a command in a sandbox', () => {
	it.each([
		['succeeded', { exitCode: 0, timedOut: false }, false],
		['failed', { exitCode: 2, timedOut: false }, true],
		['ran out of time', { exitCode: 0, timedOut: true }, true],
	])('says it ended when it %s', async (_, ending, failed) => {
		const sandbox = {
			exec: async () => ({ stdout: '', stderr: '', durationMs: 1, ...ending }),
		} as unknown as Sandbox
		const t = turn({ sandbox })

		await BashTool.execute({ command: 'build', timeout: 5000 }, t.context)

		expect(t.ends()).toEqual([{ failed }])
	})
})

describe('a command in a terminal', () => {
	it.each([
		[0, false],
		[1, true],
	])('says a command that left with %i ended', async (exitCode, failed) => {
		const ending: TerminalCommandExit = { exitCode }
		const terminal: TerminalCommand = {
			exited: Promise.resolve(ending),
			ending,
			takeOutput: () => 'done\n',
			onOutput: () => () => {},
			kill: async () => {},
			keep: () => ({ id: 'job_1', status: 'running' }),
		}
		const t = turn({ backgroundJobs: { openTerminal: async () => terminal } as never })

		await BashTool.execute({ command: 'build', timeout: 5000, tty: true } as never, t.context)

		expect(t.ends()).toEqual([{ failed }])
	})
})
