import { existsSync, readFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import type { DesktopEvent } from '../shared/protocol.js'
import { DesktopConversationStore } from './desktop-conversation-store.js'
import { Operator } from './operator.js'
import { tmpRoot } from './test-temp-root.js'

const owners: Operator[] = []
const directories: string[] = []
afterEach(async () => {
	await Promise.all(owners.splice(0).map((owner) => owner.close()))
	await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

async function setup(blank: string[] = [], front: string[] = []) {
	const requests = join(tmpRoot('namzu-expected-log-'), 'requests')
	const root = tmpRoot('namzu-expected-')
	const path = tmpRoot('namzu-expected-folder-')
	const palPath = tmpRoot('namzu-expected-pal-')
	directories.push(root, path, palPath, join(requests, '..'))
	new DesktopConversationStore(root).write({
		version: 1,
		projects: [
			{ id: 'project', path },
			{ id: 'pal-project', path: palPath },
		],
		conversations: [
			{
				view: {
					id: 'saved',
					projectId: 'project',
					title: 'Saved title',
					updatedAt: '2026-10-04T00:00:00.000Z',
				},
				runtimeSessionId: 'runtime-saved',
				hasPrompted: true,
				draft: '',
			},
			{
				view: {
					id: 'pal-saved',
					projectId: 'pal-project',
					title: 'Pal talk',
					updatedAt: '2026-10-04T00:00:00.000Z',
					palId: 'pal-1',
				},
				runtimeSessionId: 'runtime-pal',
				hasPrompted: true,
				draft: '',
			},
			...blank.map((id) => ({
				view: {
					id,
					projectId: 'project',
					title: 'New conversation',
					updatedAt: '2026-10-05T00:00:00.000Z',
				},
				runtimeSessionId: `runtime-${id}`,
				hasPrompted: false,
				draft: 'half a thought',
			})),
		],
		projectDrafts: [],
		attachments: [],
	})
	const events: DesktopEvent[] = []
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: { ...process.env, FIXTURE_REQUEST_LOG: requests },
		},
		(event) => events.push(event),
		root,
		undefined,
		undefined,
		undefined,
		undefined,
		{ conversationsOpen: () => new Set(front) },
	)
	owners.push(owner)
	/** What the engine has been asked so far, as far as it has written it down. */
	const asked = (): { method: string; params?: { sessionId?: string } }[] =>
		existsSync(requests)
			? readFileSync(requests, 'utf8')
					.split('\n')
					.filter(Boolean)
					.map((line) => JSON.parse(line))
			: []
	const reads = () =>
		asked()
			.filter((row) => row.method === 'namzu/conversations/history')
			.map((row) => row.params?.sessionId)
	return { owner, path, palPath, events, reads, asked }
}

it('lists a folder that is waiting to reopen as connecting, with the id it will connect under', async () => {
	const { owner, path, palPath } = await setup()
	expect(owner.projectsForWindow()).toEqual([])
	owner.expectProjects([path, palPath, '/never/saved'])
	const listed = owner.projectsForWindow()
	expect(listed.map((item) => [item.id, item.status])).toEqual([
		['project', 'connecting'],
		['pal-project', 'connecting'],
	])
	expect(listed[1]?.palId).toBe('pal-1')
	// The real connection replaces the placeholder, never duplicates it.
	await owner.openProject(path)
	expect(owner.projectsForWindow().filter((item) => item.path === path)).toHaveLength(1)
	expect(owner.projectsForWindow().find((item) => item.path === path)?.status).toBe('ready')
	// listProjects (what projects.json is written from) never carries a placeholder.
	expect(owner.listProjects().map((item) => item.path)).toEqual([path])
})

it('reports a folder that never connected as failed instead of leaving it connecting', async () => {
	const { owner, path, events } = await setup()
	owner.expectProjects([path])
	owner.settleExpectedProject(path)
	expect(events).toContainEqual(
		expect.objectContaining({
			kind: 'connection',
			project: expect.objectContaining({ id: 'project', status: 'error' }),
		}),
	)
	expect(owner.projectsForWindow()).toEqual([])
})

it('answers the saved views of the open tabs only', async () => {
	const { owner } = await setup()
	expect(owner.savedConversationViews(['saved', 'unknown']).map((item) => item.id)).toEqual([
		'saved',
	])
})

it('says of a saved view that nothing was ever sent in it, before its folder is connected', async () => {
	const { owner } = await setup(['blank'])
	const views = owner.savedConversationViews(['saved', 'blank'])
	expect(views.map((item) => [item.id, item.unsent])).toEqual([
		['saved', undefined],
		['blank', true],
	])
})

it('keeps a project whose folder is gone, marked as missing, instead of dropping it', async () => {
	const { owner, path, events } = await setup()
	await rm(path, { recursive: true, force: true })
	owner.expectProjects([path])
	owner.settleExpectedProject(path)
	const [listed] = owner.projectsForWindow()
	expect(listed).toMatchObject({
		id: 'project',
		path,
		status: 'error',
		error: 'Folder not found',
		missing: true,
	})
	expect(events).toContainEqual(
		expect.objectContaining({
			kind: 'connection',
			project: expect.objectContaining({ id: 'project', missing: true }),
		}),
	)
	// It is not a connection: projects.json must be told separately to keep it.
	expect(owner.listProjects()).toEqual([])
	expect(owner.missingProjectPaths()).toEqual([path])
})

it('gives a located folder the missing project\u2019s id, so its conversations come along', async () => {
	const { owner, path } = await setup()
	const moved = tmpRoot('namzu-expected-moved-')
	directories.push(moved)
	await rm(path, { recursive: true, force: true })
	owner.expectProjects([path])
	owner.settleExpectedProject(path)
	owner.expectRelocation(moved, 'project')
	const opened = await owner.openProject(moved)
	expect(opened.id).toBe('project')
	expect(opened.missing).toBeUndefined()
	// The row is now the connection, not the missing placeholder.
	expect(owner.projectsForWindow().filter((item) => item.id === 'project')).toHaveLength(1)
	expect(owner.missingProjectPaths()).toEqual([])
})

it('ignores a relocation for a project that is not missing', async () => {
	const { owner, path } = await setup()
	const other = tmpRoot('namzu-expected-other-')
	directories.push(other)
	owner.expectRelocation(other, 'project')
	expect((await owner.openProject(other)).id).not.toBe('project')
	expect(path).toBeTruthy()
})

it('removes a missing project without a connection, forgetting its saved conversations', async () => {
	const { owner, path, events } = await setup()
	await rm(path, { recursive: true, force: true })
	owner.expectProjects([path])
	owner.settleExpectedProject(path)
	const result = await owner.removeProject('project')
	expect(result).toMatchObject({
		projectId: 'project',
		sessionIds: ['saved'],
		trust: { state: 'not-connected' },
	})
	expect(owner.projectsForWindow()).toEqual([])
	expect(owner.savedConversationViews(['saved'])).toEqual([])
	expect(events).toContainEqual(expect.objectContaining({ kind: 'project-removed' }))
})

it('answers a draft read of a project that was just removed as expected, not as a fault', async () => {
	const { owner, path } = await setup()
	await rm(path, { recursive: true, force: true })
	owner.expectProjects([path])
	owner.settleExpectedProject(path)
	await owner.removeProject('project')
	expect(() => owner.draftSettings('project:project')).toThrow(ExpectedHostAnswer)
	await expect(owner.readDraftSettings('project:project')).rejects.toBeInstanceOf(
		ExpectedHostAnswer,
	)
	// A project nobody ever saved is still a fault.
	expect(() => owner.draftSettings('project:nobody')).toThrow('Unknown project.')
	expect(() => owner.draftSettings('project:nobody')).not.toThrow(ExpectedHostAnswer)
})

it('keeps the saved order whichever project connects, fails or goes missing first', async () => {
	const { owner, path, palPath } = await setup()
	const order = () => owner.projectsForWindow().map((item) => item.id)
	owner.expectProjects([path, palPath])
	owner.setProjectOrder([palPath, path])
	expect(order()).toEqual(['pal-project', 'project'])
	// The later one in the list connects first and the earlier one is still waiting.
	await owner.openProject(path)
	expect(order()).toEqual(['pal-project', 'project'])
	await owner.openProject(palPath)
	expect(order()).toEqual(['pal-project', 'project'])
	owner.settleExpectedProject(path)
	owner.settleExpectedProject(palPath)
	expect(order()).toEqual(['pal-project', 'project'])
})

it('lists a folder that turns missing where it was', async () => {
	const { owner, path, palPath } = await setup()
	await rm(path, { recursive: true, force: true })
	owner.expectProjects([path, palPath])
	owner.setProjectOrder([path, palPath])
	await owner.openProject(palPath)
	expect(owner.projectsForWindow().map((item) => item.id)).toEqual(['project', 'pal-project'])
	owner.settleExpectedProject(path)
	expect(owner.projectsForWindow().map((item) => item.id)).toEqual(['project', 'pal-project'])
})

it('answers the startup reads of a project that is waiting, missing or failed to open, without throwing', async () => {
	const { owner, path } = await setup()
	const owned = 'project:project'
	owner.expectProjects([path])
	// Waiting its turn in the restore: the window may already be asking.
	await expect(owner.providers('project')).resolves.toEqual({ available: [], selected: null })
	await expect(owner.harnesses('project')).resolves.toMatchObject({ engines: [] })
	expect(owner.attachments(owned)).toEqual([])
	expect(owner.draftSettings(owned)).toEqual({})
	// Failed to open although the folder is there.
	owner.settleExpectedProject(path)
	await expect(owner.providers('project')).resolves.toEqual({ available: [], selected: null })
	expect(owner.attachments(owned)).toEqual([])
	// Gone.
	await rm(path, { recursive: true, force: true })
	owner.expectProjects([path])
	owner.settleExpectedProject(path)
	await expect(owner.harnesses('project')).resolves.toMatchObject({ engines: [] })
	// A project nobody saved is still a real error.
	await expect(owner.providers('nobody')).rejects.toThrow()
})

it('forgets a failed-to-open entry once the same project connects', async () => {
	const { owner, path } = await setup()
	const unopened = (owner as unknown as { unopenedProjects: Map<string, unknown> }).unopenedProjects
	owner.expectProjects([path])
	owner.settleExpectedProject(path)
	expect(unopened.has('project')).toBe(true)
	await owner.openProject(path)
	expect(unopened.has('project')).toBe(false)
})

it('lists a chat folder that is waiting to reopen as a chat, never as a project', async () => {
	const root = tmpRoot('namzu-expected-scratch-')
	directories.push(root)
	const folders = ['2026-12-06-5b7949', '2026-12-07-fab58c'].map((name) =>
		join(root, 'scratch', name),
	)
	const real = join(root, 'a-real-project')
	new DesktopConversationStore(root).write({
		version: 1,
		projects: [
			...folders.map((path, index) => ({ id: `chat-${index}`, path })),
			{ id: 'real', path: real },
		],
		conversations: [],
		projectDrafts: [],
		attachments: [],
	})
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: { ...process.env },
		},
		() => undefined,
		root,
	)
	owners.push(owner)
	owner.expectProjects([...folders, real])
	const listed = owner.projectsForWindow()
	const shownAsProjects = listed.filter((item) => !item.isChat).map((item) => item.name)
	expect(shownAsProjects).toEqual(['a-real-project'])
	expect(listed.filter((item) => item.isChat && item.scratch)).toHaveLength(2)
	// After the restore gives up on folders that are gone, they are still chats.
	for (const path of folders) owner.settleExpectedProject(path)
	expect(
		owner
			.projectsForWindow()
			.filter((item) => !item.isChat)
			.map((item) => item.name),
	).toEqual(['a-real-project'])
})

