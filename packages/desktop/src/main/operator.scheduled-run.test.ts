import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { DesktopConversationStore } from './desktop-conversation-store.js'
import { Operator } from './operator.js'
import { RuntimeClient } from './rpc-client.js'
import { createScratchWorkspace } from './scratch-workspace.js'

const owners: Operator[] = []
const directories: string[] = []
afterEach(async () => {
	await Promise.all(owners.splice(0).map((owner) => owner.close()))
	await Promise.all(
		directories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })),
	)
	vi.restoreAllMocks()
})

const ID = '01920000-0000-7000-8000-00000000000a'
const RUN = 'run-session-1'

const job = (folder: string | undefined) => ({
	id: ID,
	name: 'morning-brief',
	state: 'active',
	schedule: 'Every day at 09:00',
	tz: 'UTC',
	...(folder ? { folder } : {}),
	lastRun: {
		runId: 'r1',
		status: 'completed',
		endedAt: '2026-12-08T09:00:00.000Z',
		sessionId: RUN,
	},
})

/** An operator whose engine lists one conversation (the run) and one task working in `folder`. */
async function setup(folderFor: (userData: string) => Promise<string | undefined>, saved = false) {
	const userData = await mkdtemp(join(tmpdir(), 'namzu-scheduled-run-'))
	directories.push(userData)
	const folder = await folderFor(userData)
	if (saved && folder)
		new DesktopConversationStore(userData).write({
			version: 1,
			projects: [{ id: 'saved-project', path: folder }],
			conversations: [],
			projectDrafts: [],
			attachments: [],
		})
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: {
				...process.env,
				FIXTURE_LIST_ROWS: JSON.stringify([
					{ id: RUN, title: 'Morning brief', updatedAt: '2026-12-08T09:00:00.000Z' },
				]),
				FIXTURE_SCHEDULE: JSON.stringify({
					jobs: { v: 1, jobs: [job(folder)], problems: [] },
				}),
			},
		},
		() => {},
		userData,
	)
	owners.push(owner)
	return { owner, folder, userData }
}

it('opens the run of a task that works in a chat’s own folder, as a chat, with no project added', async () => {
	const { owner, folder } = await setup((userData) => createScratchWorkspace(userData))
	expect(owner.listProjects()).toHaveLength(0)
	const opening = await owner.openScheduledRun(RUN, folder)
	if (opening.kind !== 'opened') throw new Error(`not opened: ${opening.kind}`)
	expect(opening.conversation.id).toBe(RUN)
	expect(opening.project).toMatchObject({
		path: folder,
		isChat: true,
		scratch: true,
		trusted: true,
	})
	expect(owner.listProjects().filter((item) => !item.isChat)).toHaveLength(0)
})

it('finds the task by the run alone, for a click on a notification', async () => {
	const { owner, folder } = await setup((userData) => createScratchWorkspace(userData))
	const opening = await owner.openScheduledRun(RUN)
	expect(opening.kind).toBe('opened')
	expect(owner.listProjects().map((item) => item.path)).toEqual([folder])
})

it('reads a folder spelled differently on Windows as the project that is open', async () => {
	const { owner, folder } = await setup((userData) => createScratchWorkspace(userData))
	const chat = await owner.openProject(folder as string)
	const spelled = `${(folder as string).replace(/\//g, '\\')}\\`
	const opening = await owner.openScheduledRun(RUN, spelled)
	if (opening.kind !== 'opened') throw new Error(`not opened: ${opening.kind}`)
	expect(opening.project.id).toBe(chat.id)
	expect(owner.listProjects().map((item) => item.id)).toEqual([chat.id])
})

it('opens the run in the project a start still brings back, and connects its folder once', async () => {
	const { owner, folder } = await setup(async (userData) => {
		const path = join(userData, 'my-project')
		await mkdir(path)
		return path
	}, true)
	const path = folder as string
	owner.expectProjects([path])
	const opening = owner.openScheduledRun(RUN)
	// The schedule is read and the folder looked for before the folder is there.
	await owner.scheduleJobs()
	await owner.openProject(path)
	owner.restoreAnswered(path)
	expect(await opening).toMatchObject({ kind: 'opened', project: { id: 'saved-project' } })
	expect(owner.listProjects()).toHaveLength(1)
})

it('does not open a folder no task works in, and does not trust one that is not a chat folder', async () => {
	const { owner } = await setup((userData) => createScratchWorkspace(userData))
	expect(await owner.openScheduledRun(RUN, '/somewhere/else')).toEqual({ kind: 'not-found' })
	expect(owner.listProjects()).toHaveLength(0)

	const real = await setup(async (userData) => {
		const path = join(userData, 'my-project')
		await mkdir(path)
		return path
	})
	expect(await real.owner.openScheduledRun(RUN, real.folder)).toEqual({
		kind: 'not-a-project',
		folder: real.folder,
	})
	expect(real.owner.listProjects()).toHaveLength(0)
})

