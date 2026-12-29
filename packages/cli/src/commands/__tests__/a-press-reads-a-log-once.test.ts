/**
 * Bringing a conversation to the front asks the engine for its history, its session, its
 * context figures, its goal, whether its last reply can be tried again, and which engine and
 * model it runs. Every one of those is answered from its log. What is held here is how often
 * the log is read for them: once to open it, not at all to come back to it, and only what was
 * appended when it grew. No answer may be older than the log, and what is kept of the logs is
 * bounded.
 */

import fs, {
	appendFileSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	renameSync,
	writeFileSync,
} from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
	CompactionConfigSchema,
	DiskSessionLog,
	MockLLMProvider,
	type SessionId,
	createUserMessage,
	drainQuery,
} from '@namzu/sdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { recordTurn } from '../../__fixtures__/session-log.js'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import {
	KEPT_LOGS,
	RECORDS_HELD_MAX_BYTES,
	RECORDS_HELD_MS,
} from '../../integrations/sessions/kept-log.js'
import {
	closeSessions,
	conversationLogPath,
	loadConversation,
	loadConversationSnapshot,
	loadResumableConversation,
	openSessions,
	readKeptConversationFacts,
	startConversation,
} from '../../integrations/sessions/store.js'
import { decideHeadlessTrust } from '../../permissions/headless-trust.js'
import { type CliHarnessDependencies, withCliHarnesses } from '../acp-harness.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'
import { createDesktopHostExtensions } from '../desktop-host.js'

let root: string
let cwd: string
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'namzu-read-once-'))
	cwd = join(root, 'project')
	mkdirSync(join(cwd, '.git'), { recursive: true })
	mkdirSync(join(root, 'state'))
	vi.stubEnv('NAMZU_HOME', join(root, 'state'))
})
const undo: (() => void)[] = []
afterEach(() => {
	// Latest first: a second patch of one function wraps the first.
	for (const restore of undo.splice(0).reverse()) restore()
	vi.useRealTimers()
	vi.restoreAllMocks()
	vi.unstubAllEnvs()
	removeTempDir(root)
})

/**
 * Every walk of one conversation's log, by the byte it starts at: 0 is the log read whole,
 * anything else is what was appended after a record already known.
 */
function walksOf(sessionId: SessionId): number[] {
	const walks: number[] = []
	const real = fs.createReadStream
	fs.createReadStream = ((path: fs.PathLike, options?: { start?: number }) => {
		if (String(path).endsWith(`${sessionId}.jsonl`)) walks.push(options?.start ?? 0)
		return real(path, options)
	}) as typeof fs.createReadStream
	syncBuiltinESMExports()
	undo.push(() => {
		fs.createReadStream = real
		syncBuiltinESMExports()
	})
	return walks
}

/** Put `make`'s reading in place of this process's next readings of one file. */
function streamAs(file: string, make: (start: number) => AsyncIterable<Buffer>): () => void {
	const real = fs.createReadStream
	fs.createReadStream = ((path: fs.PathLike, options?: { start?: number }) =>
		String(path) === file
			? make(options?.start ?? 0)
			: real(path, options)) as typeof fs.createReadStream
	syncBuiltinESMExports()
	const restore = () => {
		fs.createReadStream = real
		syncBuiltinESMExports()
	}
	undo.push(restore)
	return restore
}

/** Report one log as larger than the records of any log are held for, without writing that much. */
function reportAsTooLarge(file: string): void {
	const real = fs.promises.stat
	fs.promises.stat = (async (path: fs.PathLike, options?: { bigint?: boolean }) => {
		const stats = await real(path, options as { bigint: true })
		if (String(path) === file && options?.bigint) {
			Object.assign(stats, { size: BigInt(RECORDS_HELD_MAX_BYTES + 1) })
		}
		return stats
	}) as typeof fs.promises.stat
	syncBuiltinESMExports()
	undo.push(() => {
		fs.promises.stat = real
		syncBuiltinESMExports()
	})
}