it('reads and keeps the words of a saved conversation before its folder is connected', async () => {
	const { owner, path } = await setup(['blank'])
	owner.expectProjects([path])
	// A start draws this conversation's box before the engine is up.
	expect(owner.draft('blank')).toBe('half a thought')
	owner.saveDraft('blank', 'half a thought, and the rest')
	expect(owner.draft('blank')).toBe('half a thought, and the rest')
	const project = await owner.openProject(path)
	// The connected conversation takes the words written meanwhile.
	expect(owner.draft('blank')).toBe('half a thought, and the rest')
	expect(project.id).toBe('project')
})

it('does not answer a draft of a conversation whose folder nobody is bringing back', async () => {
	const { owner } = await setup(['blank'])
	expect(() => owner.draft('blank')).toThrow()
	expect(() => owner.saveDraft('blank', 'words')).toThrow()
})

it('reads the saved conversation in front as its engine connects, and reads it once', async () => {
	const { owner, path, reads, asked } = await setup([], ['saved'])
	const project = await owner.openProject(path)
	// The engine answers in the order it is asked, so what was asked before this list is written down.
	await owner.listConversations(project.id)
	expect(reads()).toEqual(['runtime-saved'])
	const methods = asked().map((row) => row.method)
	expect(methods.indexOf('namzu/conversations/history')).toBeLessThan(
		methods.indexOf('namzu/conversations/list'),
	)
	// The window's own read uses what was read.
	await owner.openConversation(project.id, 'saved')
	expect(reads()).toEqual(['runtime-saved'])
})

it('reads no conversation nobody has in front', async () => {
	const { owner, path, reads } = await setup()
	const project = await owner.openProject(path)
	await owner.listConversations(project.id)
	expect(reads()).toEqual([])
})
