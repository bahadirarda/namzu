import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import type { DesktopEvent } from '../shared/protocol.js'
import { DesktopConversationStore } from './desktop-conversation-store.js'
import { Operator } from './operator.js'
import { RESTORE_ANSWER_MS } from './restore-projects.js'
import { tmpRoot } from './test-temp-root.js'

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

async function setup(
	blank: string[] = [],
	front: string[] = [],
	settingsEngineAfter?: () => Promise<void> | undefined,
	fixture: Record<string, string> = {},
	replied = false,
) {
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
					...(replied ? { replied: true } : {}),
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
			env: { ...process.env, FIXTURE_REQUEST_LOG: requests, ...fixture },
		},
		(event) => events.push(event),
		root,
		undefined,
		undefined,
		undefined,
		undefined,
		{
			conversationsOpen: () => new Set(front),
			...(settingsEngineAfter ? { settingsEngineAfter } : {}),
		},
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

it('knows which folders still to be connected are named by an id, a conversation or a path', async () => {
	const { owner, path, palPath } = await setup()
	owner.expectProjects([path, palPath])
	expect(owner.expectedAmong(['project', 7, null])).toEqual([path])
	expect(owner.expectedAmong(['pal-saved', 'project'])).toEqual([path, palPath])
	expect(owner.expectedAmong([palPath])).toEqual([palPath])
	expect(owner.expectedAmong(['unknown', {}])).toEqual([])
	owner.settleExpectedProject(path)
	expect(owner.expectedAmong(['project', 'saved', path])).toEqual([])
})

it('starts the app-wide engine only after what it waits for, once, and answers what was asked meanwhile', async () => {
	let letGo = () => {}
	const wait = vi.fn(
		() =>
			new Promise<void>((resolve) => {
				letGo = resolve
			}),
	)
	const { owner, path, asked } = await setup([], [], wait)
	const starts = () => asked().filter((row) => row.method === 'initialize').length
	const pals = owner.listPals()
	const host = owner.startSchedulerHost()
	// A project's own engine does not wait for it.
	await owner.openProject(path)
	expect(starts()).toBe(1)
	letGo()
	await host
	await pals.catch(() => undefined)
	expect(starts()).toBe(2)
	expect(wait).toHaveBeenCalledTimes(1)
})

