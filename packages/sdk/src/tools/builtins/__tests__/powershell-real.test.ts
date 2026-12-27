/**
 * The `powershell` tool against a real PowerShell.
 *
 * Skipped where no PowerShell runs (a developer machine without `pwsh`). GitHub's ubuntu runners ship
 * `pwsh`, so `test-sdk` runs these on every pull request that touches the SDK; the nightly Windows leg
 * runs them again on PowerShell 7 and on Windows PowerShell 5.1 (`NAMZU_POWERSHELL` names the program).
 *
 * Nothing here decides its outcome by a clock: a timeout test hands the tool a short limit against a
 * command that would run far longer, and either way the call ends as timed out.
 */

import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import { BackgroundJobRegistry, bindOwner } from '../../../runtime/jobs/registry.js'
import type { ToolContext } from '../../../types/tool/index.js'
import { runnablePowerShell } from '../../powershell-shell.js'
import { canonicalWindowsPath } from '../../windows-path.js'
import { forgetCarriedDirectories } from '../bash-cwd.js'
import { PowerShellTool } from '../powershell.js'

const shell = await runnablePowerShell()

// A real subprocess, and on Windows PowerShell 5.1 a slow one to start: this is I/O, not a race.
const REAL_PROCESS_TIMEOUT_MS = 120_000

let work: string
let counter = 0

beforeAll(() => {
	work = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-ps-real-')))
})

afterEach(() => {
	forgetCarriedDirectories()
})

afterAll(() => {
	forgetCarriedDirectories()
})

function turn(sessionId: string, extra: Partial<ToolContext> = {}): ToolContext {
	return {
		workingDirectory: work,
		sessionId,
		runId: `run-${sessionId}`,
		log: () => undefined,
		...extra,
	} as unknown as ToolContext
}

function session(): string {
	counter += 1
	return `real-powershell-${process.pid}-${counter}`
}

async function run(command: string, sessionId = session(), timeout = 60_000) {
	return PowerShellTool.execute({ command, timeout }, turn(sessionId))
}

/** The folder a path names, compared the way the platform compares them. */
const same = (a: string, b: string): boolean =>
	process.platform === 'win32'
		? canonicalWindowsPath(a).toLowerCase() === canonicalWindowsPath(b).toLowerCase()
		: a === b

// The nightly Windows leg sets this: a runner without the PowerShell it was told to use is a failure,
// not a skip.
describe.runIf(process.env.NAMZU_REQUIRE_REAL_POWERSHELL === '1')('a required PowerShell', () => {
	it('is there and starts', () => {
		expect(shell).toBeDefined()
		const wanted = process.env.NAMZU_POWERSHELL
		if (wanted !== undefined && wanted !== '') expect(shell?.path).toBe(wanted)
	})
})