/** How many times one log is opened from now on, for a read of any length. */
function opensOf(file: string): () => number {
	const real = fs.promises.open
	let opens = 0
	fs.promises.open = ((path: fs.PathLike, ...rest: [string?, number?]) => {
		if (String(path) === file) opens++
		return real(path, ...rest)
	}) as typeof fs.promises.open
	syncBuiltinESMExports()
	undo.push(() => {
		fs.promises.open = real
		syncBuiltinESMExports()
	})
	return () => opens
}

type Fixture = Awaited<ReturnType<typeof fixture>>

/**
 * One more turn for a conversation's log, taken off again: `added` puts it back when appended.
 * The file stays the same file throughout.
 */
async function turnToAppend(f: Fixture, sessionId: SessionId) {
	const file = conversationLogPath(f.state, sessionId)
	const short = readFileSync(file)
	await recordTurn(f.state, sessionId, [createUserMessage('One more thing.')])
	const added = readFileSync(file).subarray(short.length)
	writeFileSync(file, short)
	return { file, short, added }
}

/** The bytes with one letter of the first message changed: as long, and no longer a sound log. */
const altered = (log: Buffer): Buffer =>
	Buffer.from(log.toString('utf8').replace('Say something short.', 'Say something shorT.'))

/** The words a screen is given, from what is kept. */
const keptWords = async (f: Fixture, sessionId: SessionId) =>
	(await loadConversationSnapshot(f.state, sessionId, { kept: true })).messages

async function fixture() {
	const native = createCliAcpRuntime(
		{ config: {}, formatter: { name: 'text', print() {}, info() {}, error() {} } },
		{
			decideTrust: decideHeadlessTrust,
			resolveSession: async (sessionId: string) => ({ sessionId }),
		} as unknown as AcpRuntimeDependencies,
	)
	// Which providers are signed in is not under test and would be asked of this machine.
	native.providerStatus = async () => ({ available: [] })
	const runtime = withCliHarnesses(native, cwd, {
		installed: async () => false,
		models: async () => [],
		adapter: async () => {
			throw new Error('No external engine in this test.')
		},
	} satisfies CliHarnessDependencies)
	// The host answers about retries only where it can also start one.
	const host = createDesktopHostExtensions(runtime, cwd, undefined, async () => {
		throw new Error('Nothing is retried in this test.')
	})
	host['namzu/project/trust']({ confirmed: true, cwd })
	const state = await openSessions(cwd)
	const conversation = async (options: { keyed?: boolean } = {}) => {
		const sessionId = await startConversation(state)
		await turn(sessionId, 'Say something short.', options)
		return sessionId
	}
	/**
	 * One real turn through the kernel, with a fake provider that answers it and counts it. The
	 * usage records name the model's settings key, as this app's engine writes them; an older
	 * log (`keyed: false`) does not.
	 */
	const turn = async (sessionId: SessionId, words: string, { keyed = true } = {}) => {
		await drainQuery({
			provider: new MockLLMProvider({ turns: [{ text: 'Understood.' }] }),
			toolsets: [],
			sessionLog: DiskSessionLog.at(state.paths, { sessionId }),
			agentId: 'read-once-agent',
			agentName: 'Once',
			messages: [{ role: 'user', content: words }],
			workingDirectory: cwd,
			compactionConfig: CompactionConfigSchema.parse({
				strategy: 'sliding-window',
				...(keyed ? { settingsKey: 'mock/claude-sonnet-4' } : {}),
			}),
			turnConfig: {
				model: 'claude-sonnet-4',
				tokenBudget: 100_000,
				timeoutMs: 5_000,
				maxIterations: 2,
			},
			projectId: state.projectId,
			sessionId,
			topicId: state.topicId,
			tenantId: state.tenantId,
		})
	}
	const ask = (method: string, params: Record<string, unknown>) => {
		const handler = (host as Record<string, (params: Record<string, unknown>) => unknown>)[method]
		if (!handler) throw new Error(`The host does not answer ${method}.`)
		return Promise.resolve(handler(params))
	}
	/** What a window asks about a conversation it shows, all at once as it does. */
	const front = (sessionId: SessionId) =>
		Promise.all([
			ask('namzu/providers/status', { sessionId }),
			ask('namzu/harnesses/list', { sessionId }),
			ask('namzu/goal/get', { sessionId }),
			ask('namzu/session/context', { sessionId, detail: 'full' }),
			ask('namzu/session/context', { sessionId, detail: 'summary' }),
			ask('namzu/sessions/retry-status', { sessionId }),
		])
	const history = (sessionId: SessionId) => ask('namzu/conversations/history', { sessionId })
	const open = async (sessionId: SessionId) => {
		await history(sessionId)
		await runtime.gateway.load?.(sessionId, cwd)
		await front(sessionId)
	}
	return {
		state,
		runtime,
		conversation,
		turn,
		ask,
		front,
		history,
		open,
		close: async () => {
			closeSessions(state)
			await runtime.close()
		},
	}
}

