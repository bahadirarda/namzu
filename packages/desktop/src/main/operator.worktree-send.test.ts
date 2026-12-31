import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import type { PermissionView } from '../shared/protocol.js'
import { Operator } from './operator.js'

const operators: Operator[] = []
const directories: string[] = []
afterEach(async () => {
	await Promise.all(operators.splice(0).map((owner) => owner.close()))
	for (const directory of directories.splice(0))
		rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
})

/** A linked worktree as far as the app looks: its `.git` file and the entry that points back. */
function copy(root: string) {
	const path = join(root, 'copy')
	mkdirSync(path)
	mkdirSync(join(root, 'admin'))
	writeFileSync(join(path, '.git'), 'gitdir: ../admin\n')
	writeFileSync(join(root, 'admin', 'gitdir'), join(path, '.git'))
	return { path, folder: path, label: 'copy', branch: 'namzu/copy' }
}

async function setup(checkout: 'ok' | 'fail', setupFailure?: string) {
	const root = mkdtempSync(join(tmpdir(), 'namzu-worktree-send-'))
	directories.push(root)
	const log = join(root, 'requests')
	let reviewed: (request: PermissionView) => void = () => {}
	const review = new Promise<PermissionView>((resolve) => {
		reviewed = resolve
	})
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: {
				...process.env,
				FIXTURE_REQUEST_LOG: log,
				FIXTURE_CHECKOUT:
					checkout === 'ok' ? JSON.stringify({ ...copy(root), setupFailure }) : 'fail',
			},
		},
		(event) => {
			if (event.kind === 'permission') reviewed(event.request)
		},
	)
	operators.push(owner)
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const asked = (method: string) =>
		readFileSync(log, 'utf8')
			.split('\n')
			.filter((line) => line.includes(`"method":"${method}"`))
	return { owner, id: session.id, asked, review }
}

it('sends nothing and keeps the written words when the worktree cannot be made', async () => {
	const { owner, id, asked } = await setup('fail')
	owner.saveDraft(id, 'Do this on a branch')
	await expect(owner.send(id, 'Do this on a branch', { worktree: {} })).rejects.toMatchObject({
		message: expect.stringContaining('No worktree could be made here.'),
		notSent: true,
	})
	expect(owner.draft(id)).toBe('Do this on a branch')
	expect(asked('session/prompt')).toEqual([])
})

it('refuses a second send while the worktree is made, and sends the first once', async () => {
	const { owner, id, asked, review } = await setup('ok')
	const first = owner.send(id, 'Do this on a branch', { worktree: {} })
	expect(() => owner.send(id, 'Do this on a branch', { worktree: {} })).toThrow('still busy')
	await first
	await review
	expect(asked('namzu/conversations/checkout')).toHaveLength(1)
	expect(asked('session/prompt')).toHaveLength(1)
})

it('keeps the message in the box when Stop is pressed while the worktree is made', async () => {
	const { owner, id, asked } = await setup('ok')
	owner.saveDraft(id, 'Do this on a branch')
	const sending = owner.send(id, 'Do this on a branch', { worktree: {} })
	const stopped = owner.cancel(id)
	await expect(sending).rejects.toMatchObject({ notSent: true })
	await stopped
	expect(owner.draft(id)).toBe('Do this on a branch')
	expect(asked('session/prompt')).toEqual([])
})

it('holds the message once when the new worktree’s setup failed, and sends it the next time', async () => {
	const { owner, id, asked, review } = await setup('ok', 'pnpm install exited with 1')
	owner.saveDraft(id, 'Do this on a branch')
	await expect(owner.send(id, 'Do this on a branch', { worktree: {} })).rejects.toMatchObject({
		notSent: true,
	})
	expect(owner.draft(id)).toBe('Do this on a branch')
	expect(asked('session/prompt')).toEqual([])
	await owner.send(id, 'Do this on a branch', { worktree: {} })
	await review
	expect(asked('namzu/conversations/checkout')).toHaveLength(1)
	expect(asked('session/prompt')).toHaveLength(1)
})
