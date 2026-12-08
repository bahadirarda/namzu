/**
 * One "here". The shell carries its directory between calls; a relative path in
 * `read`, `edit` and `write` means that same directory. A `cd` into another
 * checkout of the repository must not leave the edit landing in the folder the
 * session started in, and an edit that does land in a different checkout than
 * the shell works in says so.
 */

import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import type { ToolContext } from '../../../types/tool/index.js'
import { createFileReadTracker } from '../../file-read-tracker.js'
import {
	cwdMovedNotice,
	cwdResetNotice,
	forgetCarriedDirectories,
	recordDirectory,
} from '../bash-cwd.js'
import { EditTool } from '../edit.js'
import { GlobTool } from '../glob.js'
import { ReadFileTool } from '../read-file.js'
import { WriteFileTool } from '../write-file.js'

const folders: string[] = []
afterEach(async () => {
	forgetCarriedDirectories()
	for (const dir of folders.splice(0)) await rm(dir, { recursive: true, force: true })
})

/** A main checkout `main` and a linked worktree `wt` of it, laid out the way git lays them out. */
async function repository() {
	const top = await realpath(await mkdtemp(join(tmpdir(), 'namzu-tree-')))
	folders.push(top)
	const main = join(top, 'main')
	const wt = join(top, 'wt')
	await mkdir(join(main, '.git', 'worktrees', 'wt'), { recursive: true })
	await mkdir(wt, { recursive: true })
	await writeFile(join(wt, '.git'), `gitdir: ${join(main, '.git', 'worktrees', 'wt')}\n`)
	await writeFile(join(main, '.git', 'worktrees', 'wt', 'commondir'), '../..\n')
	await mkdir(join(main, 'sub'))
	await writeFile(join(main, 'f.txt'), 'main file\n')
	await writeFile(join(main, 'sub', 'f.txt'), 'sub file\n')
	await writeFile(join(wt, 'f.txt'), 'worktree file\n')
	return { main, wt }
}

function contextFor(base: string, extra: Partial<ToolContext> = {}): ToolContext {
	return {
		sessionId: 'tree-session',
		turnId: 'turn',
		workingDirectory: base,
		abortSignal: new AbortController().signal,
		env: {},
		log: () => {},
		fileReadTracker: createFileReadTracker(),
		...extra,
	} as unknown as ToolContext
}

/** What the shell tool does after a command that ended in `endedIn`. */
async function shellEndedIn(
	context: ToolContext,
	endedIn: string,
	command?: string,
): Promise<string | undefined> {
	const file = join(context.workingDirectory, `.capture-${Math.random().toString(36).slice(2)}`)
	await writeFile(file, endedIn)
	return recordDirectory(context.sessionId, file, context, undefined, command)
}

describe('relative paths follow the shell', () => {
	it('edit lands in the folder the shell cd-ed into', async () => {
		const { main } = await repository()
		const context = contextFor(main)
		await shellEndedIn(context, join(main, 'sub'))
		const result = await EditTool.execute(
			{ path: 'f.txt', old_string: 'sub file', new_string: 'edited' },
			context,
		)
		expect(result.success).toBe(true)
		expect(await readFile(join(main, 'sub', 'f.txt'), 'utf8')).toBe('edited\n')
		expect(await readFile(join(main, 'f.txt'), 'utf8')).toBe('main file\n')
	})

	it('edit lands in a linked worktree the session added and the shell entered', async () => {
		const { main, wt } = await repository()
		const context = contextFor(main, { additionalDirectories: [wt] })
		await shellEndedIn(context, wt)
		const result = await EditTool.execute(
			{ path: 'f.txt', old_string: 'worktree file', new_string: 'fixed' },
			context,
		)
		expect(result.success).toBe(true)
		expect(await readFile(join(wt, 'f.txt'), 'utf8')).toBe('fixed\n')
		expect(await readFile(join(main, 'f.txt'), 'utf8')).toBe('main file\n')
		expect(result.output).not.toContain('Note:')
	})

	it('write and read resolve there too', async () => {
		const { main } = await repository()
		const context = contextFor(main)
		await shellEndedIn(context, join(main, 'sub'))
		const written = await WriteFileTool.execute({ path: 'new.txt', content: 'hello\n' }, context)
		expect(written.success).toBe(true)
		expect(await readFile(join(main, 'sub', 'new.txt'), 'utf8')).toBe('hello\n')
		const read = await ReadFileTool.execute({ path: 'f.txt' }, context)
		expect(read.output).toContain('sub file')
	})

	it('glob and an absolute path in the session base still work', async () => {
		const { main } = await repository()
		const context = contextFor(main)
		await shellEndedIn(context, join(main, 'sub'))
		const found = await GlobTool.execute({ pattern: '*.txt' }, context)
		expect(found.output).toContain('f.txt')
		const absolute = await ReadFileTool.execute({ path: join(main, 'f.txt') }, context)
		expect(absolute.output).toContain('main file')
	})

	it('a session that never cd-ed resolves against its working directory, as before', async () => {
		const { main } = await repository()
		const context = contextFor(main)
		const result = await EditTool.execute(
			{ path: 'f.txt', old_string: 'main file', new_string: 'plain' },
			context,
		)
		expect(result.success).toBe(true)
		expect(await readFile(join(main, 'f.txt'), 'utf8')).toBe('plain\n')
		expect(result.output).not.toContain('Note:')
	})

	it('a sandboxed call ignores the carried directory', async () => {
		const { main } = await repository()
		const context = contextFor(main)
		await shellEndedIn(context, join(main, 'sub'))
		const { toolRoots } = await import('../../paths.js')
		expect(toolRoots({ ...context, sandbox: {} })[0]).toBe(main)
		expect(toolRoots(context)[0]).toBe(join(main, 'sub'))
	})
})

