import { execFileSync } from 'node:child_process'
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateSessionId } from '@namzu/sdk'
import { afterEach, describe, expect, it } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { localSettingsPath } from '../../permissions/local-settings.js'
import {
	createConversationCheckout,
	openConversationCheckout,
	readCheckoutRecord,
	refuseConversationWithCheckout,
	removeConversationCheckout,
	restoreConversationCheckout,
	sessionsSharingCheckout,
	writeCheckoutRecord,
} from './conversation-checkout.js'

/**
 * A conversation that works in a worktree of its own: the record beside it, the
 * check that the folder is still that copy, and putting it back. Nothing here
 * may fall back to the project folder, where the reply's edits would land in the
 * person's own checkout.
 */

const dirs: string[] = []
afterEach(() => {
	for (const root of dirs.splice(0)) removeTempDir(root)
})

const git = (cwd: string, ...args: string[]) =>
	execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim()

function fixture() {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-checkout-')))
	dirs.push(root)
	const project = join(root, 'repo')
	const stateRoot = join(root, 'state')
	const sessions = join(root, 'sessions')
	for (const dir of [project, stateRoot, sessions]) mkdirSync(dir)
	git(project, 'init', '-q', '-b', 'trunk')
	writeFileSync(join(project, 'tracked.txt'), 'committed\n')
	git(project, 'add', 'tracked.txt')
	git(project, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'one')
	const options = { project, stateRoot, config: {}, say: () => {} }
	const create = (session: string) =>
		createConversationCheckout({ ...options, sessionDir: join(sessions, session) })
	return { root, project, stateRoot, sessions, options, create }
}

describe('the record of where a conversation works', () => {
	it('is read back as written, and says which branch it started from', async () => {
		const { sessions, create } = fixture()
		const made = await create('one')
		expect(readCheckoutRecord(join(sessions, 'one'))).toEqual(made)
		expect(made.baseBranch).toBe('trunk')
		expect(readCheckoutRecord(join(sessions, 'nobody'))).toBeUndefined()
	})

	it.each(['{"version":1,"label":', '{}', '[]', ''])(
		'is a failure and not "no worktree" when the file reads %j',
		async (damaged) => {
			const { sessions, create } = fixture()
			await create('one')
			const [name] = execFileSync('ls', [join(sessions, 'one')], { encoding: 'utf8' })
				.trim()
				.split('\n')
			writeFileSync(join(sessions, 'one', name as string), damaged)
			expect(() => readCheckoutRecord(join(sessions, 'one'))).toThrow(/damaged/)
		},
	)

	it('keeps a terminal out of a conversation that has its own worktree', async () => {
		const { sessions, create } = fixture()
		const made = await create('one')
		const paths = { sessionDir: () => join(sessions, 'one') }
		expect(() => refuseConversationWithCheckout({ paths }, generateSessionId())).toThrow(made.path)
	})

	it('counts a fork, and a record nobody can read, as sharing the copy', async () => {
		const { sessions, create } = fixture()
		const made = await create('one')
		await writeCheckoutRecord(join(sessions, 'fork'), made)
		mkdirSync(join(sessions, 'plain'))
		expect(sessionsSharingCheckout(sessions, made.path, 'one')).toEqual(['fork'])
		await create('broken')
		const [name] = execFileSync('ls', [join(sessions, 'broken')], { encoding: 'utf8' })
			.trim()
			.split('\n')
		writeFileSync(join(sessions, 'broken', name as string), 'not json')
		expect(sessionsSharingCheckout(sessions, made.path, 'one').sort()).toEqual(['broken', 'fork'])
	})
})

describe('opening the copy', () => {
	it('refuses a folder that is gone, and one that is not this repository’s worktree', async () => {
		const { root, project, create } = fixture()
		const made = await create('one')
		rmSync(made.path, { recursive: true, force: true })
		await expect(openConversationCheckout(project, made)).rejects.toMatchObject({ missing: true })
		// Something else put where it was, naming itself a worktree.
		mkdirSync(made.path, { recursive: true })
		writeFileSync(join(made.path, '.git'), `gitdir: ${join(root, 'elsewhere')}\n`)
		await expect(openConversationCheckout(project, made)).rejects.toMatchObject({ missing: true })
		await expect(openConversationCheckout(project, { ...made, path: project })).rejects.toThrow()
	})

	it('keeps the person’s own settings with the project folder', async () => {
		const { project, create } = fixture()
		const made = await create('one')
		const folder = await openConversationCheckout(project, made)
		expect(folder).toBe(made.path)
		expect(localSettingsPath(folder)).toBe(localSettingsPath(project))
	})
})

describe('removing and putting back', () => {
	it('keeps a copy with work in it, and puts a removed one back on its branch', async () => {
		const { options, create, sessions } = fixture()
		const made = await create('one')
		const dirs = [join(sessions, 'one')]
		writeFileSync(join(made.path, 'work.txt'), 'only here\n')
		await expect(removeConversationCheckout(options, made, dirs)).resolves.toBeDefined()
		expect(readFileSync(join(made.path, 'work.txt'), 'utf8')).toBe('only here\n')

		rmSync(join(made.path, 'work.txt'))
		git(made.path, 'switch', '-q', '-c', 'renamed')
		await expect(removeConversationCheckout(options, made, dirs)).resolves.toBeUndefined()
		expect(existsSync(made.path)).toBe(false)
		const noted = readCheckoutRecord(dirs[0] as string)
		expect(noted?.on).toBe('renamed')
		await restoreConversationCheckout(options, noted as NonNullable<typeof noted>)
		expect(git(made.path, 'symbolic-ref', '--short', 'HEAD')).toBe('renamed')
	})

	it('leaves alone what now stands at its path', async () => {
		const { options, create } = fixture()
		const made = await create('one')
		rmSync(made.path, { recursive: true, force: true })
		mkdirSync(made.path, { recursive: true })
		writeFileSync(join(made.path, 'theirs.txt'), 'not Namzu’s\n')
		await expect(removeConversationCheckout(options, made, [])).resolves.toMatch(
			/not this repository/,
		)
		expect(existsSync(join(made.path, 'theirs.txt'))).toBe(true)
	})

	it('leaves nothing behind when the branch asked for is not there', async () => {
		const { project, options, sessions } = fixture()
		const before = git(project, 'branch', '--list')
		await expect(
			createConversationCheckout({
				...options,
				sessionDir: join(sessions, 'one'),
				baseBranch: 'gone',
			}),
		).rejects.toThrow()
		expect(readCheckoutRecord(join(sessions, 'one'))).toBeUndefined()
		expect(git(project, 'branch', '--list')).toBe(before)
	})
})
