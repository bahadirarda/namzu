import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SLEEP_IDLE_MS } from './engine-sleep.js'
import { Operator } from './operator.js'
import { RuntimeClient } from './rpc-client.js'
import type { FolderTrustGuard } from './trusted-folders.js'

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
		directories.splice(0).map((path) =>
			rm(path, {
				recursive: true,
				force: true,
				maxRetries: 10,
				retryDelay: 50,
			}),
		),
	)
})

/** Two projects, each listing one saved conversation nothing has opened yet. */
async function setup(reads: 'long' | 'short' | 'refused', changed: () => string[] = () => []) {
	const made = (name: string) => mkdtemp(join(tmpdir(), `namzu-log-read-${name}-`))
	const [root, first, second] = await Promise.all([made('root'), made('a'), made('b')])
	directories.push(root, first, second)
	const log = join(root, 'requests.ndjson')
	const row = {
		id: 'saved',
		title: 'Saved',
		updatedAt: '2026-10-05T00:00:00.000Z',
	}
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: {
				...process.env,
				FIXTURE_REQUEST_LOG: log,
				FIXTURE_ARCHIVE: '1',
				FIXTURE_LOG_READS: reads,
				FIXTURE_LIST_ROWS: JSON.stringify([row]),
			},
		},
		() => {},
		root,
		undefined,
		undefined,
		undefined,
		{
			check: async (path: string) => (path === second ? changed() : []),
			accept: async () => {},
			forget: async () => {},
		} as unknown as FolderTrustGuard,
		{
			engineSleep: {
				idleMs: SLEEP_IDLE_MS,
				minIdleMs: 1_000,
				cap: 100,
				underPressure: () => false,
			},
		},
	)
	owners.push(owner)
	const awake = await owner.openProject(first)
	const other = await owner.openProject(second)
	await owner.listConversations(other.id)
	const asked = async () =>
		(await readFile(log, 'utf8'))
			.trim()
			.split('\n')
			.map(
				(line) =>
					JSON.parse(line) as {
						method: string
						params?: Record<string, unknown>
					},
			)
			.filter(({ method }) => /history$|recent$/u.test(method))
	/** Lets the second project's engine sleep while the first is in use. */
	const sleep = async () => {
		vi.setSystemTime(Date.now() + SLEEP_IDLE_MS + 1_000)
		await owner.providers(awake.id)
		expect(await owner.sleepIdleEngines()).toBe(1)
	}
	/** Holds every engine start until the returned function is called. */
	const holdStarts = () => {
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
		return () => release()
	}
	return { owner, other, second, asked, sleep, holdStarts }
}

const words = (read: { messages: { text: string }[] } | null) => read?.messages.at(-1)?.text

describe('a conversation of a project whose engine sleeps', () => {
	it('is read by an engine that is up, while its own is only starting', async () => {
		const { owner, other, second, asked, sleep, holdStarts } = await setup('long')
		await sleep()
		// Waiting for its engine here would never end: the start is held.
		const release = holdStarts()
		const opening = owner.openConversation(other.id, 'saved')
		expect(words(await owner.firstTold(other.id, 'saved'))).toBe('newest from another')
		expect(words(await opening)).toBe('whole from another')
		expect(await asked()).toEqual([
			{
				method: 'namzu/folders/history',
				params: { folder: second, sessionId: 'saved', recent: true },
			},
			{
				method: 'namzu/folders/history',
				params: { folder: second, sessionId: 'saved' },
			},
		])
		release()
		await owner.readyConversation(other.id, 'saved')
	})

	it('is read by its own engine where the other does not tell it', async () => {
		const { owner, other, sleep } = await setup('refused')
		await sleep()
		expect(words(await owner.openConversation(other.id, 'saved'))).toBe('whole from its own')
	})

	it('leaves its engine asleep until the press opens it', async () => {
		for (const reads of ['long', 'refused'] as const) {
			const { owner, other, sleep } = await setup(reads)
			await sleep()
			const start = vi.spyOn(RuntimeClient.prototype, 'start')
			owner.readAhead(other.id, 'saved')
			// The press was the beginning of a drag, or was let go elsewhere: nothing opens it.
			await owner.firstTold(other.id, 'saved')
			await owner.listConversations(other.id)
			expect(start).not.toHaveBeenCalled()
			await owner.openConversation(other.id, 'saved')
			await owner.readyConversation(other.id, 'saved')
			expect(start).toHaveBeenCalledOnce()
			start.mockRestore()
		}
	})

	it('is not read by another once the settings are no longer those that were trusted', async () => {
		let changed: string[] = []
		const { owner, other, asked, sleep } = await setup('long', () => changed)
		await sleep()
		changed = ['.namzu/settings.json']
		await owner.openConversation(other.id, 'saved').catch(() => undefined)
		expect((await asked()).map(({ method }) => method)).not.toContain('namzu/folders/history')
	})
})

describe('the log of a conversation that is pressed', () => {
	it('is read once, from the press on, and its newest turns are told first', async () => {
		const { owner, other, asked } = await setup('long')
		owner.readAhead(other.id, 'saved')
		owner.readAhead(other.id, 'saved')
		const opening = owner.openConversation(other.id, 'saved')
		expect(words(await owner.firstTold(other.id, 'saved'))).toBe('newest')
		expect(words(await opening)).toBe('whole from its own')
		expect((await asked()).map(({ method }) => method)).toEqual([
			'namzu/conversations/recent',
			'namzu/conversations/history',
		])
		// It is held now: another press reads nothing.
		owner.readAhead(other.id, 'saved')
		expect(await owner.firstTold(other.id, 'saved')).toBeNull()
		expect(await asked()).toHaveLength(2)
	})

	it('tells nothing first where it is short', async () => {
		const { owner, other } = await setup('short')
		const opening = owner.openConversation(other.id, 'saved')
		expect(await owner.firstTold(other.id, 'saved')).toBeNull()
		expect(words(await opening)).toBe('whole from its own')
	})

	it('is not read for a conversation that is not listed, or a project that is not there', async () => {
		const { owner, other, asked } = await setup('long')
		owner.readAhead(other.id, 'unknown')
		owner.readAhead(other.id)
		owner.readAhead('unknown', 'saved')
		await owner.listConversations(other.id)
		expect(await asked()).toEqual([])
	})

	it('is let go of a moment later when nothing opens it', async () => {
		const { owner, other, asked } = await setup('long')
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
		owner.readAhead(other.id, 'saved')
		vi.advanceTimersByTime(1_000)
		vi.useRealTimers()
		await owner.openConversation(other.id, 'saved')
		const histories = (await asked()).filter(({ method }) => method.endsWith('/history'))
		expect(histories).toHaveLength(2)
	})
})
