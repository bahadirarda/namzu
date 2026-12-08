import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ToolContext } from '../../../types/tool/index.js'
import { forgetCarriedDirectories } from '../bash-cwd.js'
import { BashTool } from '../bash.js'

/**
 * `workdir` on the shell tool: one call starts in that folder, and the shell the
 * next call continues from is not moved by it.
 */

const directories: string[] = []
afterEach(async () => {
	forgetCarriedDirectories()
	for (const dir of directories.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function project() {
	const base = await realpath(await mkdtemp(join(tmpdir(), 'namzu-workdir-')))
	directories.push(base)
	await mkdir(join(base, 'sub'))
	await writeFile(join(base, 'file.txt'), 'x')
	const context = {
		sessionId: 'workdir-session',
		turnId: 'workdir-turn',
		workingDirectory: base,
		abortSignal: new AbortController().signal,
		env: {},
		log: () => {},
	} as unknown as ToolContext
	return { base, context }
}

/** The tool's own parse, so the defaults the schema fills in are there. */
const input = (value: { command: string; workdir?: string }) => BashTool.inputSchema.parse(value)
const call = (value: { command: string; workdir?: string }, context: ToolContext) =>
	BashTool.execute(input(value), context)

describe('the shell tool workdir', () => {
	it('is optional and must not be empty', () => {
		expect(BashTool.inputSchema.safeParse({ command: 'true' }).success).toBe(true)
		expect(BashTool.inputSchema.safeParse({ command: 'true', workdir: '' }).success).toBe(false)
	})

	it('starts the call in a relative folder, resolved against the session folder', async () => {
		const { base, context } = await project()
		const result = await call({ command: 'pwd', workdir: 'sub' }, context)
		expect(result.success).toBe(true)
		expect(result.output).toContain(join(base, 'sub'))
	})

	it('starts the call in an absolute folder', async () => {
		const { base, context } = await project()
		const result = await call({ command: 'pwd', workdir: join(base, 'sub') }, context)
		expect(result.output).toContain(join(base, 'sub'))
	})

	it('does not move the shell the next call continues from', async () => {
		const { base, context } = await project()
		await call({ command: 'cd .. && pwd', workdir: 'sub' }, context)
		const next = await call({ command: 'pwd' }, context)
		expect(next.output).toContain(base)
		expect(next.output).not.toContain(join(base, 'sub'))
	})

	it('says so and runs nothing when the folder is not there or is a file', async () => {
		const { base, context } = await project()
		const missing = await call({ command: 'touch ran', workdir: 'nowhere' }, context)
		expect(missing.success).toBe(false)
		expect(missing.error).toContain('does not exist. Nothing ran.')
		const file = await call({ command: 'touch ran', workdir: 'file.txt' }, context)
		expect(file.error).toContain('is not a folder. Nothing ran.')
		const check = await call({ command: 'ls' }, context)
		expect(check.output).not.toContain('ran')
		expect(
			await BashTool.refuseBeforeReview?.(input({ command: 'ls', workdir: 'nowhere' }), context),
		).toEqual({
			error: `workdir ${join(base, 'nowhere')} does not exist. Nothing ran.`,
		})
	})

	it('is named in the description in place of a cd', () => {
		expect(BashTool.description).toContain('`workdir`')
		expect(BashTool.description).not.toMatch(/sub-?agent/i)
	})

	// A sandbox runs the command in its own folder and is given no starting folder, so a
	// workdir there would be checked on the host and then silently not honoured.
	it('is refused under a sandbox rather than checked on the host and ignored', async () => {
		const { base, context } = await project()
		const exec = vi.fn(async () => ({ stdout: '', stderr: '', exitCode: 0 }))
		const sandboxed = { ...context, sandbox: { exec } } as unknown as ToolContext
		const result = await call({ command: 'rm -rf *', workdir: 'sub' }, sandboxed)
		expect(result.success).toBe(false)
		expect(result.error).toContain('Nothing ran.')
		expect(exec).not.toHaveBeenCalled()
		expect(
			await BashTool.refuseBeforeReview?.(input({ command: 'ls', workdir: 'sub' }), sandboxed),
		).toEqual({ error: expect.stringContaining('Nothing ran.') })
		expect(base).toBeTruthy()
	})

	// `cd <folder> && git status` is not read-only (the folder may be a planted repository); neither is the same through workdir.
	it('is read-only for a plain read, and not for git, exactly as the cd it stands for', () => {
		expect(BashTool.isReadOnly?.(input({ command: 'ls', workdir: 'sub' }))).toBe(true)
		expect(BashTool.isReadOnly?.(input({ command: 'git status', workdir: 'sub' }))).toBe(false)
		expect(BashTool.isReadOnly?.(input({ command: 'git status' }))).toBe(true)
		expect(BashTool.isReadOnly?.(input({ command: 'ls', workdir: '-odd' }))).toBe(true)
	})
})
