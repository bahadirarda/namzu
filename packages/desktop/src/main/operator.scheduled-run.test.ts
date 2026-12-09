import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { Operator } from './operator.js'
import { createScratchWorkspace } from './scratch-workspace.js'

const owners: Operator[] = []
const directories: string[] = []
afterEach(async () => {
	await Promise.all(owners.splice(0).map((owner) => owner.close()))
	await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })))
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
async function setup(folderFor: (userData: string) => Promise<string | undefined>) {
	const userData = await mkdtemp(join(tmpdir(), 'namzu-scheduled-run-'))
	directories.push(userData)
	const folder = await folderFor(userData)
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
		await rm(path, { recursive: true, force: true })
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
