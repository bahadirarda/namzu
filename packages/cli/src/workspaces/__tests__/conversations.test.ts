import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createUserMessage } from '@namzu/sdk'
import { describe, expect, it } from 'vitest'

import { recordTurn } from '../../__fixtures__/session-log.js'
import {
	listRecent,
	openSessions,
	startConversation,
	titleOf,
} from '../../integrations/sessions/store.js'
import { holdWorking } from '../../integrations/sessions/working.js'
import { namzuHomePath, resolveNamzuHome } from '../../integrations/state/home.js'
import { trustDir } from '../../integrations/trust/store.js'
import { workspaceConversations } from '../conversations.js'

/** What the agents screen does to a folder that no session of this process has open. */

function repository(): string {
	const repo = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-agents-repo-')))
	const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args])
	git('init', '-q')
	writeFileSync(join(repo, 'tracked.txt'), 'committed\n')
	git('add', 'tracked.txt')
	git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'first')
	return repo
}

function setupCommand(command: string): void {
	mkdirSync(resolveNamzuHome(), { recursive: true })
	writeFileSync(
		join(resolveNamzuHome(), 'config.yaml'),
		`worktrees:\n  setupCommand: ${JSON.stringify(command)}\n`,
	)
}

async function conversation(cwd: string) {
	const sessions = await openSessions(cwd)
	const id = await startConversation(sessions)
	await recordTurn(sessions, id, [createUserMessage('billing work')])
	return { sessions, id }
}

describe('a new worktree from the agents screen', () => {
	it('is not made of a folder that was never trusted', async () => {
		const repo = repository()

		await expect(workspaceConversations(process.env).worktree(repo)).rejects.toThrow(
			'Trust that folder first',
		)
	})

	it('runs the setup command in the new worktree', async () => {
		const repo = repository()
		trustDir(repo)
		setupCommand('echo ready > made-by-setup')
		const problems: string[] = []

		const path = await workspaceConversations(process.env).worktree(repo, (line) =>
			problems.push(line),
		)

		expect(path).not.toBe(repo)
		expect(existsSync(join(path, 'made-by-setup'))).toBe(true)
		expect(existsSync(join(repo, 'made-by-setup'))).toBe(false)
		expect(problems).toEqual([])
	})

	it('says that the setup command failed, in one line, and still gives the worktree', async () => {
		const repo = repository()
		trustDir(repo)
		setupCommand('echo noise; exit 3')
		const problems: string[] = []

		const path = await workspaceConversations(process.env).worktree(repo, (line) =>
			problems.push(line),
		)

		expect(existsSync(join(path, 'tracked.txt'))).toBe(true)
		expect(problems).toEqual([
			"The worktree's setup command failed with exit code 3: echo noise; exit 3",
		])
	})
})

describe('a saved conversation named, copied, archived and deleted from the list', () => {
	it('acts on the one named, in its folder', async () => {
		const repo = repository()
		const { sessions, id } = await conversation(repo)
		const other = await conversation(repo)
		const store = workspaceConversations(process.env)

		await store.rename(repo, id, 'invoices')
		const copy = await store.fork(repo, id)
		await store.archive(repo, other.id)

		expect(await titleOf(sessions, id)).toBe('invoices')
		expect((await listRecent(sessions)).map((row) => row.id).sort()).toEqual([id, copy].sort())

		await store.remove(repo, id)

		expect((await listRecent(sessions)).map((row) => row.id)).toEqual([copy])
	})

	it('keeps a conversation that still has work running', async () => {
		const repo = repository()
		const { sessions, id } = await conversation(repo)
		const release = holdWorking(namzuHomePath(), id)

		await expect(workspaceConversations(process.env).remove(repo, id)).rejects.toThrow(
			'background work first',
		)
		release()

		expect((await listRecent(sessions)).map((row) => row.id)).toEqual([id])
	})
})