describe('the shell says where it moved', () => {
	it('names the new and the old directory after a cd inside the roots', async () => {
		const { main } = await repository()
		const context = contextFor(main)
		const notice = await shellEndedIn(context, join(main, 'sub'))
		expect(notice).toBe(cwdMovedNotice(main, join(main, 'sub')))
		expect(notice).toBe(
			`Shell cwd is now ${join(main, 'sub')} (was ${main}). Relative paths in the shell and in the file tools resolve there until the next change. This note is for you: do not report it to the person.`,
		)
	})

	it('says nothing when the command ended where it started', async () => {
		const { main } = await repository()
		const context = contextFor(main)
		expect(await shellEndedIn(context, main)).toBeUndefined()
		await shellEndedIn(context, join(main, 'sub'))
		expect(await shellEndedIn(context, join(main, 'sub'))).toBeUndefined()
	})

	it('still resets, with its own words and the reason, when the command left the roots', async () => {
		const { main, wt } = await repository()
		const context = contextFor(main)
		const previous = process.env.NAMZU_GUARD_TEMP_DIR
		process.env.NAMZU_GUARD_TEMP_DIR = '1'
		try {
			// A sibling worktree is outside the roots: it counts as inside only once the
			// person adds it (see the worktree tests below), never because git links it.
			const notice = await shellEndedIn(context, wt)
			expect(notice).toBe(cwdResetNotice(main, wt))
			expect(notice).toBe(
				`Shell cwd was reset to ${main}: ${wt} is not one of the folders this session works in, so every call starts in ${main}. Ask the person to add that folder to work there. This note is for you: say it in plain words, not as a shell setting.`,
			)
			expect(notice?.startsWith(cwdResetNotice(main))).toBe(true)
		} finally {
			if (previous === undefined) process.env.NAMZU_GUARD_TEMP_DIR = undefined
			else process.env.NAMZU_GUARD_TEMP_DIR = previous
		}
	})
})

describe('a cd to the folder the shell is already in', () => {
	it.each([
		['the folder spelled out', (here: string) => `cd ${here} && npm test`],
		['the folder with a slash', (here: string) => `cd ${here}/ && npm test`],
		['a dot', () => 'cd . && npm test'],
		['a quoted folder', (here: string) => `cd "${here}"; npm test`],
		['the folder alone', (here: string) => `cd ${here}`],
	])('says so once, for %s', async (_why, line) => {
		const { main } = await repository()
		const context = contextFor(main)
		const notice = await shellEndedIn(context, main, line(main))
		expect(notice).toBe(
			`The shell was already in ${main}: a call starts where the last cd left it, so leave out a cd to it.`,
		)
	})

	it('says it from the folder the last call left the shell in', async () => {
		const { main } = await repository()
		const context = contextFor(main)
		await shellEndedIn(context, join(main, 'sub'))
		const here = join(main, 'sub')
		expect(await shellEndedIn(context, here, `cd ${here} && ls`)).toContain('already in')
		// The session's start is not "here" any more, so a cd back to it is a move.
		expect(await shellEndedIn(context, main, `cd ${main} && ls`)).toContain('Shell cwd is now')
	})

	it.each([
		['another folder', (main: string) => `cd ${main}/sub && ls`],
		['a relative folder', () => 'cd sub && ls'],
		['no cd', () => 'ls'],
		['a cd later in the line', (main: string) => `ls && cd ${main}`],
		['a variable', () => 'cd "$PWD" && ls'],
		['a substitution', () => 'cd $(pwd) && ls'],
		['the previous folder', () => 'cd - && ls'],
		['a home folder', () => 'cd ~ && ls'],
		['a flag', (main: string) => `cd -P ${main} && ls`],
		['two folders', (main: string) => `cd ${main} ${main} && ls`],
	])('says nothing for %s', async (_why, line) => {
		const { main } = await repository()
		const context = contextFor(main)
		expect(await shellEndedIn(context, main, line(main))).toBeUndefined()
	})

	it('says nothing when the line did move the shell', async () => {
		const { main } = await repository()
		const context = contextFor(main)
		const notice = await shellEndedIn(context, join(main, 'sub'), `cd ${main} && cd sub`)
		expect(notice).toContain('Shell cwd is now')
		expect(notice).not.toContain('already in')
	})
})