it('starts no app-wide engine when what it waits for ends with the app closing', async () => {
	let letGo = () => {}
	const { owner, asked } = await setup(
		[],
		[],
		() =>
			new Promise<void>((resolve) => {
				letGo = resolve
			}),
	)
	const host = expect(owner.startSchedulerHost()).rejects.toBeInstanceOf(ExpectedHostAnswer)
	const closed = owner.close()
	letGo()
	await Promise.all([host, closed])
	expect(asked()).toEqual([])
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
	await rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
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

it('opens a project that was said to be gone once its turn comes and its folder is back', async () => {
	const { owner, path } = await setup()
	await rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
	owner.expectProjects([path])
	owner.settleExpectedProject(path)
	// Said before the restore has come to it: what its row offers is not refused.
	expect(owner.missingProject('project')).toMatchObject({ path })
	mkdirSync(path)
	await owner.openProject(path)
	owner.settleExpectedProject(path)
	const [listed, ...others] = owner.projectsForWindow()
	expect(others).toEqual([])
	expect(listed).toMatchObject({ id: 'project', status: 'ready' })
	expect(listed?.missing).toBeUndefined()
	expect(owner.missingProject('project')).toBeUndefined()
})

it('gives a located folder the missing project\u2019s id, so its conversations come along', async () => {
	const { owner, path } = await setup()
	const moved = tmpRoot('namzu-expected-moved-')
	directories.push(moved)
	await rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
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
	await rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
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
	await rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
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
	await rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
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
	await rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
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

it('does what was asked of a waiting project once its restore is over, however that ends', async () => {
	const { owner, path, palPath } = await setup()
	owner.expectProjects([path, palPath])
	const byProject = owner.untilRestored(['project'])
	// A conversation of it names it as well, and only it: the other folder is not waited for.
	const byConversation = owner.untilRestored(['saved'])
	const gone = vi.fn()
	void byProject.then(gone)
	await owner.openProject(path)
	expect(gone).not.toHaveBeenCalled()
	owner.restoreAnswered(path)
	await Promise.all([byProject, byConversation])
	const failed = owner.untilRestored(['pal-project'])
	owner.settleExpectedProject(palPath)
	await failed
	// Nothing is on its way any more.
	await owner.untilRestored(['project', 'pal-project', 'nobody'])
})

it('lets a window read a conversation once its project is there, and only from a trusted folder', async () => {
	const { owner, path } = await setup()
	owner.expectProjects([path])
	const readable = owner.untilReadable('project')
	const read = vi.fn()
	void readable.then(read)
	await owner.openProject(path)
	expect(read).not.toHaveBeenCalled()
	owner.restoreAnswered(path)
	await readable

	const mark = join(tmpRoot('namzu-expected-untrusted-'), 'untrusted')
	directories.push(join(mark, '..'))
	writeFileSync(mark, '')
	const strange = await setup([], ['saved'], undefined, { FIXTURE_UNTRUSTED_FILE: mark })
	strange.owner.expectProjects([strange.path, strange.palPath])
	const refused = expect(strange.owner.untilReadable('project')).rejects.toThrow(ExpectedHostAnswer)
	await strange.owner.openProject(strange.path)
	strange.owner.restoreAnswered(strange.path)
	await refused
	// Nothing of it was read for the pane it is in front of either.
	expect(strange.reads()).toEqual([])
	// One that is gone is refused too.
	await rm(strange.palPath, { recursive: true, force: true })
	strange.owner.settleExpectedProject(strange.palPath)
	await expect(strange.owner.untilReadable('pal-project')).rejects.toThrow(ExpectedHostAnswer)
})

it('reads and opens a conversation once for what a window asks of it while its project connects', async () => {
	const { owner, path, reads, asked } = await setup([], ['saved'])
	owner.expectProjects([path])
	const readable = () => owner.untilReadable('project')
	const answers = Promise.all([
		readable().then(() => owner.openConversation('project', 'saved')),
		readable().then(() => owner.providers('project', 'saved')),
		readable().then(() => owner.readyConversation('project', 'saved')),
	])
	await owner.openProject(path)
	owner.restoreAnswered(path)
	await answers
	expect(reads()).toEqual(['runtime-saved'])
	expect(asked().filter((row) => row.method === 'session/load')).toHaveLength(1)
})

it('waits for a folder that does not answer no longer than the limit', async () => {
	const { owner, path } = await setup()
	owner.expectProjects([path])
	vi.useFakeTimers()
	try {
		const gone = vi.fn()
		void owner.untilRestored(['project']).then(gone)
		await vi.advanceTimersByTimeAsync(RESTORE_ANSWER_MS - 1)
		expect(gone).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(1)
		expect(gone).toHaveBeenCalledOnce()
	} finally {
		vi.useRealTimers()
	}
})

it('knows a waiting project the person sees in the list, so that its own settings can be read', async () => {
	const { owner, path } = await setup()
	expect(owner.listedProject('project')).toBeUndefined()
	owner.expectProjects([path])
	expect(owner.listedProject('project')).toMatchObject({ path, status: 'connecting' })
	await owner.openProject(path)
	expect(owner.listedProject('project')).toMatchObject({ path, status: 'ready' })
	expect(owner.listedProject(7)).toBeUndefined()
})

it('opens a closed tab again once the project it belongs to is there', async () => {
	const { owner, path } = await setup()
	owner.expectProjects([path])
	const admitted = owner.admitClosedConversation('saved', false)
	await owner.openProject(path)
	await owner.trust('project')
	await owner.listConversations('project')
	owner.restoreAnswered(path)
	owner.settleExpectedProject(path)
	expect(await admitted).toBe(true)
})

it('asks every project a start still brings back for its worktrees', async () => {
	const { owner, path, palPath, asked } = await setup([], [], undefined, {
		FIXTURE_CHECKOUT: 'fail',
		FIXTURE_WORKTREE_MANAGEMENT: '1',
	})
	owner.expectProjects([path, palPath])
	// A Pal's folder has none to show and is not waited for.
	const inventory = owner.worktreeInventory()
	await owner.openProject(path)
	owner.restoreAnswered(path)
	await inventory
	expect(asked().filter((row) => row.method === 'namzu/worktrees/list')).toHaveLength(1)
})

it('names the conversation a task goes on in as the window does, before its project is there', async () => {
	const { owner, path } = await setup([], [], undefined, {
		FIXTURE_SCHEDULE: JSON.stringify({
			jobs: {
				v: 1,
				jobs: [
					{
						id: '01920000-0000-7000-8000-00000000000a',
						name: 'digest',
						state: 'active',
						schedule: 'Every day at 09:00',
						tz: 'UTC',
						conversation: 'runtime-saved',
						folder: '/x',
					},
				],
				problems: [],
			},
		}),
	})
	owner.expectProjects([path])
	expect((await owner.scheduleJobs())?.jobs[0]?.conversation).toBe('saved')
})

it('refuses what is asked ahead of a conversation whose journal is gone as an answer, not as a fault', async () => {
	const { owner, path } = await setup(
		[],
		[],
		undefined,
		{ FIXTURE_HISTORY_MODE: 'unjournaled' },
		true,
	)
	await owner.openProject(path)
	// The opening tells the window, which closes the tab; these two are asked beside it.
	for (const read of [
		() => owner.providers('project', 'saved'),
		() => owner.readyConversation('project', 'saved'),
	])
		await expect(read()).rejects.toBeInstanceOf(ExpectedHostAnswer)
})
