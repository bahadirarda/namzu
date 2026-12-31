import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { Operator } from './operator.js'

const owners: Operator[] = []
const directories: string[] = []
afterEach(async () => {
	await Promise.all(owners.splice(0).map((owner) => owner.close()))
	await Promise.all(
		directories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })),
	)
})

function open(directory: string, rows?: unknown[]) {
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: { ...process.env, ...(rows ? { FIXTURE_LIST_ROWS: JSON.stringify(rows) } : {}) },
		},
		() => {},
		directory,
	)
	owners.push(owner)
	return owner
}

it('lists a project’s chat with its own title and mark after a restart, not as a conversation named after its first message', async () => {
	const root = await mkdtemp(join(tmpdir(), 'namzu-desktop-project-chat-'))
	directories.push(root)
	const before = open(root)
	const project = await before.openProject(process.cwd())
	const chat = await before.openOverview(project.id)
	expect(chat.overview).toBe(true)
	await before.close()
	owners.splice(owners.indexOf(before), 1)

	// The engine's index knows the chat only by its first message.
	const after = open(root, [
		{
			id: chat.id,
			title: 'Please run two threads for the garden.',
			updatedAt: '2026-11-01T00:00:00.000Z',
		},
	])
	const reopened = await after.openProject(process.cwd())
	const listed = await after.listConversations(reopened.id)
	const found = listed.find((item) => item.id === chat.id)
	expect(found?.overview).toBe(true)
	expect(found?.title).toBe(chat.title)
})

it('leaves an ordinary conversation’s title and marks as the engine says them', async () => {
	const root = await mkdtemp(join(tmpdir(), 'namzu-desktop-project-chat-'))
	directories.push(root)
	const owner = open(root, [
		{ id: 'plain', title: 'Just a question', updatedAt: '2026-11-01T00:00:00.000Z' },
	])
	const project = await owner.openProject(process.cwd())
	const listed = await owner.listConversations(project.id)
	expect(listed.find((item) => item.id === 'plain')).toMatchObject({ title: 'Just a question' })
	expect(listed.find((item) => item.id === 'plain')?.overview).toBeUndefined()
})
