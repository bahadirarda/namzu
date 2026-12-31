import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DesktopEvent } from '../shared/protocol.js'
import { SLEEP_IDLE_MS } from './engine-sleep.js'
import { Operator } from './operator.js'

/** Development servers the person runs from the Browser pane, against the fixture engine. */

const owners: Operator[] = []
const directories: string[] = []
beforeEach(() => {
	// Only the clock is faked: processes and streams run for real.
	vi.useFakeTimers({ toFake: ['Date'] })
})
afterEach(async () => {
	vi.useRealTimers()
	await Promise.all(owners.splice(0).map((owner) => owner.close()))
	await Promise.all(
		directories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })),
	)
})

async function setup(more: Record<string, string> = {}) {
	const root = await mkdtemp(join(tmpdir(), 'namzu-dev-servers-'))
	const folder = await mkdtemp(join(tmpdir(), 'namzu-dev-servers-folder-'))
	directories.push(root, folder)
	const log = join(root, 'requests.ndjson')
	const waiting: {
		match: (event: DesktopEvent) => boolean
		resolve: (event: DesktopEvent) => void
	}[] = []
	/** The conversations a window shows, as the application would say. */
	const viewed = new Set<string>()
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: {
				...process.env,
				FIXTURE_REQUEST_LOG: log,
				FIXTURE_DEV_SERVERS: '1',
				...more,
			},
		},
		(event) => {
			for (const waiter of waiting.splice(0)) {
				if (waiter.match(event)) waiter.resolve(event)
				else waiting.push(waiter)
			}
		},
		root,
		undefined,
		undefined,
		undefined,
		undefined,
		{
			viewedConversations: () => viewed,
			engineSleep: {
				idleMs: SLEEP_IDLE_MS,
				minIdleMs: 1_000,
				cap: 100,
				underPressure: () => false,
			},
		},
	)
	owners.push(owner)
	const project = await owner.openProject(folder)
	const conversation = await owner.newConversation(project.id)
	const requests = async () =>
		(await readFile(log, 'utf8'))
			.trim()
			.split('\n')
			.map((line) => JSON.parse(line) as { method: string; params?: Record<string, unknown> })
	const next = (match: (event: DesktopEvent) => boolean) =>
		new Promise<DesktopEvent>((resolve) => waiting.push({ match, resolve }))
	const later = (ms: number) => vi.setSystemTime(Date.now() + ms)
	const card = () =>
		next((event) => event.kind === 'permission' && event.request.sessionId === conversation.id)
	return { owner, project, id: conversation.id, requests, next, later, card, viewed }
}

it('shows the question of a run although no reply is running, and hands the answer back', async () => {
	const { owner, id, card, requests, next } = await setup()
	const asked = card()

	await owner.devServerRun(id, 'web')

	const event = await asked
	if (event.kind !== 'permission') throw new Error('no card')
	expect(event.request.outsideTurn).toBe(true)
	const sent = (await requests()).find((request) => request.method === 'namzu/dev-servers/run')
	expect(sent?.params).toMatchObject({ name: 'web', permissionMode: 'prompt' })

	const settled = next((each) => each.kind === 'permission-cleared')
	owner.respondPermission(event.request.sessionId, event.request.id, { outcome: 'approve' })
	await settled
	await owner.devServers(id)
	expect((await requests()).find((request) => request.method === 'answered')?.params).toMatchObject(
		{ outcome: 'approve' },
	)
})

