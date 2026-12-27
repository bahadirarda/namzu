import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { runCli } from '../../cli.js'
import { EXIT_OK, EXIT_UNTRUSTED, EXIT_USAGE } from '../../exit-codes.js'
import { parseReviewArgs } from '../review.js'

/** `namzu review`: what it refuses before it reads a folder or asks a model. */

const roots: string[] = []
const initialCwd = process.cwd()
afterEach(() => {
	process.chdir(initialCwd)
	vi.restoreAllMocks()
	vi.unstubAllEnvs()
	for (const root of roots.splice(0)) removeTempDir(root)
})

/** A clean one-commit repository and a Namzu home of its own. */
function fixture() {
	const root = mkdtempSync(join(tmpdir(), 'namzu-review-'))
	roots.push(root)
	const repo = join(root, 'repo')
	mkdirSync(repo)
	mkdirSync(join(root, 'home'))
	const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe' })
	git('init', '-q')
	writeFileSync(join(repo, 'a.txt'), 'one\n')
	git('add', 'a.txt')
	git('-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'one')
	process.chdir(repo)
	vi.stubEnv('NAMZU_HOME', join(root, 'home'))
	let stdout = ''
	let stderr = ''
	vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
		stdout += String(chunk)
		return true
	})
	vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
		stderr += String(chunk)
		return true
	})
	return async (...args: string[]) => {
		stdout = ''
		stderr = ''
		const code = await runCli({ argv: ['node', 'namzu', 'review', ...args] })
		return { code, stdout, stderr }
	}
}

describe('namzu review', () => {
	it('separates its targets from the options exec reads and the words', () => {
		expect(parseReviewArgs(['--base=trunk', '--model', 'm', '--trust'])).toEqual({
			execArgs: ['--model', 'm', '--trust'],
			uncommitted: false,
			base: 'trunk',
			commit: null,
			words: [],
		})
		expect(parseReviewArgs(['look', '--', '--base'])).toMatchObject({ words: ['look', '--base'] })
		expect(parseReviewArgs(['--base', '-x'])).toHaveProperty('error')
		expect(parseReviewArgs(['--commit', 'a', '--commit', 'b'])).toHaveProperty('error')
	})

	it.each([
		['nothing to review', []],
		['two targets', ['--uncommitted', '--base', 'trunk']],
		['a target and instructions', ['--uncommitted', 'look', 'here']],
		['a conversation to continue', ['--uncommitted', '--continue']],
		['an option nobody has', ['--uncommitted', '--nonsense']],
	])('is a usage error with %s', async (_what, args) => {
		const review = fixture()
		const ran = await review(...args)
		expect(ran.code).toBe(EXIT_USAGE)
		expect(ran.stdout).toBe('')
	})

	it('reads nothing of a folder nobody trusted', async () => {
		const review = fixture()
		const ran = await review('--uncommitted')
		expect(ran.code).toBe(EXIT_UNTRUSTED)
		expect(ran.stdout).toBe('')
	})

	it('says a clean tree has nothing to review, succeeds, and asks no model', async () => {
		const review = fixture()
		const plain = await review('--trust', '--uncommitted')
		expect(plain.code).toBe(EXIT_OK)
		expect(plain.stdout).toBe('')
		expect(plain.stderr).not.toBe('')

		const json = await review('--trust', '--uncommitted', '--json')
		expect(json.code).toBe(EXIT_OK)
		const lines = json.stdout
			.trim()
			.split('\n')
			.map((line) => JSON.parse(line))
		expect(lines.map((line) => line.kind)).toEqual(['notice', 'done'])
	})
})
