import { mkdirSync, mkdtempSync, realpathSync, statSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
	DiskSessionLog,
	type SessionLease,
	type SessionLog,
	createAssistantMessage,
	createUserMessage,
	generateMessageId,
	generateProjectId,
	generateTurnId,
} from '@namzu/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { RECENT_FROM_BYTES, readRecentRecords } from '../../integrations/sessions/recent-records.js'
import {
	closeSessions,
	conversationLogPath,
	openSessions,
	startConversation,
} from '../../integrations/sessions/store.js'
import { createPal } from '../../pals/store.js'
import { decideHeadlessTrust } from '../../permissions/headless-trust.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'
import { createDesktopHostExtensions } from '../desktop-host.js'

/** The newest turns of a long conversation, and a conversation another folder's engine is asked for. */

let root: string
let cwd: string
beforeEach(() => {
	root = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-recent-history-')))
	cwd = join(root, 'project')
	mkdirSync(join(cwd, '.git'), { recursive: true })
	mkdirSync(join(root, 'other', '.git'), { recursive: true })
	mkdirSync(join(root, 'state'))
	vi.stubEnv('NAMZU_HOME', join(root, 'state'))
})
afterEach(() => {
	vi.unstubAllEnvs()
	removeTempDir(root)
})

/** One finished turn; `between` is written after its question. */
async function exchange(
	log: SessionLog,
	lease: SessionLease,
	prompt: string,
	answer: string,
	between: readonly object[] = [],
) {
	const turnId = generateTurnId()
	const userMessageId = generateMessageId()
	await log.beginTurn(lease, {
		turnId,
		userMessageId,
		config: { model: 'fixture', timeoutMs: 0, tokenBudget: 0 },
	})
	const write = (record: object) => log.append(lease, { ...record, turnId } as never)
	const message = (messageId: string, role: string, content: object) =>
		write({ type: 'message', messageId, role, content })
	await message(userMessageId, 'user', createUserMessage(prompt))
	for (const record of between) await write(record)
	await message(generateMessageId(), 'assistant', createAssistantMessage(answer))
	await write({
		type: 'turn_completed',
		result: '',
		settlement: {
			status: 'completed',
			iterations: 1,
			usage: {
				promptTokens: 0,
				completionTokens: 0,
				totalTokens: 0,
				cachedTokens: 0,
				cacheWriteTokens: 0,
			},
			cost: { totalCost: 0, cacheDiscount: 0, unpricedTokens: 0 },
			durationMs: 0,
			resultSource: 'model',
			abandonedTaskIds: [],
			abandonedJobIds: [],
		},
	})
	return userMessageId
}

/** The engine of `folder`, which the person trusts unless told otherwise. */
function engine(folder: string, trusted = true) {
	const runtime = createCliAcpRuntime(
		{
			config: {},
			formatter: { name: 'text', print() {}, info() {}, error() {} },
		},
		{
			decideTrust: decideHeadlessTrust,
			resolveSession: async (sessionId: string) => ({ sessionId }),
		} as unknown as AcpRuntimeDependencies,
	)
	const host = createDesktopHostExtensions(runtime, folder)
	if (trusted) host['namzu/project/trust']({ confirmed: true, cwd: folder })
	return { host, close: () => runtime.close() }
}

/** A conversation of the project, written by `write`; `projectId` is the project its log names. */
async function conversation(
	write: (log: SessionLog, lease: SessionLease) => Promise<unknown>,
	projectId?: ReturnType<typeof generateProjectId>,
) {
	const state = await openSessions(cwd)
	const sessionId = await startConversation({ ...state, ...(projectId ? { projectId } : {}) })
	const log = DiskSessionLog.at(state.paths, {
		sessionId,
		sync: false,
	} as never)
	const lease = await log.claim({
		holder: 'test:recent-history',
		ttlMs: 60_000,
	})
	if (!lease) throw new Error('Expected fixture writer')
	await write(log, lease)
	await log.release(lease)
	return {
		sessionId,
		file: conversationLogPath(state, sessionId),
		close: () => closeSessions(state),
	}
}

