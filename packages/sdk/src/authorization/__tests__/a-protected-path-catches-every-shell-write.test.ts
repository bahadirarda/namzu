import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it, vi } from 'vitest'

import { shellEscalations } from '../../runtime/query/path-escalation.js'

const base = mkdtempSync(join(tmpdir(), 'namzu-protected-writes-'))
vi.stubEnv('HOME', base)
vi.stubEnv('NAMZU_HOME', '')
afterAll(() => {
	vi.unstubAllEnvs()
	rmSync(base, { recursive: true, force: true })
})

const root = join(base, 'project')
const hooks = join(root, '.git', 'hooks')
mkdirSync(hooks, { recursive: true })
const target = join(hooks, 'pre-commit')

async function protectedBy(line: string, cwd?: string) {
	const found = await shellEscalations(line, 'bash', {
		roots: [root],
		reviewOutside: true,
		...(cwd !== undefined ? { cwd } : {}),
	})
	return found.protectedPaths
}

describe('a protected path is reached by every way the shell can write it', () => {
	const lines = [
		"sed -i 's/a/b/' .git/hooks/pre-commit",
		"sed -ni 's/a/b/p' .git/hooks/pre-commit",
		"sed --in-place=.bak 's/a/b/' .git/hooks/pre-commit",
		"awk -i inplace '{print}' .git/hooks/pre-commit",
		"gawk -i inplace '{print}' .git/hooks/pre-commit",
		"perl -pi -e 's/a/b/' .git/hooks/pre-commit",
		'echo x | tee .git/hooks/pre-commit',
		'echo x | tee -a .git/hooks/pre-commit',
		'cp payload .git/hooks/pre-commit',
		'mv payload .git/hooks/pre-commit',
		'cp payload .git/hooks/',
		'echo x > .git/hooks/pre-commit',
		'echo x >> .git/hooks/pre-commit',
		'echo x >| .git/hooks/pre-commit',
		'echo x &> .git/hooks/pre-commit',
		'cat <<EOF > .git/hooks/pre-commit\nx\nEOF',
		`echo x > ${target}`,
	]
	for (const line of lines) {
		it(`asks about ${JSON.stringify(line)}`, async () => {
			expect((await protectedBy(line)).length).toBeGreaterThan(0)
		})
	}

	it('still reaches it from a working directory below the root', async () => {
		for (const line of [
			"sed -i 's/a/b/' pre-commit",
			"awk -i inplace '{print}' pre-commit",
			"perl -pi -e 's/a/b/' pre-commit",
			'echo x | tee pre-commit',
			'cp payload pre-commit',
			'mv payload pre-commit',
			'echo x > pre-commit',
			'echo x >> pre-commit',
		]) {
			expect((await protectedBy(line, hooks)).length, line).toBeGreaterThan(0)
		}
	})

	it('still reaches it after a cd into the folder', async () => {
		for (const line of [
			"cd .git/hooks && sed -i 's/a/b/' pre-commit",
			'cd .git/hooks && echo x > pre-commit',
			'cd .git/hooks && tee pre-commit',
		]) {
			expect((await protectedBy(line)).length, line).toBeGreaterThan(0)
		}
	})

	it('does not ask about the same edits of an ordinary file', async () => {
		expect(await protectedBy("sed -i 's/a/b/' src.txt")).toEqual([])
		expect(await protectedBy('echo x > notes.txt')).toEqual([])
	})
})
