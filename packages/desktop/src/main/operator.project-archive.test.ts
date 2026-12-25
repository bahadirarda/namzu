import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { archivableChats } from '../renderer/project-row-model.js'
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
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: { ...process.env, ...env },
		},
		() => {},
		root,
	)
	owners.push(owner)
	const project = await owner.openProject(process.cwd())
	/** What the project row asks about: this window has loaded none of the conversations. */
	const counted = async () =>
		archivableChats(await owner.listConversations(project.id, true), project.id).map(
			(row) => row.id,
		)
	return { owner, project, root, counted }
}

const notes = [{ name: 'notes.txt', bytes: new TextEncoder().encode('unsent notes') }]

for (const kind of ['Overview', 'ordinary conversation'] as const) {
	it(`keeps the words and files of a never-sent ${kind} when the project’s conversations are archived`, async () => {
		const { owner, project, root, counted } = await setup({ FIXTURE_ARCHIVE: 'missing-unsaved' })
		const unsent =
			kind === 'Overview'
				? await owner.openOverview(project.id)
				: await owner.newConversation(project.id)
		owner.saveDraft(unsent.id, 'the plan, not sent yet')
		const [file] = owner.addAttachments(unsent.id, [
			{ name: 'notes.txt', bytes: new TextEncoder().encode('unsent notes') },
		])

		// The question counts what the answer will name.
		expect(await counted()).toEqual(['saved'])
		expect(await owner.archiveProjectChats(project.id, { stopRunning: false })).toEqual({
			archived: 1,
			skipped: 0,
		})

		expect(owner.draft(unsent.id)).toBe('the plan, not sent yet')
		expect(owner.attachments(unsent.id)).toEqual([file])
		owner.flushDrafts()
		expect(new DesktopConversationStore(root).read()?.conversations).toMatchObject([
			{ view: { id: unsent.id }, draft: 'the plan, not sent yet' },
		])
	})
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