it('lists the server’s job and stays awake for it in a conversation nothing was sent in', async () => {
	const { owner, project, id, later, requests, card } = await setup()
	expect(await owner.jobs(id)).toEqual([])
	const asked = card()
	await owner.devServerRun(id, 'web')
	const event = await asked
	if (event.kind !== 'permission') throw new Error('no card')
	owner.respondPermission(id, event.request.id, { outcome: 'approve' })

	expect(await owner.jobs(id)).toMatchObject([{ id: 'job-web', status: 'running' }])
	expect((await owner.devServers(id))?.servers[0]).toMatchObject({ state: 'running', live: true })
	later(SLEEP_IDLE_MS + 1_000)
	expect(await owner.sleepProject(project.id, 'idle')).toBe(false)

	await owner.devServerStop(id, 'web')
	expect((await owner.devServers(id))?.servers[0]).toMatchObject({ state: 'stopped' })
	expect(await owner.sleepProject(project.id, 'idle')).toBe(true)

	// Read every few seconds while the pane is open: a sleeping engine is left asleep.
	const before = (await requests()).length
	expect(await owner.devServers(id)).toEqual({
		servers: [
			{ name: 'web', port: 4173, url: 'http://localhost:4173', state: 'stopped', attempt: 0 },
		],
		jobs: [],
	})
	expect(await owner.devServerLog(id, 'web')).toBeUndefined()
	await owner.devServerStop(id, 'web')
	expect((await requests()).length).toBe(before)
})

it.each([
	['a folder with a server', {}],
	['a folder that has none to show', { FIXTURE_DEV_SERVERS: 'none' }],
])('lets the engine sleep while the pane goes on reading, in %s', async (_where, more) => {
	const { owner, id, later, requests } = await setup(more)
	const read = async () => {
		await owner.devServers(id)
		await owner.devServerLog(id, 'web')
	}
	// Half as long again as an engine may sit idle, read all along.
	for (let minute = 0; minute * 60_000 < SLEEP_IDLE_MS * 1.5; minute++) {
		later(60_000)
		await read()
		await owner.sleepIdleEngines()
	}
	// Asleep, and left so: a read that woke it would be in the log.
	const before = (await requests()).length
	await read()
	await read()
	expect((await requests()).length).toBe(before)
})

it('removes a conversation where only its server runs, for a person and for the watch', async () => {
	const serving = async (more: Record<string, string> = {}) => {
		const here = await setup({ FIXTURE_ARCHIVE: '1', ...more })
		const asked = here.card()
		await here.owner.devServerRun(here.id, 'web')
		const event = await asked
		if (event.kind !== 'permission') throw new Error('no card')
		here.owner.respondPermission(here.id, event.request.id, { outcome: 'approve' })
		await here.owner.jobs(here.id)
		return here
	}
	const archives = async (here: Awaited<ReturnType<typeof serving>>) =>
		(await here.requests()).filter((each) => each.method === 'namzu/conversations/archive').length

	// An idle sweep ends nothing, so a running server keeps the conversation from it.
	const swept = await serving()
	await expect(swept.owner.removeConversation(swept.id, { swept: true })).rejects.toThrow(
		'background work',
	)
	expect(await archives(swept)).toBe(0)

	const busy = await serving({ FIXTURE_OTHER_JOB: '1' })
	await expect(busy.owner.removeConversation(busy.id)).rejects.toThrow('background work')
	expect(await archives(busy)).toBe(0)

	const only = await serving()
	await expect(only.owner.removeConversation(only.id)).resolves.toMatchObject({ removed: true })
	expect(await archives(only)).toBeGreaterThan(0)

	// The engine ends the server with the archive, for the pull request watch as well.
	const watched = await serving()
	await expect(
		watched.owner.removeConversation(watched.id, { stillWanted: () => true }),
	).resolves.toMatchObject({ removed: true })
	expect(await archives(watched)).toBeGreaterThan(0)
})

/** A conversation with its server running, off screen, on an engine that can rest servers. */
async function unwatched(more: Record<string, string> = {}) {
	const here = await setup({ FIXTURE_DEV_SERVER_REST: '1', ...more })
	const asked = here.card()
	await here.owner.devServerRun(here.id, 'web')
	const event = await asked
	if (event.kind !== 'permission') throw new Error('no card')
	here.owner.respondPermission(here.id, event.request.id, { outcome: 'approve' })
	await here.owner.devServers(here.id)
	const sent = async (method: string) =>
		(await here.requests()).filter((each) => each.method === method)
	const sweep = async (after: number) => {
		here.later(after)
		await here.owner.restUnwatchedServers()
		return (await sent('namzu/dev-servers/rest')).length
	}
	return { ...here, sent, sweep }
}
const HALF_HOUR = 30 * 60_000