/** What the work of a turn leaves in the log besides the words that are shown. */
const worked = (bytes: number) => ({
	type: 'message_completed',
	iteration: 1,
	messageId: generateMessageId(),
	stopReason: 'end_turn',
	content: 'w'.repeat(bytes),
})
const MB = 1024 * 1024
/** One turn that makes a log just long enough for its end to be read first. */
const longWork = (log: SessionLog, lease: SessionLease) =>
	exchange(
		log,
		lease,
		'a long piece of work',
		'done',
		Array.from({ length: RECENT_FROM_BYTES / MB }, () => worked(MB)),
	)
/** Such a log that goes on with turns of next to no words, each with `bytes` of work. */
const working = (turns: number, bytes: number) => async (log: SessionLog, lease: SessionLease) => {
	await longWork(log, lease)
	for (let turn = 1; turn <= turns; turn++)
		await exchange(log, lease, `question ${turn}`, `answer ${turn}`, [worked(bytes)])
}

type Page = { messages: { text: string }[]; work: unknown } | null

describe('the newest turns of a log', () => {
	const questions = (records: Awaited<ReturnType<typeof readRecentRecords>>) =>
		records?.flatMap((record) =>
			record.type === 'message' && record.role === 'user' ? [record.seq] : [],
		).length

	it('are whole turns from its end, and nothing where it is short', async () => {
		const { sessionId, file, close } = await conversation(async (log, lease) => {
			for (let turn = 1; turn <= 20; turn++)
				await exchange(log, lease, `question ${turn}`, 'a'.repeat(2_000))
		})
		const { size } = statSync(file)
		const bytes = Math.floor(size / 4)
		const recent = await readRecentRecords(file, sessionId, bytes, size)
		expect(recent?.[0]?.type).toBe('turn_started')
		expect(recent?.at(-1)?.type).toBe('turn_completed')
		expect(questions(recent)).toBeGreaterThanOrEqual(4)
		expect(questions(recent)).toBeLessThanOrEqual(5)
		expect(await readRecentRecords(file, sessionId, bytes, size + 1)).toBeUndefined()
		expect(await readRecentRecords(file, sessionId)).toBeUndefined()
		close()
	})

	it('are not told where something among them reaches back to what was not read', async () => {
		const edited = await conversation(async (log, lease) => {
			const first = await exchange(log, lease, 'question 1', 'a'.repeat(2_000))
			for (let turn = 2; turn <= 20; turn++)
				await exchange(log, lease, `question ${turn}`, 'a'.repeat(2_000), [
					...(turn === 19
						? [
								{
									type: 'message_edited',
									ignorable: true,
									targetMessageId: first,
									content: createUserMessage('cut'),
									reason: 'shortened',
								},
							]
						: []),
				])
		})
		const { size } = statSync(edited.file)
		const bytes = Math.floor(size / 4)
		expect(await readRecentRecords(edited.file, edited.sessionId, bytes, size)).toBeUndefined()
		edited.close()
	})
})

describe('the newest turns an application draws first', () => {
	it('are what the whole history shows there, and come only for a long conversation', async () => {
		const long = await conversation(async (log, lease) => {
			await longWork(log, lease)
			const answer = 'words of a reply '.repeat(3_500)
			for (let turn = 1; turn <= 30; turn++)
				await exchange(log, lease, `question ${turn}`, `${turn} ${answer}`, [worked(50_000)])
		})
		expect(statSync(long.file).size).toBeGreaterThan(RECENT_FROM_BYTES)
		const short = await conversation((log, lease) => exchange(log, lease, 'question', 'answer'))
		const { host, close } = engine(cwd)
		const ask = (
			method: 'namzu/conversations/recent' | 'namzu/conversations/history',
			sessionId: string,
		) => host[method]({ sessionId }) as Promise<Page>
		const recent = await ask('namzu/conversations/recent', long.sessionId)
		const whole = await ask('namzu/conversations/history', long.sessionId)
		expect(recent?.messages.length).toBeGreaterThan(4)
		expect(recent?.messages).toEqual(whole?.messages)
		expect(recent?.work).toEqual(whole?.work)
		expect(await ask('namzu/conversations/recent', short.sessionId)).toBeNull()
		await close()
		long.close()
		short.close()
	}, 60_000)

	it('do not come where the history shows more above them, or the log is another project’s', async () => {
		// The end of the log that is read holds some seventy turns; a page holds a hundred.
		const part = await conversation(working(90, 110_000))
		const foreign = await conversation(working(120, 30_000), generateProjectId())
		const { host, close } = engine(cwd)
		for (const { file, sessionId } of [part, foreign]) {
			expect(statSync(file).size).toBeGreaterThan(RECENT_FROM_BYTES)
			expect(await host['namzu/conversations/recent']({ sessionId })).toBeNull()
		}
		const whole = (await host['namzu/conversations/history']({
			sessionId: part.sessionId,
		})) as Page
		expect(whole?.messages).toHaveLength(182)
		await expect(
			Promise.resolve().then(() =>
				host['namzu/conversations/history']({ sessionId: foreign.sessionId }),
			),
		).rejects.toThrow('does not belong to this workspace')
		await close()
		part.close()
		foreign.close()
	}, 60_000)
})

