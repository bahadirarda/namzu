import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import type { DesktopEvent } from '../shared/protocol.js'
import { DesktopConversationStore } from './desktop-conversation-store.js'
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
async function setup(env: NodeJS.ProcessEnv = {}) {
	const root = await mkdtemp(join(tmpdir(), 'namzu-desktop-move-'))
	const other = await mkdtemp(join(tmpdir(), 'namzu-desktop-move-target-'))
	directories.push(root, other)
	const log = join(root, 'requests.ndjson')
	const events: DesktopEvent[] = []
	new DesktopConversationStore(root).write({
		version: 1,
		projects: [{ id: 'project', path: process.cwd() }],
		conversations: [
			{
				view: {
					id: 'saved',
					projectId: 'project',
					title: 'Saved title',
					updatedAt: '2026-10-04T00:00:00.000Z',
					pinned: true,
				},
				runtimeSessionId: 'runtime-saved',
				hasPrompted: true,
				draft: 'half a sentence',
				draftSettings: { options: { effort: 'high' } },
				providerSelection: { provider: 'fixture', model: 'model' },
			},
		],
		projectDrafts: [],
		attachments: [],
	})
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: { ...process.env, FIXTURE_REQUEST_LOG: log, ...env },
		},
		(event) => events.push(event),
		root,
	)
	owners.push(owner)
	const project = await owner.openProject(process.cwd())
	const target = await owner.openProject(other)
	const requests = async () =>
		(await readFile(log, 'utf8'))
			.trim()
			.split('\n')
			.map((line) => JSON.parse(line) as { method: string; params?: Record<string, unknown> })
	return { owner, project, target, events, root, requests, other }
}

it('moves a conversation: the host copies it, the row takes the copy’s id in the new project and is unpinned', async () => {
	const { owner, project, target, events, root, requests, other } = await setup()
	await owner.listConversations(project.id)
	const result = await owner.moveConversations(['saved'], target.id)
	expect(result.failed).toEqual([])
	expect(result.moved).toHaveLength(1)
	const { from, view } = result.moved[0] as (typeof result.moved)[number]
	expect(from).toBe('saved')
	expect(view).toMatchObject({ projectId: target.id, title: 'Saved title' })
	expect(view.id).toMatch(/^moved-/)
	expect(view).not.toHaveProperty('pinned')
	const call = (await requests()).find((item) => item.method === 'namzu/conversations/move')
	expect(call?.params).toEqual({ sessionId: 'runtime-saved', targetCwd: other })
	expect(events).toContainEqual(
		expect.objectContaining({ kind: 'conversation-removed', sessionId: 'saved', archived: true }),
	)
	expect(events).toContainEqual(
		expect.objectContaining({ kind: 'conversation-updated', sessionId: view.id }),
	)
	// The draft and the settings stay with the conversation; the saved list follows the new id.
	expect(owner.draft(view.id)).toBe('half a sentence')
	expect(owner.draftSettings(view.id)).toMatchObject({ options: { effort: 'high' } })
	// The file is written off the main thread: what was queued is on disk before it is read.
	owner.flushDrafts()
	const saved = new DesktopConversationStore(root).read()
	expect(saved?.conversations.map((item) => item.view.id)).toEqual([view.id])
	expect(saved?.conversations[0]?.view.projectId).toBe(target.id)
	expect(saved?.conversations[0]?.runtimeSessionId).toBe(view.id)
	expect(saved?.conversations[0]?.view).not.toHaveProperty('pinned')
	// The old row is gone from its project.
	await expect(owner.setConversationPinned('saved', true)).rejects.toThrow()
})

it('moving into the project it is already in changes nothing and asks the host nothing', async () => {
	const { owner, project, requests } = await setup()
	await owner.listConversations(project.id)
	const result = await owner.moveConversations(['saved'], project.id)
	expect(result.moved).toEqual([])
	expect(result.failed).toEqual([
		expect.objectContaining({
			id: 'saved',
			reason: 'other',
			message: 'It is already in that project.',
		}),
	])
	expect((await requests()).some((item) => item.method === 'namzu/conversations/move')).toBe(false)
})

it('a host failure leaves the row exactly where it was', async () => {
	const { owner, project, target, root } = await setup({ FIXTURE_MOVE: 'fail' })
	await owner.listConversations(project.id)
	const result = await owner.moveConversations(['saved'], target.id)
	expect(result.moved).toEqual([])
	expect(result.failed[0]).toMatchObject({
		id: 'saved',
		message: 'The other folder could not be written.',
	})
	const kept = new DesktopConversationStore(root).read()?.conversations[0]
	expect(kept?.view).toMatchObject({ id: 'saved', projectId: project.id, pinned: true })
	expect(kept?.runtimeSessionId).toBe('runtime-saved')
	expect((await owner.setConversationPinned('saved', false)).projectId).toBe(project.id)
})

it('an unknown target project is refused before anything is asked of a host', async () => {
	const { owner, project, requests } = await setup()
	await owner.listConversations(project.id)
	await expect(owner.moveConversations(['saved'], 'nowhere')).rejects.toThrow()
	await expect(owner.moveConversations([], project.id)).rejects.toThrow('Invalid conversations.')
	await expect(owner.moveConversations(['saved', 'saved'], project.id)).rejects.toThrow(
		'Invalid conversations.',
	)
	expect((await requests()).some((item) => item.method === 'namzu/conversations/move')).toBe(false)
})

it('an engine that cannot move conversations is told to update', async () => {
	const { owner, project, target } = await setup({ FIXTURE_NO_MOVE: '1' })
	await owner.listConversations(project.id)
	const result = await owner.moveConversations(['saved'], target.id)
	expect(result.failed[0]?.message).toContain('Update Namzu')
})

it('a conversation that was never prompted is not moved', async () => {
	const { owner, project, target } = await setup()
	const fresh = await owner.newConversation(project.id)
	const result = await owner.moveConversations([fresh.id], target.id)
	expect(result.moved).toEqual([])
	expect(result.failed[0]?.message).toContain('Send a message first')
})

it('a list asked for before the move does not put the original back', async () => {
	const { owner, project, target } = await setup()
	await owner.listConversations(project.id)
	const { client } = (
		owner as unknown as {
			projects: Map<string, { client: { request(method: string): Promise<unknown> } }>
		}
	).projects.get(project.id) as { client: { request(method: string): Promise<unknown> } }
	const request = client.request.bind(client)
	let answer: (rows: unknown) => void = () => {}
	const held = new Promise<unknown>((resolve) => {
		answer = resolve
	})
	vi.spyOn(client, 'request').mockImplementation((...args) =>
		args[0] === 'namzu/conversations/list' ? held : request(...args),
	)
	const listing = owner.listConversations(project.id)
	expect((await owner.moveConversations(['saved'], target.id)).moved).toHaveLength(1)
	// Read before the original was archived, and under the id the engine keeps it by.
	answer([{ id: 'runtime-saved', title: 'Saved title', updatedAt: '2026-10-04T00:00:00.000Z' }])
	expect(await listing).toEqual([])
})