it('stops a server nobody has looked at for half an hour, and starts it again on return', async () => {
	const { owner, project, id, viewed, sent, sweep } = await unwatched()
	viewed.add(id)
	expect(await sweep(HALF_HOUR * 2)).toBe(0)
	viewed.delete(id)
	expect(await sweep(HALF_HOUR - 1_000)).toBe(0)
	expect(await owner.sleepProject(project.id, 'idle')).toBe(false)
	expect(await sweep(1_000)).toBe(1)

	expect((await owner.devServers(id))?.servers).toMatchObject([
		{ name: 'web', state: 'stopped', ended: true, rested: true },
	])
	expect(await owner.sleepProject(project.id, 'idle')).toBe(true)
	// A window that is not up draws its pane too: nothing starts for it.
	await owner.devServerWake(id)
	expect(await sent('namzu/dev-servers/wake')).toEqual([])

	viewed.add(id)
	await owner.devServerWake(id)
	await owner.devServerWake(id)

	expect((await sent('namzu/dev-servers/wake')).map((each) => each.params)).toMatchObject([
		// The person's yes goes back with it.
		{ name: 'web', port: 4173, digest: 'd1', approved: true, permissionMode: 'prompt' },
	])
	expect((await owner.devServers(id))?.servers).toMatchObject([{ state: 'running' }])
	// No question went to the person for it: the run's own is the only one.
	expect(await sent('namzu/dev-servers/run')).toHaveLength(1)
})

it('shows a server that may not start again as stopped, to be restarted', async () => {
	const { owner, id, viewed, sent, sweep } = await unwatched({
		FIXTURE_DEV_SERVER_REST: 'refuses',
	})
	await sweep(0)
	expect(await sweep(HALF_HOUR)).toBe(1)
	viewed.add(id)
	await owner.devServerWake(id)
	await owner.devServerWake(id)

	expect(await sent('namzu/dev-servers/wake')).toHaveLength(1)
	const [row] = (await owner.devServers(id))?.servers ?? []
	expect(row).toMatchObject({ state: 'stopped', ended: true })
	expect(row).not.toHaveProperty('rested')
})

it('keeps a server while anything else runs or a conversation on the folder is in use', async () => {
	const busy = await unwatched({ FIXTURE_OTHER_JOB: '1' })
	await busy.sweep(0)
	expect(await busy.sweep(HALF_HOUR * 2)).toBe(0)

	const shared = await unwatched()
	await shared.sweep(0)
	const other = await shared.owner.newConversation(shared.project.id)
	shared.viewed.add(other.id)
	expect(await shared.sweep(HALF_HOUR)).toBe(0)
	shared.viewed.delete(other.id)
	expect(await shared.sweep(HALF_HOUR - 1_000)).toBe(0)
	expect(await shared.sweep(1_000)).toBe(1)
})

it('looks for a server and writes one down only where the engine can', async () => {
	const older = await setup()
	expect(await older.owner.devServerDetect(older.id)).toBeUndefined()
	await expect(older.owner.devServerAdd(older.id, 'dev')).rejects.toThrow('no development servers')

	const { owner, id, requests } = await setup({ FIXTURE_DEV_SERVER_FIND: '1' })
	expect(await owner.devServerDetect(id)).toEqual([
		{ name: 'dev', command: 'pnpm run dev', port: 5173, framework: 'Vite' },
	])
	expect(await owner.devServerAdd(id, 'dev')).toEqual({ ok: true })
	expect(await owner.devServerAdd(id, 'gone')).toEqual({
		ok: false,
		reason: 'write-failed',
	})
	await expect(owner.devServerAdd(id, '')).rejects.toThrow('Invalid')
	expect((await requests()).some((each) => each.method === 'namzu/dev-servers/run')).toBe(false)
})

it('has nothing for a name that is no name', async () => {
	const { owner, id } = await setup()
	await expect(owner.devServerRun(id, '')).rejects.toThrow('Invalid')
	await expect(owner.devServerStop(id, 7)).rejects.toThrow('Invalid')
	await expect(owner.devServerLog(id, 'x'.repeat(201))).rejects.toThrow('Invalid')
})
