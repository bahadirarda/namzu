import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DesktopEvent } from '../shared/protocol.js'
import { SLEEP_IDLE_MS } from './engine-sleep.js'
import { Operator } from './operator.js'
import { RuntimeClient } from './rpc-client.js'

const owners: Operator[] = []
const directories: string[] = []
beforeEach(() => {
	// Only the clock is faked: processes and streams run for real.
	vi.useFakeTimers({ toFake: ['Date'] })
})
afterEach(async () => {
	vi.useRealTimers()
	vi.restoreAllMocks()
	await Promise.all(owners.splice(0).map((owner) => owner.close()))
	await Promise.all(
		directories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })),
	)
})

interface Request {
	method: string
	params?: { sessionId?: string; overview?: { sessionId: string } }
}

async function setup(
	options: {
		terminals?: Set<string>
		policy?: Record<string, number>
		pressure?: boolean
		brief?: string
		archived?: unknown[]
	} = {},
) {
	const root = await mkdtemp(join(tmpdir(), 'namzu-engine-sleep-'))
	const folders = await Promise.all(
		[1, 2, 3].map(() => mkdtemp(join(tmpdir(), 'namzu-engine-sleep-folder-'))),
	)
	directories.push(root, ...folders)
	const log = join(root, 'requests.ndjson')
	const events: DesktopEvent[] = []
	const waiting: {
		match: (event: DesktopEvent) => boolean
		resolve: (event: DesktopEvent) => void
	}[] = []
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			// FIXTURE_ARCHIVE makes the fixture answer the background-jobs read with an empty list.
			env: {
				...process.env,
				FIXTURE_REQUEST_LOG: log,
				FIXTURE_ARCHIVE: '1',
				...(options.archived ? { FIXTURE_ARCHIVED_ROWS: JSON.stringify(options.archived) } : {}),
			},
		},
		(event) => {
			events.push(event)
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
			terminalsOpen: (id) => options.terminals?.has(id) === true,
			...(options.brief ? { projectContext: () => ({ brief: options.brief }) } : {}),
			engineSleep: {
				idleMs: SLEEP_IDLE_MS,
				minIdleMs: 1_000,
				cap: 100,
				...options.policy,
				// A busy build machine must not turn the idle-threshold case into a memory-pressure case.
				underPressure: () => options.pressure ?? false,
			},
		},
	)
	owners.push(owner)
	const projects = []
	for (const folder of folders) projects.push(await owner.openProject(folder))
	const requests = async () =>
		(await readFile(log, 'utf8'))
			.trim()
			.split('\n')
			.map((line) => JSON.parse(line) as Request)
	const next = (match: (event: DesktopEvent) => boolean) =>
		new Promise<DesktopEvent>((resolve) => waiting.push({ match, resolve }))
	const later = (ms: number) => vi.setSystemTime(Date.now() + ms)
	return { owner, projects, requests, later, events, next }
}

const initializes = async (requests: () => Promise<{ method: string }[]>) =>
	(await requests()).filter((request) => request.method === 'initialize').length

it('puts engines nobody used for the idle time to sleep and leaves the projects ready', async () => {
	const { owner, projects, later, requests } = await setup()
	expect(await initializes(requests)).toBe(3)
	later(SLEEP_IDLE_MS - 1_000)
	expect(await owner.sleepIdleEngines()).toBe(0)
	later(2_000)
	expect(await owner.sleepIdleEngines()).toBe(3)
	// The sidebar still shows every project as connected.
	for (const row of owner.projectsForWindow()) expect(row.status).toBe('ready')
	expect(projects).toHaveLength(3)
})

it('gives every started and every woken engine a number no other had, and keeps it while it runs', async () => {
	const { owner, projects, later, events } = await setup()
	const number = (id: string) => owner.projectsForWindow().find((row) => row.id === id)?.connection
	const first = projects.map((project) => project.connection)
	expect(first).not.toContain(undefined)
	expect(new Set(first).size).toBe(3)
	const id = projects[0]?.id ?? ''
	expect(events.filter((event) => event.kind === 'connection').at(0)).toMatchObject({
		project: { id, status: 'ready', connection: first[0] },
	})
	await owner.providers(id)
	expect(number(id)).toBe(first[0])
	later(SLEEP_IDLE_MS + 1_000)
	expect(await owner.sleepIdleEngines()).toBe(3)
	// Asleep it is still the connection it was; the next request wakes another process.
	expect(number(id)).toBe(first[0])
	await owner.providers(id)
	const woken = number(id)
	expect(woken).toBeGreaterThan(Math.max(...first.map(Number)))
	await owner.trust(id)
	expect(events.at(-1)).toMatchObject({ kind: 'connection', project: { id, connection: woken } })
})