describe.skipIf(shell === undefined)('the powershell tool against a real PowerShell', () => {
	it(
		'reads a search that found nothing as an answer, as bash does',
		async () => {
			// `git grep --no-index` needs no repository and runs on every platform the tool does.
			const result = await run('git grep --no-index -e namzu_nothing_to_find -- .')
			expect(result.success).toBe(true)
			expect(result.facts).toMatchObject({ exitCode: 1, exitNote: 'No matches found' })
		},
		REAL_PROCESS_TIMEOUT_MS,
	)

	it(
		'keeps a search program that is not installed a failure, never "no matches"',
		async () => {
			// A PATH with no `egrep` in it, as a Windows computer without the Unix tools has.
			const bare = join(work, 'bare-path')
			mkdirSync(bare, { recursive: true })
			const without = (command: string) =>
				PowerShellTool.execute(
					{ command, timeout: 60_000 },
					turn(session(), { env: { PATH: bare, Path: bare } }),
				)
			// Alone, and after a program of the same line already left a 1 behind.
			for (const command of [
				'egrep -n TODO .',
				`& '${(shell?.path ?? '').replace(/'/gu, "''")}' -NoProfile -Command 'exit 1'; egrep -n TODO .`,
			]) {
				const result = await without(command)
				expect(result.success, command).toBe(false)
				expect(result.data, command).toMatchObject({ exitCode: 1 })
				expect(result.data, command).not.toHaveProperty('exitNote')
				expect(result.facts, command).not.toHaveProperty('exitNote')
			}
		},
		REAL_PROCESS_TIMEOUT_MS,
	)

	it(
		'runs a command sent as -EncodedCommand with quotes, dollars and backticks intact',
		async () => {
			const result = await run(
				[
					`$s = 'a"b''c $notAVariable'`,
					'Write-Output $s',
					'Write-Output "tick: `$x and a ``backtick"',
				].join('\n'),
			)
			expect(result.success).toBe(true)
			expect(result.output).toContain(`a"b'c $notAVariable`)
			expect(result.output).toContain('tick: $x and a `backtick')
		},
		REAL_PROCESS_TIMEOUT_MS,
	)

	it(
		'returns output with non-ASCII text as UTF-8',
		async () => {
			const text = 'héllo wörld ünïcode ✓ 你好 🙂'
			const result = await run(`Write-Output '${text}'`)
			expect(result.success).toBe(true)
			expect(result.output).toContain(text)
		},
		REAL_PROCESS_TIMEOUT_MS,
	)

	it(
		'reports the exit code of the command',
		async () => {
			const ok = await run('exit 0')
			expect(ok.success).toBe(true)
			const failed = await run('exit 3')
			expect(failed.success).toBe(false)
			expect(failed.data).toMatchObject({ exitCode: 3 })
			expect(failed.error).toContain('3')
			// A statement that fails is 1; the text it wrote is in the result.
			const thrown = await run("throw 'boom here'")
			expect(thrown.success).toBe(false)
			expect(thrown.data).toMatchObject({ exitCode: 1 })
			expect(thrown.output).toContain('boom here')
		},
		REAL_PROCESS_TIMEOUT_MS,
	)

	it(
		'carries the working folder to the next call',
		async () => {
			const sub = join(work, 'carried-folder')
			mkdirSync(sub)
			const id = session()
			const first = await run('Set-Location carried-folder', id)
			expect(first.success).toBe(true)
			expect(first.output).not.toContain('Shell cwd is now')
			const second = await run('(Get-Location).ProviderPath', id)
			expect(second.success).toBe(true)
			const printed = second.output.trim().split(/\r?\n/u).at(-1) ?? ''
			expect(same(printed, sub), `${printed} vs ${sub}`).toBe(true)
			// Another session starts where the session did.
			const other = await run('(Get-Location).ProviderPath')
			expect(same(other.output.trim().split(/\r?\n/u).at(-1) ?? '', work)).toBe(true)
		},
		REAL_PROCESS_TIMEOUT_MS,
	)

	it(
		'fails a Read-Host instead of waiting for a person',
		async () => {
			const result = await run("Read-Host 'name'")
			expect(result.success).toBe(false)
		},
		REAL_PROCESS_TIMEOUT_MS,
	)

	it(
		'stops a command that outlasts its timeout',
		async () => {
			const result = await run('Start-Sleep -Seconds 60', session(), 1_000)
			expect(result.success).toBe(false)
			expect(result.data).toMatchObject({ timedOut: true })
			expect(result.error).toContain('timed out')
		},
		REAL_PROCESS_TIMEOUT_MS,
	)

	it(
		'gives a background job the exit code of its command',
		async () => {
			const registry = new BackgroundJobRegistry()
			const bound = bindOwner(registry, 'real-owner', { workingDirectory: work })
			expect(bound.supportsShell('powershell')).toBe(true)
			const good = bound.start({
				command: "Write-Output 'job output'; exit 0",
				workingDirectory: work,
				shell: 'powershell',
			})
			const bad = bound.start({
				command: 'exit 7',
				workingDirectory: work,
				shell: 'powershell',
			})
			const finishedGood = await registry.waitForExit(good.id)
			const finishedBad = await registry.waitForExit(bad.id)
			expect(finishedGood.exitCode).toBe(0)
			expect(registry.read(good.id).chunk).toContain('job output')
			expect(finishedBad.exitCode).toBe(7)
			// A job's 1 may be PowerShell's own, so no job is told it means "nothing found".
			const missing = bound.start({
				command: 'rg --namzu-no-such; egrep x',
				workingDirectory: work,
				shell: 'powershell',
			})
			const finishedMissing = await registry.waitForExit(missing.id)
			expect(finishedMissing.exitCode).toBe(1)
			expect(finishedMissing.exitNote).toBeUndefined()
			await registry.killOwner('real-owner')
		},
		REAL_PROCESS_TIMEOUT_MS,
	)
})