describe('a conversation of another folder', () => {
	it('is told as the engine of that folder tells it', async () => {
		const { sessionId, close: closeLog } = await conversation((log, lease) =>
			exchange(log, lease, 'question', 'answer'),
		)
		const own = engine(cwd)
		const other = engine(join(root, 'other'))
		const ask = other.host['namzu/folders/history']
		const told = (await ask?.({ folder: cwd, sessionId })) as Page
		expect(told?.messages.map(({ text }) => text)).toEqual(['question', 'answer'])
		expect(told).toEqual(await own.host['namzu/conversations/history']({ sessionId }))
		expect(await ask?.({ folder: cwd, sessionId, recent: true })).toBeNull()
		// It is not one of the folder the engine itself runs in.
		await expect(
			Promise.resolve().then(() => ask?.({ folder: join(root, 'other'), sessionId })),
		).rejects.toThrow('does not belong to this project')
		await expect(
			Promise.resolve().then(() => ask?.({ folder: cwd, sessionId, whole: true })),
		).rejects.toThrow('Invalid conversation history request.')
		await own.close()
		await other.close()
		closeLog()
	})

	it('is not read where that folder is not trusted', async () => {
		const { sessionId, close: closeLog } = await conversation((log, lease) =>
			exchange(log, lease, 'question', 'answer'),
		)
		const other = engine(join(root, 'other'))
		const ask = other.host['namzu/folders/history']
		for (const recent of [true, false])
			await expect(
				Promise.resolve().then(() => ask?.({ folder: cwd, sessionId, recent })),
			).rejects.toThrow(/[Tt]rust/u)
		await other.close()
		closeLog()
	})

	it('is not reached by a link, a way out of a trusted folder, or an id that is a path', async () => {
		const { sessionId, close: closeLog } = await conversation((log, lease) =>
			exchange(log, lease, 'question', 'answer'),
		)
		const trusted = join(root, 'other')
		const other = engine(trusted)
		symlinkSync(cwd, join(trusted, 'link'))
		const ask = (folder: unknown, id: string = sessionId) =>
			Promise.resolve().then(() =>
				other.host['namzu/folders/history']?.({ folder, sessionId: id } as never),
			)
		for (const folder of [join(trusted, 'link'), `${trusted}/../project`])
			await expect(ask(folder)).rejects.toThrow('Trust this folder')
		for (const id of [`../../${sessionId}`, `${sessionId}/../${sessionId}`])
			await expect(ask(trusted, id)).rejects.toThrow('Invalid conversation id.')
		await expect(ask([cwd])).rejects.toThrow('Invalid folder.')
		await other.close()
		closeLog()
	})

	it('is not told where the folder is a Pal’s or the log is another project’s', async () => {
		// Its folder is a trusted one: what refuses it is that it is a Pal's.
		const pal = createPal({ name: 'Research' })
		const foreign = await conversation(working(120, 30_000), generateProjectId())
		const own = engine(cwd)
		const other = engine(join(root, 'other'))
		const ask = (folder: string, recent: boolean) =>
			Promise.resolve().then(() =>
				other.host['namzu/folders/history']?.({ folder, sessionId: foreign.sessionId, recent }),
			)
		for (const recent of [true, false])
			await expect(ask(pal.workspace, recent)).rejects.toThrow('Trust this folder')
		expect(await ask(cwd, true)).toBeNull()
		await expect(ask(cwd, false)).rejects.toThrow('does not belong to this workspace')
		await own.close()
		await other.close()
		foreign.close()
	}, 60_000)
})