it('under memory pressure keeps just one engine before the full idle interval', async () => {
	const { owner, later } = await setup({ pressure: true })
	later(SLEEP_IDLE_MS - 1_000)
	expect(await owner.sleepIdleEngines()).toBe(2)
})

it('wakes a sleeping engine for the next request without an error, and loads the conversation again', async () => {
	const { owner, projects, later, requests, next } = await setup()
	const project = projects[0]
	if (!project) throw new Error('missing project')
	const conversation = await owner.newConversation(project.id)
	const settled = () =>
		next((event) => event.kind === 'state' && event.sessionId === conversation.id && !event.running)
	let answered = settled()
	owner.send(conversation.id, 'Max tokens turn with fixture')
	await answered
	later(SLEEP_IDLE_MS + 1_000)
	expect(await owner.sleepIdleEngines()).toBe(3)
	expect(await initializes(requests)).toBe(3)
	// A message starts the engine again, loads the conversation on it and sends there.
	answered = settled()
	owner.send(conversation.id, 'Max tokens turn with fixture')
	await answered
	expect(await initializes(requests)).toBe(4)
	expect(owner.projectsForWindow().find((row) => row.id === project.id)?.status).toBe('ready')
	const methods = (await requests()).map((request) => request.method)
	const afterWake = methods.slice(methods.lastIndexOf('initialize'))
	expect(afterWake).toContain('session/load')
	expect(afterWake).toContain('session/prompt')
	expect(afterWake.indexOf('session/load')).toBeLessThan(afterWake.indexOf('session/prompt'))
})

it('answers a sleeping project’s chat while its engine is still starting, and tells it the context before the first message', async () => {
	vi.spyOn(RuntimeClient.prototype, 'supportsProjectContext').mockReturnValue(true)
	const { owner, projects, later, requests, next } = await setup({ brief: 'A made-up brief.' })
	const project = projects[0]
	if (!project) throw new Error('missing project')
	const chat = await owner.openOverview(project.id)
	later(SLEEP_IDLE_MS + 1_000)
	expect(await owner.sleepIdleEngines()).toBe(3)
	// The next engine start waits until the test lets it go.
	let release = () => {}
	const held = new Promise<void>((resolve) => {
		release = resolve
	})
	const start = RuntimeClient.prototype.start
	vi.spyOn(RuntimeClient.prototype, 'start').mockImplementation(async function (
		this: RuntimeClient,
	) {
		await held
		return await start.call(this)
	})
	const before = await initializes(requests)
	// Waiting for the engine here would never end: the start is held.
	expect((await owner.openOverview(project.id)).id).toBe(chat.id)
	expect(await initializes(requests)).toBe(before)
	const answered = next(
		(event) => event.kind === 'state' && event.sessionId === chat.id && !event.running,
	)
	owner.send(chat.id, 'Max tokens turn with fixture')
	release()
	await answered
	const all = await requests()
	const at = all.map((request) => request.method).lastIndexOf('session/prompt')
	const prompt = all[at]
	const context = all
		.slice(0, at)
		.filter((request) => request.method === 'namzu/project/context')
		.at(-1)
	// The woken engine gave the unsent chat another id: it is told that one, not the one it had.
	expect(context?.params?.overview?.sessionId).toBe(prompt?.params?.sessionId)
	expect(prompt?.params?.sessionId).not.toBe(chat.id)
})

it('answers a sleeping project’s chat that still has the old fixed title at once, and names it later', async () => {
	const { owner, projects, later, requests, next } = await setup()
	const project = projects[0]
	if (!project) throw new Error('missing project')
	const chat = await owner.openOverview(project.id)
	await owner.renameConversation(chat.id, 'Overview')
	later(SLEEP_IDLE_MS + 1_000)
	expect(await owner.sleepIdleEngines()).toBe(3)
	let release = () => {}
	const held = new Promise<void>((resolve) => {
		release = resolve
	})
	const start = RuntimeClient.prototype.start
	vi.spyOn(RuntimeClient.prototype, 'start').mockImplementation(async function (
		this: RuntimeClient,
	) {
		await held
		return await start.call(this)
	})
	const before = await initializes(requests)
	// Waiting for the engine here would never end: the start is held.
	expect((await owner.openOverview(project.id)).title).toBe('Overview')
	expect(await initializes(requests)).toBe(before)
	const named = next(
		(event) =>
			event.kind === 'conversation-updated' &&
			event.sessionId === chat.id &&
			event.view.title === project.name,
	)
	release()
	await named
})