it('reads a conversation once to open it and nothing to come back to it', async () => {
	const f = await fixture()
	try {
		const first = await f.conversation()
		const other = await f.conversation()

		const walks = walksOf(first)
		await f.open(first)
		expect(walks).toEqual([0])

		await f.open(other)
		walks.length = 0
		const opens = opensOf(conversationLogPath(f.state, first))
		const [, , , context] = await f.front(first)
		expect(context).toMatchObject({ stored: 'record' })
		expect(walks).toEqual([])
		// Not even for the record that says whose it is.
		expect(opens()).toBe(0)
	} finally {
		await f.close()
	}
})

it('works out the figures of an older log once, which only its messages can complete', async () => {
	const f = await fixture()
	try {
		const sessionId = await f.conversation({ keyed: false })
		const walks = walksOf(sessionId)

		await f.open(sessionId)
		const [, , , context] = await f.front(sessionId)

		expect(context).toMatchObject({ stored: 'record' })
		expect(walks).toEqual([0])
	} finally {
		await f.close()
	}
})

it('shares one read between questions that arrive together before any history read', async () => {
	const f = await fixture()
	try {
		const sessionId = await f.conversation()
		const walks = walksOf(sessionId)

		await f.front(sessionId)
		// The history that follows uses what that read held.
		await f.history(sessionId)

		expect(walks).toEqual([0])
	} finally {
		await f.close()
	}
})

it('reads only what was appended to a log that grew, and answers with it', async () => {
	const f = await fixture()
	try {
		const sessionId = await f.conversation()
		await f.open(sessionId)
		const before = (await f.ask('namzu/session/context', { sessionId })) as { totalTokens: number }
		const walks = walksOf(sessionId)

		// Another process goes on with the conversation.
		await f.turn(sessionId, `Say something about this: ${'word '.repeat(400)}`)
		const writing = walks.splice(0)
		const [, , , after] = await f.front(sessionId)

		expect((after as { totalTokens: number }).totalTokens).toBeGreaterThan(before.totalTokens)
		expect(walks.length).toBeGreaterThan(0)
		expect(walks.every((from) => from > 0)).toBe(true)
		expect(writing).not.toEqual([])
	} finally {
		await f.close()
	}
})

it('offers to close a reply that another process left paused since it last looked', async () => {
	const f = await fixture()
	try {
		const sessionId = await f.conversation()
		await f.open(sessionId)
		expect(await f.ask('namzu/sessions/retry-status', { sessionId })).toEqual({})

		await recordTurn(f.state, sessionId, [createUserMessage('And again.')], { status: 'paused' })

		expect(await f.ask('namzu/sessions/retry-status', { sessionId })).not.toEqual({})
	} finally {
		await f.close()
	}
})