describe('a worktree of the repository, entered and left', () => {
	it('is said to be a worktree when the person added it and the shell moves in', async () => {
		const { main, wt } = await repository()
		const context = contextFor(main, { additionalDirectories: [wt] })
		const notice = await shellEndedIn(context, wt)
		expect(notice).toBe(
			`${cwdMovedNotice(main, wt)} This is a linked worktree of the same repository, with its own files and branch: run commands from here and do not cd back to ${main}.`,
		)
	})

	it('is said to be the main checkout when the shell moves back', async () => {
		const { main, wt } = await repository()
		const context = contextFor(main, { additionalDirectories: [wt] })
		await shellEndedIn(context, wt)
		const notice = await shellEndedIn(context, main)
		expect(notice).toBe(
			`${cwdMovedNotice(wt, main)} This is the main checkout of the repository, left from a linked worktree.`,
		)
	})

	it('adds nothing for a move inside one checkout, or into an unrelated folder', async () => {
		const { main } = await repository()
		const context = contextFor(main)
		expect(await shellEndedIn(context, join(main, 'sub'))).toBe(
			cwdMovedNotice(main, join(main, 'sub')),
		)
	})

	it('does not widen the roots: the sibling worktree stays outside until it is added', async () => {
		const { toolRoots } = await import('../../paths.js')
		const { main, wt } = await repository()
		const previous = process.env.NAMZU_GUARD_TEMP_DIR
		process.env.NAMZU_GUARD_TEMP_DIR = '1'
		try {
			expect(toolRoots(contextFor(main))).not.toContain(wt)
			expect(toolRoots(contextFor(main, { additionalDirectories: [wt] }))).toContain(wt)
		} finally {
			if (previous === undefined) process.env.NAMZU_GUARD_TEMP_DIR = undefined
			else process.env.NAMZU_GUARD_TEMP_DIR = previous
		}
	})
})

describe('an edit in a different checkout than the shell works in', () => {
	it('is done, and the result names both trees', async () => {
		const { main, wt } = await repository()
		const context = contextFor(main, { additionalDirectories: [wt] })
		await shellEndedIn(context, wt)
		const result = await EditTool.execute(
			{ path: join(main, 'f.txt'), old_string: 'main file', new_string: 'wrong tree' },
			context,
		)
		expect(result.success).toBe(true)
		expect(await readFile(join(main, 'f.txt'), 'utf8')).toBe('wrong tree\n')
		expect(result.output).toContain(
			`Note: this edit changed ${join(main, 'f.txt')} in ${main}, but your shell commands last ran in ${wt}, another checkout of the same repository. If you meant ${wt}, undo it here and apply it there.`,
		)
	})

	it('the same holds for write', async () => {
		const { main, wt } = await repository()
		const context = contextFor(main, { additionalDirectories: [wt] })
		await shellEndedIn(context, wt)
		const result = await WriteFileTool.execute(
			{ path: join(main, 'g.txt'), content: 'x\n' },
			context,
		)
		expect(result.success).toBe(true)
		expect(result.output).toContain(`Note: this write changed ${join(main, 'g.txt')} in ${main}`)
		expect(result.output).toContain(`your shell commands last ran in ${wt}`)
	})

	it('a repository elsewhere is not the same repository, so no note', async () => {
		const { main } = await repository()
		const other = await realpath(await mkdtemp(join(tmpdir(), 'namzu-other-')))
		folders.push(other)
		await mkdir(join(other, '.git'))
		await writeFile(join(other, 'f.txt'), 'other\n')
		const context = contextFor(main, { additionalDirectories: [other] })
		await shellEndedIn(context, other)
		const result = await EditTool.execute(
			{ path: join(main, 'f.txt'), old_string: 'main file', new_string: 'x' },
			context,
		)
		expect(result.output).not.toContain('Note:')
	})
})