it('draws the sidebar of a sleeping project from what it listed last, without waking it', async () => {
	const { owner, projects, later, requests } = await setup()
	const project = projects[1]
	if (!project) throw new Error('missing project')
	await owner.listConversations(project.id)
	later(SLEEP_IDLE_MS + 1_000)
	await owner.sleepIdleEngines()
	const before = await initializes(requests)
	await owner.listConversations(project.id)
	expect(await initializes(requests)).toBe(before)
})

it('answers the archive asked after a start put the engine to sleep without waking it', async () => {
	const row = { id: 'old', title: 'Old conversation', updatedAt: '2026-10-05T00:00:00.000Z' }
	const { owner, projects, later, requests } = await setup({ archived: [row] })
	const project = projects[1]
	if (!project) throw new Error('missing project')
	await owner.settleRestoredProject(project.path)
	const started = await initializes(requests)
	expect(await owner.archivedConversations(project.id)).toMatchObject([
		{ ...row, projectId: project.id },
	])
	expect(await initializes(requests)).toBe(started)
	// Once it has been awake, a later sleep keeps nothing: the archive may have changed meanwhile.
	await owner.providers(project.id)
	later(SLEEP_IDLE_MS + 1_000)
	await owner.sleepIdleEngines()
	await owner.archivedConversations(project.id)
	expect(await initializes(requests)).toBe(started + 2)
})

it('asks a slept engine again for the archive once the start is over', async () => {
	const { owner, projects, later, requests } = await setup()
	const project = projects[1]
	if (!project) throw new Error('missing project')
	await owner.settleRestoredProject(project.path)
	const started = await initializes(requests)
	const reads = async () =>
		(await requests()).filter((request) => request.method === 'namzu/conversations/archived').length
	const read = await reads()
	later(59_000)
	await owner.archivedConversations(project.id)
	expect(await reads()).toBe(read)
	// Another program may have archived or restored something since.
	later(2_000)
	await owner.archivedConversations(project.id)
	expect(await reads()).toBe(read + 1)
	expect(await initializes(requests)).toBe(started + 1)
})

it('keeps the engine awake for a conversation opened while its archive is read at a start', async () => {
	const { owner, projects, requests } = await setup()
	const project = projects[1]
	if (!project) throw new Error('missing project')
	const request = RuntimeClient.prototype.request
	let opened = false
	vi.spyOn(RuntimeClient.prototype, 'request').mockImplementation(async function (
		this: RuntimeClient,
		method,
		params,
		timeout,
	) {
		if (method === 'namzu/conversations/archived' && !opened) {
			opened = true
			await owner.newConversation(project.id)
		}
		return await request.call(this, method, params, timeout)
	})
	const started = await initializes(requests)
	await owner.settleRestoredProject(project.path)
	expect(opened).toBe(true)
	await owner.providers(project.id)
	expect(await initializes(requests)).toBe(started)
})

it('lists a sleeping conversation’s workflow runs from the last read, without waking it', async () => {
	vi.spyOn(RuntimeClient.prototype, 'supportsWorkflows').mockReturnValue(true)
	const request = RuntimeClient.prototype.request
	vi.spyOn(RuntimeClient.prototype, 'request').mockImplementation(async function (
		this: RuntimeClient,
		method,
		params,
		timeout,
	) {
		if (method !== 'namzu/workflows/list') return await request.call(this, method, params, timeout)
		return {
			runs: [{ runId: 'w00000001', name: 'Nightly check', status: 'completed', startedAt: 1 }],
		}
	})
	const { owner, projects, later, requests, next } = await setup()
	const project = projects[0]
	if (!project) throw new Error('missing project')
	const conversation = await owner.newConversation(project.id)
	const answered = next(
		(event) => event.kind === 'state' && event.sessionId === conversation.id && !event.running,
	)
	owner.send(conversation.id, 'Max tokens turn with fixture')
	await answered
	const listed = await owner.jobs(conversation.id)
	expect(listed).toMatchObject([{ id: 'w00000001', kind: 'workflow' }])
	later(SLEEP_IDLE_MS + 1_000)
	expect(await owner.sleepIdleEngines()).toBe(3)
	const before = await initializes(requests)
	// The window reads this every few seconds while the list is on screen.
	expect(await owner.jobs(conversation.id)).toEqual(listed)
	expect(await initializes(requests)).toBe(before)
})

