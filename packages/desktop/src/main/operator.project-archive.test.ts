import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { archivableChats } from '../renderer/project-row-model.js'
import type { DesktopEvent } from '../shared/protocol.js'
import { DesktopConversationStore } from './desktop-conversation-store.js'
import { Operator } from './operator.js'
import { RuntimeClient } from './rpc-client.js'

const owners: Operator[] = []
const directories: string[] = []
afterEach(async () => {
	vi.restoreAllMocks()
	await Promise.all(owners.splice(0).map((owner) => owner.close()))
	await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

/** A promise and the call that settles it. */
function signal() {
	let resolve = () => {}
	const promise = new Promise<void>((done) => {
		resolve = done
	})
	return { promise, resolve: () => resolve() }
}

/** A project with one saved conversation that was sent something, as the last run left it. */
async function setup(
	env: NodeJS.ProcessEnv,
	view: { overview?: true; replied?: true } = { replied: true },
) {
	const root = await mkdtemp(join(tmpdir(), 'namzu-desktop-project-archive-'))
	directories.push(root)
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
					...view,
				},
				runtimeSessionId: 'runtime-saved',
				hasPrompted: true,
				draft: '',
			},
		],
		projectDrafts: [],
		attachments: [],
	})
	const events: DesktopEvent[] = []
	const asked = signal()
	const settled = signal()
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: { ...process.env, ...env },
		},
		(event) => {
			events.push(event)
			if (event.kind === 'permission') asked.resolve()
			if (event.kind === 'state' && !event.running) settled.resolve()
		},
		root,
	)
	owners.push(owner)
	const project = await owner.openProject(process.cwd())
	/** What the project row asks about: this window has loaded none of the conversations. */
	const counted = async () =>
		archivableChats(await owner.listConversations(project.id, true), project.id).map(
			(row) => row.id,
		)
	return { owner, project, root, counted, events, asked, settled }
}

/** The saved conversation's log is under the runtime id; its tab's own id has none. */
const ROWS = JSON.stringify([
	{ id: 'runtime-saved', title: 'Saved title', updatedAt: '2026-10-04T00:00:00.000Z' },
])
const REPLACED = {
	FIXTURE_ARCHIVE: 'missing-unsaved',
	FIXTURE_LIST_ROWS: ROWS,
	FIXTURE_ARCHIVED_ROWS: ROWS,
}
const notes = [{ name: 'notes.txt', bytes: new TextEncoder().encode('unsent notes') }]

for (const kind of ['Overview', 'ordinary conversation'] as const) {
	it.each(['words', 'files', 'both'])(
		`keeps %s in a never-sent ${kind} during project archive`,
		async (contents) => {
			const { owner, project, root, counted } = await setup({ FIXTURE_ARCHIVE: 'missing-unsaved' })
			const unsent =
				kind === 'Overview'
					? await owner.openOverview(project.id)
					: await owner.newConversation(project.id)
			const draft = contents === 'files' ? '' : 'the plan, not sent yet'
			if (draft) owner.saveDraft(unsent.id, draft)
			const files =
				contents === 'words'
					? []
					: owner.addAttachments(unsent.id, [
							{ name: 'notes.txt', bytes: new TextEncoder().encode('unsent notes') },
						])

			// The question counts what the answer will name.
			expect(await counted()).toEqual(['saved'])
			expect(await owner.archiveProjectChats(project.id, { stopRunning: false })).toEqual({
				archived: 1,
				skipped: 0,
			})

			expect(owner.draft(unsent.id)).toBe(draft)
			expect(owner.attachments(unsent.id)).toEqual(files)
			owner.flushDrafts()
			expect(new DesktopConversationStore(root).read()).toMatchObject({
				conversations: [{ view: { id: unsent.id }, draft }],
				attachments: files.map((view) => ({ ownerId: unsent.id, view })),
			})
		},
	)
}

it('counts an Overview that was sent something and never answered, before its history is read', async () => {
	const { counted } = await setup(
		{
			FIXTURE_LIST_ROWS: JSON.stringify([
				{ id: 'saved', title: 'Saved title', updatedAt: '2026-10-04T00:00:00.000Z' },
			]),
		},
		{ overview: true },
	)
	expect(await counted()).toEqual(['saved'])
})

for (const [how, opened] of [
	['the whole project', false],
	['the whole project', true],
	['that conversation alone', false],
] as const) {
	it(`gives back the draft and files after archiving ${how}, under the id that was archived (opened: ${opened})`, async () => {
		const { owner, project, counted } = await setup(REPLACED, { overview: true })
		expect(await counted()).toEqual(['saved'])
		if (opened) {
			await owner.openConversation(project.id, 'saved')
			await owner.readyConversation(project.id, 'saved')
		}
		owner.saveDraft('saved', 'the follow-up')
		const files = owner.addAttachments('saved', notes)

		if (how === 'the whole project')
			expect(await owner.archiveProjectChats(project.id, { stopRunning: false })).toEqual({
				archived: 1,
				skipped: 0,
			})
		else expect(await owner.removeConversation('saved')).toMatchObject({ archived: true })

		expect((await owner.archivedConversations(project.id)).map((row) => row.id)).toEqual([
			'runtime-saved',
		])
		const restored = await owner.restoreConversation('runtime-saved')
		expect(owner.draft(restored.id)).toBe('the follow-up')
		expect(owner.attachments(restored.id)).toEqual(files)
	})
}

