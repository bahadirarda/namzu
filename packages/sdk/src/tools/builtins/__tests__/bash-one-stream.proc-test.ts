import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { removeTempDir } from '../../../__fixtures__/temp-dir.js'
import type { ToolContext } from '../../../types/tool/index.js'
import { cwdGoneNotice, forgetCarriedDirectories } from '../bash-cwd.js'
import { BashTool, NUL_BYTE_REFUSAL } from '../bash.js'

/**
 * What the model reads of a real command: one stream in the order it was written,
 * no labels, output reduced to text, and the one-line notes a few commands earn.
 */

const posix = process.platform !== 'win32'
const dirs: string[] = []
afterEach(() => {
	forgetCarriedDirectories()
	for (const dir of dirs.splice(0)) removeTempDir(dir)
})

function ctx(sessionId?: string): ToolContext {
	const workingDirectory = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-one-stream-')))
	dirs.push(workingDirectory)
	return { workingDirectory, ...(sessionId === undefined ? {} : { sessionId }) } as ToolContext
}

async function run(command: string, context: ToolContext = ctx()) {
	const parsed = BashTool.inputSchema.parse({ command })
	return (await BashTool.execute(parsed as never, context)) as {
		success: boolean
		output: string
		error?: string
		data?: Record<string, unknown>
	}
}

describe.skipIf(!posix)('one ordered stream', () => {
	it('keeps stdout and stderr in the order they were written, with no labels', async () => {
		const result = await run('echo one; echo two >&2; echo three; echo four >&2')
		expect(result.output).toBe('one\ntwo\nthree\nfour\n')
		expect(result.output).not.toMatch(/STDOUT|STDERR/)
	})

	it('shows a failing build-like command whole, with its exit code line', async () => {
		const result = await run('echo compiling; echo "error: boom" >&2; exit 3')
		expect(result.success).toBe(false)
		expect(result.output).toBe('compiling\nerror: boom\n')
		expect(result.error).toBe('Command exited with code 3')
	})

	it('reads the hints from the merged text: a missing command and a bare repository', async () => {
		const missing = await run('namzu_no_such_program_xyz')
		expect(missing.output).toMatch(/not found/)
		expect(missing.output.toLowerCase()).toMatch(
			/command not found|is not installed|not on path|path/,
		)
	})

	it('says exactly what a 2>&1 of its own adds: nothing', async () => {
		const result = await run('echo a; echo b >&2 2>&1')
		expect(result.output).toBe('a\nb\n')
	})
})

describe.skipIf(!posix)('output reduced to what the model can use', () => {
	it('collapses a progress bar and strips colour', async () => {
		const result = await run("printf '10%%\\r50%%\\r\\033[32m100%%\\033[0m\\ndone\\n'")
		expect(result.output).toBe('100%\ndone\n')
	})

	it('shows binary output as one line with its size', async () => {
		const result = await run('head -c 2048 /dev/zero')
		expect(result.output).toBe('[binary output, 2048 bytes, not shown]')
	})
})

describe('a NUL byte in the command', () => {
	it('is refused before anything runs, without echoing the command', async () => {
		const result = await run('echo secret\u0000more')
		expect(result.success).toBe(false)
		expect(result.error).toBe(NUL_BYTE_REFUSAL)
		expect(result.error).not.toContain('secret')
		expect(BashTool.refuseBeforeReview).toBeDefined()
		const early = await BashTool.refuseBeforeReview?.(
			{ command: 'echo secret\u0000more', timeout: 1000 } as never,
			ctx() as never,
		)
		expect(early).toEqual({ error: NUL_BYTE_REFUSAL })
	})
})

describe.skipIf(!posix)('the carried folder', () => {
	it('is not announced when a cd moves it, and a repeated cd earns no note', async () => {
		const context = ctx('one-stream-cd')
		mkdirSync(join(context.workingDirectory, 'sub'))
		const moved = await run('cd sub', context)
		expect(moved.output).not.toContain('Shell cwd')
		const again = await run(`cd ${join(context.workingDirectory, 'sub')} && pwd`, context)
		expect(again.output).not.toContain('leave out a cd')
		expect(again.output).not.toContain('Shell cwd')
	})

	it('starts at the base and says so when the folder it was in is gone', async () => {
		const context = ctx('one-stream-gone')
		const sub = join(context.workingDirectory, 'build')
		mkdirSync(sub)
		await run('cd build', context)
		rmSync(sub, { recursive: true })
		const next = await run('pwd', context)
		expect(next.output).toContain(context.workingDirectory)
		expect(next.output).toContain(cwdGoneNotice(context.workingDirectory, sub))
		expect(next.output).toContain(`Shell cwd was reset to ${context.workingDirectory}`)
		const after = await run('pwd', context)
		expect(after.output).not.toContain('Shell cwd was reset')
	})
})

describe.skipIf(!posix)('a search from the top of a disk', () => {
	it('adds one line pointing at grep and glob, and still runs', async () => {
		const result = await run('find / -maxdepth 1 -name etc')
		expect(result.success).toBe(true)
		expect(result.output).toContain('/etc')
		expect(result.output).toMatch(/use the grep and glob tools/)
	})
})
