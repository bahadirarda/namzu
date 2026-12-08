import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../../__fixtures__/temp-dir.js'
import type { ToolContext } from '../../../types/tool/index.js'

/**
 * A foreground command that prints more than the in-memory limit keeps
 * running: the stream goes on into a file under the session's tool-output
 * folder, the model gets the start, the end, one line naming the file, and the
 * real exit status. Only a runaway (far past the limit) is stopped.
 */

const dirs: string[] = []

afterEach(() => {
	vi.unstubAllEnvs()
	vi.resetModules()
	for (const dir of dirs.splice(0)) removeTempDir(dir)
})

async function bashWith(env: Record<string, string>) {
	for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value)
	vi.resetModules()
	return (await import('../bash.js')).BashTool
}

function scratch(): { dir: string; context: ToolContext } {
	const dir = mkdtempSync(join(tmpdir(), 'namzu-bash-spill-'))
	dirs.push(dir)
	return {
		dir,
		context: { workingDirectory: dir, toolOutputDirectory: join(dir, 'out') } as ToolContext,
	}
}

function spilledPath(output: string): string {
	const match = /saved to (\S+\.txt)\]/.exec(output)
	expect(match, output).not.toBeNull()
	return match?.[1] as string
}

describe.skipIf(process.platform === 'win32')(
	'a command that prints past the in-memory limit',
	() => {
		it('finishes, keeps its start and end, and names the file holding all of it', async () => {
			const tool = await bashWith({ NAMZU_BASH_MAX_BUFFER_BYTES: '4096' })
			const { context } = scratch()
			const result = await tool.execute(
				{ command: 'seq 1 20000; echo END-OF-OUTPUT', timeout: 60_000 },
				context,
			)
			expect(result.success).toBe(true)
			expect(result.data).toMatchObject({ exitCode: 0 })
			expect(result.output).toContain('END-OF-OUTPUT')
			expect(result.output).toContain('\n1\n2\n')
			expect(result.output).toContain('[... omitted ...]')
			expect(result.output).toMatch(
				/\[stdout: the middle is omitted\. The command printed 1\d{5} bytes; the whole stream is saved to /,
			)
			const path = spilledPath(result.output)
			expect(path.startsWith(join(context.toolOutputDirectory as string, 'bash-'))).toBe(true)
			const whole = readFileSync(path, 'utf8')
			expect(whole.startsWith('1\n2\n')).toBe(true)
			expect(whole.endsWith('19999\n20000\nEND-OF-OUTPUT\n')).toBe(true)
			expect(whole.split('\n')).toContain('10000')
		})

		it('reports the real exit status and the end of stderr when it then fails', async () => {
			const tool = await bashWith({ NAMZU_BASH_MAX_BUFFER_BYTES: '4096' })
			const { context } = scratch()
			const result = await tool.execute(
				{
					command: 'seq 1 5000; seq 1 5000 >&2; echo final-error-line >&2; exit 7',
					timeout: 60_000,
				},
				context,
			)
			expect(result.success).toBe(false)
			expect(result.data).toMatchObject({ exitCode: 7, timedOut: false })
			expect(result.error).toContain('code 7')
			expect(result.output).toContain('final-error-line')
			expect(result.output).toContain('[stderr: the middle is omitted.')
			expect(existsSync(spilledPath(result.output))).toBe(true)
		})

		it('keeps the true end of the stream when it passes the limit by only a little', async () => {
			const tool = await bashWith({ NAMZU_BASH_MAX_BUFFER_BYTES: '20000' })
			const { context } = scratch()
			// About 24 KB: a few KB past the limit, less than the 12 KiB end that is kept.
			const result = await tool.execute({ command: 'seq 1 5000', timeout: 60_000 }, context)
			expect(result.success).toBe(true)
			const whole = readFileSync(spilledPath(result.output), 'utf8')
			expect(whole.length).toBeGreaterThan(20000)
			// The last 12 KiB of the file, whole, sits in the result (the first cut line may be partial).
			const end = whole.slice(-(12 * 1024 - 8))
			expect(result.output).toContain(end)
			// No line is shown twice.
			expect(result.output.split('\n4999\n').length).toBe(2)
		})

		it('is not stopped, and says nothing about a file, while it stays under the limit', async () => {
			const tool = await bashWith({ NAMZU_BASH_MAX_BUFFER_BYTES: '4096' })
			const { context } = scratch()
			const result = await tool.execute({ command: 'echo small', timeout: 60_000 }, context)
			expect(result.success).toBe(true)
			expect(result.output).toContain('small')
			expect(result.output).not.toContain('the middle is omitted')
		})
	},
)

describe.skipIf(process.platform === 'win32')('a command that prints without end', () => {
	it('is stopped at the far-off file limit, and the model is told why', async () => {
		const tool = await bashWith({
			NAMZU_BASH_MAX_BUFFER_BYTES: '1024',
			NAMZU_BASH_MAX_OUTPUT_FILE_BYTES: '8192',
		})
		const { context } = scratch()
		const result = await tool.execute({ command: 'yes', timeout: 60_000 }, context)
		expect(result.success).toBe(false)
		expect(result.error).toContain('stdout output file limit exceeded')
		expect(result.output).toContain(
			'The command printed more than 8192 bytes and was stopped; what it printed before that is saved to ',
		)
		const path = spilledPath(result.output)
		const whole = readFileSync(path, 'utf8')
		expect(whole.endsWith('\n[stopped: it printed more than 8192 bytes]\n')).toBe(true)
		expect(whole.length).toBeLessThan(8192 + 100)
	})
})

describe.skipIf(process.platform === 'win32')('a host that asks for no spill', () => {
	it('has the command stopped at the in-memory limit and writes no file', async () => {
		const { dir } = scratch()
		const { execHostShell } = await import('../bash.js')
		const spillDirectory = join(dir, 'out')
		const failure = await execHostShell('yes', {
			cwd: dir,
			env: process.env,
			timeout: 60_000,
			maxBuffer: 1024,
			spill: false,
			spillDirectory,
		}).then(
			() => undefined,
			(error: unknown) => error as { code?: string },
		)
		expect(failure?.code).toBe('ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
		expect(existsSync(spillDirectory)).toBe(false)
	})
})