it('reads again, from the start, a log that was cut back', async () => {
	const f = await fixture()
	try {
		const sessionId = await f.conversation()
		const file = conversationLogPath(f.state, sessionId)
		const short = readFileSync(file)
		await recordTurn(f.state, sessionId, [createUserMessage('This turn is taken away.')])
		const long = await readKeptConversationFacts(f.state, sessionId)

		// Cut back to what it was: shorter than what was read of it.
		writeFileSync(file, short)
		const walks = walksOf(sessionId)
		const cut = await readKeptConversationFacts(f.state, sessionId)

		expect(cut?.updatedAt).not.toBe(long?.updatedAt)
		expect(walks).toEqual([0])
	} finally {
		await f.close()
	}
})

it('lets the records go after a while, and gives them to a session only once', async () => {
	const f = await fixture()
	try {
		const sessionId = await f.conversation()
		const walks = walksOf(sessionId)
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

		await f.history(sessionId)
		await f.history(sessionId)
		expect(walks).toEqual([0])

		vi.advanceTimersByTime(RECORDS_HELD_MS)
		walks.length = 0
		await f.history(sessionId)
		expect(walks).toEqual([0])

		walks.length = 0
		vi.useRealTimers()
		await f.runtime.gateway.load?.(sessionId, cwd)
		expect(walks).toEqual([])
		// The messages went to the session: the next history has its own.
		await f.history(sessionId)
		expect(walks).toEqual([0])
		// What the screen asks besides needs no records.
		walks.length = 0
		await f.front(sessionId)
		expect(walks).toEqual([])
	} finally {
		await f.close()
	}
})

it('judges from the start a log rewritten without growing, as a strict read does', async () => {
	const f = await fixture()
	try {
		const sessionId = await f.conversation()
		const file = conversationLogPath(f.state, sessionId)
		await f.history(sessionId)

		// An older part is damaged; the last record, which the kept read stands on, is not.
		writeFileSync(file, altered(readFileSync(file)))

		await expect(loadResumableConversation(f.state, sessionId)).rejects.toThrow(/breaks at seq/)
		await expect(loadResumableConversation(f.state, sessionId, { kept: true })).rejects.toThrow(
			/breaks at seq/,
		)
	} finally {
		await f.close()
	}
})

it('judges from the start another file put in the place of a log, however long', async () => {
	const f = await fixture()
	try {
		const sessionId = await f.conversation()
		const { file, short, added } = await turnToAppend(f, sessionId)
		await keptWords(f, sessionId)

		writeFileSync(`${file}.restored`, Buffer.concat([altered(short), added]))
		renameSync(`${file}.restored`, file)

		await expect(keptWords(f, sessionId)).rejects.toThrow(/breaks at seq/)
	} finally {
		await f.close()
	}
})

it('reads from the start a log that was cut back and then grew differently', async () => {
	const f = await fixture()
	try {
		const sessionId = await f.conversation()
		const file = conversationLogPath(f.state, sessionId)
		const short = readFileSync(file)
		await recordTurn(f.state, sessionId, [createUserMessage('This turn is taken away.')])
		await keptWords(f, sessionId)

		writeFileSync(file, short)
		await recordTurn(f.state, sessionId, [
			createUserMessage(`And this one takes its place: ${'word '.repeat(100)}`),
		])

		expect(await keptWords(f, sessionId)).toEqual(await loadConversation(f.state, sessionId))
	} finally {
		await f.close()
	}
})