it('keeps the engine awake while an agent of a conversation is running', async () => {
	// A background agent can say nothing for hours: it waits for the network without a limit.
	let running = true
	vi.spyOn(RuntimeClient.prototype, 'supportsAgents').mockReturnValue(true)
	const request = RuntimeClient.prototype.request
	vi.spyOn(RuntimeClient.prototype, 'request').mockImplementation(async function (
		this: RuntimeClient,
		method,
		params,
		timeout,
	) {
		if (method !== 'namzu/agents/list') return await request.call(this, method, params, timeout)
		return { live: [{ sessionId: 'child', status: 'working', running }] }
	})
	const { owner, projects, later, next } = await setup()
	const project = projects[0]
	if (!project) throw new Error('missing project')
	const conversation = await owner.newConversation(project.id)
	const answered = next(
		(event) => event.kind === 'state' && event.sessionId === conversation.id && !event.running,
	)
	owner.send(conversation.id, 'Max tokens turn with fixture')
	await answered
	later(SLEEP_IDLE_MS + 1_000)
	expect(await owner.sleepProject(project.id, 'idle')).toBe(false)
	running = false
	expect(await owner.sleepProject(project.id, 'idle')).toBe(true)
})

it('sleeps with a project whose only threads are held, though their rows read as running', async () => {
	vi.spyOn(RuntimeClient.prototype, 'supportsAgents').mockReturnValue(true)
	vi.spyOn(RuntimeClient.prototype, 'supportsProjectThreads').mockReturnValue(true)
	const request = RuntimeClient.prototype.request
	vi.spyOn(RuntimeClient.prototype, 'request').mockImplementation(async function (
		this: RuntimeClient,
		method,
		params,
		timeout,
	) {
		// As the engine lists one queued behind a paused thread, and one stopped on a limit with no
		// known end: neither has an end time.
		if (method === 'namzu/agents/list')
			return {
				live: [
					{ sessionId: 'thread:check', status: 'queued', running: true, thread: true },
					{ sessionId: 'thread:report', status: 'running', running: true, thread: true },
				],
			}
		if (method === 'namzu/project/threads/list')
			return {
				threads: [
					{ name: 'build', state: 'paused' },
					{ name: 'check', state: 'queued', waitingOn: ['build'] },
					{ name: 'report', state: 'waiting-limit' },
				],
			}
		return await request.call(this, method, params, timeout)
	})
	const { owner, projects, later, next } = await setup()
	const project = projects[0]
	if (!project) throw new Error('missing project')
	const conversation = await owner.newConversation(project.id)
	const answered = next(
		(event) => event.kind === 'state' && event.sessionId === conversation.id && !event.running,
	)
	owner.send(conversation.id, 'Max tokens turn with fixture')
	await answered
	later(SLEEP_IDLE_MS + 1_000)
	expect(await owner.sleepProject(project.id, 'idle')).toBe(true)
})

it('keeps the engine awake while a terminal of the project is open', async () => {
	const terminals = new Set<string>()
	const { owner, projects, later } = await setup({ terminals })
	const [first, second] = projects
	if (!first || !second) throw new Error('missing projects')
	terminals.add(first.id)
	later(SLEEP_IDLE_MS + 1_000)
	expect(await owner.sleepIdleEngines()).toBe(2)
	expect(await owner.sleepProject(first.id, 'idle')).toBe(false)
	terminals.delete(first.id)
	expect(await owner.sleepProject(first.id, 'idle')).toBe(true)
})

it('stops the longest unused engines beyond the cap and keeps the recent ones', async () => {
	const { owner, projects, later, requests } = await setup({ policy: { cap: 1 } })
	const [oldest, middle, newest] = projects
	if (!oldest || !middle || !newest) throw new Error('missing projects')
	later(10_000)
	await owner.listConversations(middle.id)
	later(10_000)
	await owner.listConversations(newest.id)
	later(5_000)
	expect(await owner.sleepIdleEngines()).toBe(2)
	const before = await initializes(requests)
	await owner.listConversations(newest.id)
	expect(await initializes(requests)).toBe(before)
})

it('is not started again for a project that was removed while it slept', async () => {
	const { owner, projects, later, requests } = await setup()
	const project = projects[2]
	if (!project) throw new Error('missing project')
	later(SLEEP_IDLE_MS + 1_000)
	await owner.sleepIdleEngines()
	const before = await initializes(requests)
	await owner.close()
	expect(await initializes(requests)).toBe(before)
})

it('never stops an engine while a reply is open in its project', async () => {
	const { owner, projects, later, requests, next } = await setup()
	const project = projects[0]
	if (!project) throw new Error('missing project')
	const conversation = await owner.newConversation(project.id)
	// The fixture holds an ordinary prompt open on a question to the person, as a real reply waits on one.
	const asked = next(
		(event) => event.kind === 'permission' && event.request.sessionId === conversation.id,
	)
	owner.send(conversation.id, 'Wait for the person')
	await asked
	later(SLEEP_IDLE_MS * 4)
	expect(await owner.sleepProject(project.id, 'idle')).toBe(false)
	expect(await owner.sleepIdleEngines()).toBe(2)
	expect(await initializes(requests)).toBe(3)
})
