import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { git } from '../__fixtures__/git-repo.js'
import { removeTempDir } from '../__fixtures__/temp-dir.js'
import { unreadInstructionFiles } from './unread-instructions.js'

/**
 * The terminal says when another program’s instruction file is there and nothing reads it, and only
 * then: not when an `AGENTS.md` already pulls it in or says the same.
 */

let root: string
let repo: string
beforeEach(() => {
	root = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-unread-')))
	repo = join(root, 'repo')
	mkdirSync(repo)
	git(repo, 'init', '-q')
})
afterEach(() => removeTempDir(root))

function put(path: string, text: string): string {
	mkdirSync(dirname(path), { recursive: true })
	writeFileSync(path, text)
	return path
}
const found = (cwd: string, read: readonly string[] = []) =>
	unreadInstructionFiles(cwd, read).map((file) => file.path)

it('names a file nothing read, and says the line that would read it', () => {
	const theirs = put(join(repo, 'CLAUDE.md'), 'Use pnpm.\n')
	expect(unreadInstructionFiles(repo, [])).toMatchObject([
		{ path: theirs, reason: expect.stringContaining('@CLAUDE.md') },
	])
})

it('says nothing of a file an instruction file pulled in', () => {
	const theirs = put(join(repo, 'CLAUDE.md'), 'Use pnpm.\n')
	const agents = put(join(repo, 'AGENTS.md'), '@CLAUDE.md\n')
	expect(found(repo, [agents, theirs])).toEqual([])
})

it('says nothing of a file that only points to what was read, or repeats it', () => {
	const agents = put(join(repo, 'AGENTS.md'), 'Use pnpm.\n')
	const theirs = put(join(repo, 'CLAUDE.md'), '@AGENTS.md\n')
	expect(found(repo, [agents])).toEqual([])
	writeFileSync(theirs, 'Use pnpm.')
	expect(found(repo, [agents])).toEqual([])
})

it('names a second file that says something of its own', () => {
	const agents = put(join(repo, 'AGENTS.md'), 'Use pnpm.\n')
	put(join(repo, 'CLAUDE.md'), '@AGENTS.md\n')
	const own = put(join(repo, '.claude', 'CLAUDE.md'), 'Run the tests first.\n')
	expect(found(repo, [agents])).toEqual([own])
})

it('looks in every folder from the repository’s root to where the person works', () => {
	const above = put(join(repo, 'CLAUDE.md'), 'Root.\n')
	const below = put(join(repo, 'packages', 'app', '.claude', 'CLAUDE.md'), 'App.\n')
	expect(found(join(repo, 'packages', 'app'))).toEqual([above, below])
})

it('names a link out of the repository without opening it', () => {
	// The text would count as already read, so naming it shows the text was never looked at.
	const agents = put(join(repo, 'AGENTS.md'), 'Same.\n')
	put(join(root, 'outside.md'), 'Same.\n')
	symlinkSync(join(root, 'outside.md'), join(repo, 'CLAUDE.md'))
	expect(found(repo, [agents])).toEqual([join(repo, 'CLAUDE.md')])
})

it('says nothing of an empty file', () => {
	put(join(repo, 'CLAUDE.md'), '\n')
	expect(found(repo)).toEqual([])
})