it.each(['a line that is no record', 'a read that fails'])(
	'keeps nothing of an append that ended in %s',
	async (failure) => {
		const f = await fixture()
		try {
			const sessionId = await f.conversation()
			const { file, short, added } = await turnToAppend(f, sessionId)
			await keptWords(f, sessionId)
			appendFileSync(file, added)

			if (failure === 'a read that fails') {
				const restore = streamAs(file, async function* (start) {
					yield readFileSync(file).subarray(start)
					throw Object.assign(new Error('The disk failed.'), { code: 'EIO' })
				})
				await expect(keptWords(f, sessionId)).rejects.toThrow('The disk failed.')
				restore()
			} else {
				appendFileSync(file, 'not a record\n')
				await expect(keptWords(f, sessionId)).rejects.toThrow(/breaks at seq/)
				writeFileSync(file, Buffer.concat([short, added]))
			}

			// The records read before the failure are not there twice.
			const kept = await loadConversationSnapshot(f.state, sessionId, { kept: true })
			const strict = await loadConversationSnapshot(f.state, sessionId)
			expect(kept.records.map((record) => record.seq)).toEqual(
				strict.records.map((record) => record.seq),
			)
		} finally {
			await f.close()
		}
	},
)

it('looks again after a write that landed while it was reading', async () => {
	const f = await fixture()
	try {
		const sessionId = await f.conversation()
		const { file, short, added } = await turnToAppend(f, sessionId)
		const restore = streamAs(file, async function* (start) {
			yield readFileSync(file).subarray(start)
			appendFileSync(file, added)
		})
		const during = await keptWords(f, sessionId)
		restore()

		const walks = walksOf(sessionId)
		const after = await keptWords(f, sessionId)

		expect(walks).toEqual([short.length])
		expect(after.length).toBeGreaterThan(during.length)
	} finally {
		await f.close()
	}
})

it('counts the records’ time from a history, not from a question about facts', async () => {
	const f = await fixture()
	try {
		const sessionId = await f.conversation()
		const { file, added } = await turnToAppend(f, sessionId)
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
		await f.history(sessionId)

		vi.advanceTimersByTime(RECORDS_HELD_MS - 1)
		// One about a log that grew, one about a log that did not.
		appendFileSync(file, added)
		await readKeptConversationFacts(f.state, sessionId)
		await readKeptConversationFacts(f.state, sessionId)
		vi.advanceTimersByTime(1)

		const walks = walksOf(sessionId)
		await f.history(sessionId)
		expect(walks).toEqual([0])
	} finally {
		await f.close()
	}
})

it('works out an older log’s figures again when it has grown', async () => {
	const f = await fixture()
	try {
		const sessionId = await f.conversation({ keyed: false })
		const context = async () =>
			(await f.ask('namzu/session/context', { sessionId })) as { totalTokens: number }
		const before = await context()

		await f.turn(sessionId, `Say something about this: ${'word '.repeat(400)}`, { keyed: false })

		expect((await context()).totalTokens).toBeGreaterThan(before.totalTokens)
	} finally {
		await f.close()
	}
})

it('holds the records of one log at a time', async () => {
	const f = await fixture()
	try {
		const first = await f.conversation()
		const other = await f.conversation()
		await f.history(first)
		await f.history(other)

		const walks = walksOf(first)
		await f.history(first)
		expect(walks).toEqual([0])
	} finally {
		await f.close()
	}
})

it('does not hold the records of a log over the size limit', async () => {
	const f = await fixture()
	try {
		const sessionId = await f.conversation()
		reportAsTooLarge(conversationLogPath(f.state, sessionId))
		const walks = walksOf(sessionId)

		await f.history(sessionId)
		await f.history(sessionId)

		expect(walks).toEqual([0, 0])
	} finally {
		await f.close()
	}
})

it('keeps what it read of a bounded number of logs, the least recently asked about going first', async () => {
	const f = await fixture()
	try {
		const ids: SessionId[] = []
		for (let index = 0; index <= KEPT_LOGS; index++) ids.push(await startConversation(f.state))
		const [first, second] = ids as [SessionId, SessionId]
		for (const id of ids) await readKeptConversationFacts(f.state, id)

		const kept = walksOf(second)
		const dropped = walksOf(first)
		await readKeptConversationFacts(f.state, second)
		await readKeptConversationFacts(f.state, first)

		expect(kept).toEqual([])
		expect(dropped).toEqual([0])
	} finally {
		await f.close()
	}
})
