import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import type { ToolContext } from '../../../types/tool/index.js'
import { effectiveBashWorkingDirectory } from '../../carried-directory.js'
import { createFileReadTracker } from '../../file-read-tracker.js'
import { forgetCarriedDirectories, recordDirectory } from '../bash-cwd.js'
import { EditTool } from '../edit.js'

/** Adversarial layouts for the wrong-tree note and the carried directory. */

const folders: string[] = []
afterEach(async () => {
	forgetCarriedDirectories()
	for (const dir of folders.splice(0)) await rm(dir, { recursive: true, force: true })
})

/** A main checkout with a linked worktree nested inside it, the way `.claude/worktrees` lays it out. */
async function nested() {
	const top = await realpath(await mkdtemp(join(tmpdir(), 'namzu-nested-')))
	folders.push(top)
	const main = join(top, 'main')
	const wt = join(main, '.claude', 'worktrees', 'wt')
	await mkdir(join(main, '.git', 'worktrees', 'wt'), { recursive: true })
	await mkdir(wt, { recursive: true })
	await writeFile(join(wt, '.git'), `gitdir: ${join(main, '.git', 'worktrees', 'wt')}\n`)
	await writeFile(join(main, '.git', 'worktrees', 'wt', 'commondir'), '../..\n')
	await writeFile(join(main, 'f.txt'), 'main\n')
	await writeFile(join(wt, 'f.txt'), 'wt\n')
	return { main, wt, top }
}

function ctx(base: string, extra: Partial<ToolContext> = {}): ToolContext {
	return {
		sessionId: 'review-unit',
		turnId: 't',
		workingDirectory: base,
		abortSignal: new AbortController().signal,
		env: {},
		log: () => {},
		fileReadTracker: createFileReadTracker(),
		...extra,
	} as unknown as ToolContext
}

async function shellEndedIn(c: ToolContext, dir: string) {
	const file = join(c.workingDirectory, `.cap-${Math.random().toString(36).slice(2)}`)
	await writeFile(file, dir)
	return recordDirectory(c.sessionId, file, c)
}

describe('a worktree nested in the main checkout', () => {
	it('shell in the nested worktree, edit of the main file by absolute path: noted, done', async () => {
		const { main, wt } = await nested()
		const c = ctx(main)
		await shellEndedIn(c, wt)
		const r = await EditTool.execute(
			{ path: join(main, 'f.txt'), old_string: 'main', new_string: 'x' },
			c,
		)
		expect(r.success).toBe(true)
		expect(r.output).toContain(`in ${main}, but your shell commands last ran in ${wt}`)
	})

	it('shell in main, edit inside the nested worktree: noted the other way round', async () => {
		const { main, wt } = await nested()
		const c = ctx(main)
		await shellEndedIn(c, main)
		const r = await EditTool.execute(
			{ path: join(wt, 'f.txt'), old_string: 'wt', new_string: 'x' },
			c,
		)
		expect(r.success).toBe(true)
		expect(r.output).toContain(`in ${wt}, but your shell commands last ran in ${main}`)
	})

	it('shell and edit in the same nested worktree: quiet', async () => {
		const { main, wt } = await nested()
		const c = ctx(main)
		await shellEndedIn(c, join(wt))
		const r = await EditTool.execute({ path: 'f.txt', old_string: 'wt', new_string: 'y' }, c)
		expect(r.success).toBe(true)
		expect(await readFile(join(wt, 'f.txt'), 'utf8')).toBe('y\n')
		expect(r.output).not.toContain('Note:')
	})

	it('a symlink to the worktree reaches the same checkout, no false note', async () => {
		const { main, wt, top } = await nested()
		const link = join(top, 'wt-link')
		await symlink(wt, link)
		const c = ctx(main, { additionalDirectories: [link] })
		await shellEndedIn(c, wt)
		const r = await EditTool.execute(
			{ path: join(link, 'f.txt'), old_string: 'wt', new_string: 'z' },
			c,
		)
		expect(r.success).toBe(true)
		expect(await readFile(join(wt, 'f.txt'), 'utf8')).toBe('z\n')
	})
})

describe('windows and sandboxes keep the session base', () => {
	it('a windows shell never uses the carried posix directory', async () => {
		const { main, wt } = await nested()
		const c = ctx(main)
		await shellEndedIn(c, wt)
		expect(
			effectiveBashWorkingDirectory(c.sessionId, main, {
				shell: { path: 'C:\\x\\bash.exe', windows: true },
			}),
		).toBe(main)
		expect(effectiveBashWorkingDirectory(c.sessionId, main, { sandboxed: true })).toBe(main)
	})

	it('a changed session base drops the carried directory (resume in another folder)', async () => {
		const { main, wt, top } = await nested()
		const c = ctx(main)
		await shellEndedIn(c, wt)
		expect(effectiveBashWorkingDirectory(c.sessionId, top)).toBe(top)
	})
})
