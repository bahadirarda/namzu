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
	await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

async function setup(
	options: { terminals?: Set<string>; policy?: Record<string, number>; pressure?: boolean } = {},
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
			env: { ...process.env, FIXTURE_REQUEST_LOG: log, FIXTURE_ARCHIVE: '1' },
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
			.map((line) => JSON.parse(line) as { method: string })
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