it('leaves a conversation alone whose follow-up waits under an id that has no log', async () => {
	const { owner, project, asked, settled } = await setup(REPLACED, { overview: true })
	await owner.openConversation(project.id, 'saved')
	await owner.readyConversation(project.id, 'saved')
	owner.send('saved', 'the first message')
	await asked.promise
	const files = owner.addAttachments('saved', notes)
	owner.send('saved', 'the follow-up', { attachmentIds: files.map((file) => file.id) })
	await owner.cancel('saved')
	await settled.promise

	expect(await owner.archiveProjectChats(project.id, { stopRunning: false })).toEqual({
		archived: 0,
		skipped: 1,
	})
	expect((await owner.openConversation(project.id, 'saved')).thread?.queuedItems).toMatchObject([
		{ prompt: 'the follow-up', attachments: files },
	])
})

it('keeps a follow-up and file when the first message never reached the log', async () => {
	const { owner, project } = await setup({ FIXTURE_ARCHIVE: 'missing' }, { overview: true })
	owner.saveDraft('saved', 'the follow-up')
	const files = owner.addAttachments('saved', notes)

	expect(await owner.archiveProjectChats(project.id, { stopRunning: false })).toEqual({
		archived: 0,
		skipped: 1,
	})
	expect(owner.draft('saved')).toBe('the follow-up')
	expect(owner.attachments('saved')).toEqual(files)
})

it('keeps words written while the archive request is out', async () => {
	const { owner, project } = await setup({ FIXTURE_ARCHIVE: 'missing-unsaved' })
	const unsent = await owner.openOverview(project.id)
	const request = RuntimeClient.prototype.request
	vi.spyOn(RuntimeClient.prototype, 'request').mockImplementation(function (
		this: RuntimeClient,
		...args
	) {
		const pending = request.apply(this, args)
		const [method, params] = args
		if (
			method === 'namzu/conversations/archive' &&
			(params as { sessionId: string }).sessionId === unsent.id
		)
			owner.saveDraft(unsent.id, 'written late')
		return pending
	})

	await owner.archiveProjectChats(project.id, { stopRunning: false })
	expect(owner.draft(unsent.id)).toBe('written late')
})

it.each([
	['stopped before an answer', 1],
	['refused before it arrived', 0],
] as const)(
	'tells a window that never read the conversation what a first message left: %s',
	async (fate, archivable) => {
		const { owner, project, events, asked, settled } = await setup({ FIXTURE_ARCHIVE: 'missing' })
		const chat = await owner.openOverview(project.id)
		const stopped = fate === 'stopped before an answer'
		owner.send(chat.id, stopped ? 'the first message' : 'Reject turn with fixture')
		if (stopped) {
			await asked.promise
			await owner.cancel(chat.id)
		}
		await settled.promise

		const rows = events.flatMap((event) =>
			event.kind === 'conversation-updated' && event.sessionId === chat.id ? [event.view] : [],
		)
		expect(archivableChats([rows.at(-1) ?? chat], project.id)).toHaveLength(archivable)
	},
)

/** The requests a removal makes of the engine, in order; `ending` runs while the servers end. */
function removalRequests(ending: () => void = () => {}) {
	const order: string[] = []
	const request = RuntimeClient.prototype.request
	const spy = vi.spyOn(RuntimeClient.prototype, 'request').mockImplementation(function (
		this: RuntimeClient,
		method,
		params,
		timeout,
	) {
		const name = /^namzu\/(?:jobs\/(stop-servers|list)|conversations\/(archive))$/.exec(method)
		if (name) order.push(name[1] ?? name[2] ?? '')
		if (name?.[1] === 'stop-servers') ending()
		return request.call(this, method, params, timeout)
	})
	return { order, spy }
}

it('ends the servers of a conversation the watch archives, and goes on where the engine cannot', async () => {
	const { owner } = await setup({ FIXTURE_ARCHIVE: '1' })
	const { order, spy } = removalRequests()

	// The fixture's engine has no method to end them.
	await expect(
		owner.removeConversation('saved', { stillWanted: () => true }),
	).resolves.toMatchObject({ archived: true })

	expect(spy).toHaveBeenCalledWith('namzu/jobs/stop-servers', { sessionId: 'runtime-saved' }, 8_000)
	// The jobs are listed, and the conversation archived, only once the servers have ended.
	expect(order[0]).toBe('stop-servers')
	expect(order).toContain('archive')
})

it('ends no server for a removal the person asked for', async () => {
	const { owner } = await setup({ FIXTURE_ARCHIVE: '1' })
	const { order } = removalRequests()
	await owner.removeConversation('saved')
	expect(order).not.toContain('stop-servers')
})

it('ends no server of a project conversation whose threads are still working', async () => {
	const { owner } = await setup({ FIXTURE_ARCHIVE: '1' }, { overview: true, replied: true })
	vi.spyOn(owner as unknown as { threadsNow(): Promise<number> }, 'threadsNow').mockResolvedValue(1)
	const { order } = removalRequests()
	await expect(owner.removeConversation('saved', { stillWanted: () => true })).rejects.toThrow(
		'Threads of this project are still working.',
	)
	expect(order).toEqual([])
})

it('archives nothing that stopped being wanted while its servers ended', async () => {
	const { owner } = await setup({ FIXTURE_ARCHIVE: '1' })
	let wanted = true
	const { order } = removalRequests(() => {
		wanted = false
	})
	await expect(owner.removeConversation('saved', { stillWanted: () => wanted })).rejects.toThrow(
		'This conversation changed while removing it.',
	)
	expect(order).not.toContain('archive')
	// The conversation is left whole: the person can still remove it.
	await expect(owner.removeConversation('saved')).resolves.toMatchObject({ archived: true })
})