it('says a chat folder that was taken away is gone, and one without the app’s marker is not trusted', async () => {
	const gone = await setup(async (userData) => {
		const path = await createScratchWorkspace(userData)
		await rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
		return path
	})
	expect(await gone.owner.openScheduledRun(RUN, gone.folder)).toEqual({
		kind: 'folder-gone',
		folder: gone.folder,
	})

	const unmarked = await setup(async (userData) => {
		const path = await createScratchWorkspace(userData)
		await rm(join(path, '.desktop-scratch.json'))
		await writeFile(join(path, 'notes.txt'), 'x')
		return path
	})
	expect((await unmarked.owner.openScheduledRun(RUN, unmarked.folder)).kind).toBe('folder-gone')
	expect(unmarked.owner.listProjects()).toHaveLength(0)
})

it('lists the folders the schedule’s tasks work in, so the sweep can keep them', async () => {
	const { owner, folder } = await setup((userData) => createScratchWorkspace(userData))
	expect(await owner.scheduledFolders()).toEqual([folder])
})

/** A task that goes on in a conversation of the person's: it stays theirs, not a run's. */
async function withJob(extra: Record<string, unknown>, history: unknown[] = []) {
	const userData = await mkdtemp(join(tmpdir(), 'namzu-scheduled-run-'))
	directories.push(userData)
	const folder = await createScratchWorkspace(userData)
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: {
				...process.env,
				FIXTURE_LIST_ROWS: '[]',
				FIXTURE_SCHEDULE: JSON.stringify({
					jobs: { v: 1, jobs: [{ ...job(folder), lastRun: undefined, ...extra }], problems: [] },
					history: { v: 1, jobId: ID, entries: history, more: 0 },
				}),
			},
		},
		() => {},
		userData,
	)
	owners.push(owner)
	return { owner, folder }
}

const ended = { runId: 'r1', status: 'completed', endedAt: '2026-12-08T09:00:00.000Z' }

it.each([
	['the task goes on in it', { conversation: RUN }],
	[
		'the last run was a turn there',
		{ lastRun: { ...ended, sessionId: RUN, inConversation: true } },
	],
	[
		'a run is a turn there now',
		{ activeRun: { status: 'running', sessionId: RUN, inConversation: true } },
	],
])('does not call a conversation a scheduled run’s when %s', async (_why, extra) => {
	const { owner, folder } = await withJob(extra)
	const opening = await owner.openScheduledRun(RUN, folder)
	if (opening.kind !== 'opened') throw new Error(`not opened: ${opening.kind}`)
	expect(opening.conversation).not.toHaveProperty('scheduled')
})

it('does not call it one for an older run its task’s history says was a turn there', async () => {
	const { owner, folder } = await withJob({}, [
		{
			kind: 'run',
			at: '2026-12-01T09:00:00.000Z',
			runId: 'r0',
			status: 'completed',
			trigger: 'scheduled',
			startedAt: '2026-12-01T09:00:00.000Z',
			sessionId: RUN,
			inConversation: true,
		},
	])
	const opening = await owner.openScheduledRun(RUN, folder)
	if (opening.kind !== 'opened') throw new Error(`not opened: ${opening.kind}`)
	expect(opening.conversation).not.toHaveProperty('scheduled')
})

it.each([
	['a turn in the person’s conversation', true, false],
	['a run’s own conversation', undefined, true],
] as const)('labels what has news only when it is %s', async (_what, own, labelled) => {
	const { owner } = await setup((userData) => createScratchWorkspace(userData))
	const project = await owner.openProject(process.cwd())
	owner.markScheduledRunsUnread([RUN], own)
	const listed = (await owner.listConversations(project.id)).find((item) => item.id === RUN)
	if (!listed) throw new Error('not listed')
	expect(listed.scheduled === true).toBe(labelled)
})

it('names a task’s conversation by the id this app shows it under', async () => {
	const jobs = [
		{ ...job(undefined), conversation: 'engine-id', lastRun: undefined },
		{
			...job(undefined),
			id: '01920000-0000-7000-8000-00000000000b',
			lastRun: { ...ended, sessionId: 'engine-id', inConversation: true },
		},
	]
	const { owner } = await withJob({})
	const project = await owner.openProject(process.cwd())
	const shown = await owner.newConversation(project.id)
	const open = (
		owner as unknown as { conversations: Map<string, { runtimeSessionId: string }> }
	).conversations.get(shown.id)
	if (!open) throw new Error('no conversation')
	open.runtimeSessionId = 'engine-id'
	const request = RuntimeClient.prototype.request
	vi.spyOn(RuntimeClient.prototype, 'request').mockImplementation(function (
		this: RuntimeClient,
		method,
		params,
		timeout,
	) {
		if (method === 'namzu/schedule/jobs') return Promise.resolve({ v: 1, jobs, problems: [] })
		return request.call(this, method, params, timeout)
	})
	const answer = await owner.scheduleJobs()
	expect(answer?.jobs[0]?.conversation).toBe(shown.id)
	expect(answer?.jobs[1]?.lastRun?.sessionId).toBe(shown.id)
})

it('calls a run’s own conversation a scheduled one', async () => {
	const { owner, folder } = await withJob({ lastRun: { ...ended, sessionId: RUN } })
	const opening = await owner.openScheduledRun(RUN, folder)
	if (opening.kind !== 'opened') throw new Error(`not opened: ${opening.kind}`)
	expect(opening.conversation.scheduled).toBe(true)
})
