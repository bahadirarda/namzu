import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
	DiskSessionLog,
	type Message,
	type SessionLease,
	type SessionLog,
	createAssistantMessage,
	createUserMessage,
	generateMessageId,
	generateTurnId,
} from '@namzu/sdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { FileCheckpointStore } from '../../checkpoints/store.js'
import { searchPastConversations } from '../../integrations/sessions/past-conversations.js'
import { readPersonWords } from '../../integrations/sessions/person-words.js'
import {
	closeSessions,
	conversationLogPath,
	listRecent,
	loadConversationSnapshot,
	openSessions,
	readSaidInConversation,
	seedConversationHistory,
	startConversation,
} from '../../integrations/sessions/store.js'
import { conversationMarkdown } from '../../integrations/sessions/transcript-export.js'
import { loadWholeConversation } from '../../integrations/sessions/whole-conversation.js'
import { decideHeadlessTrust } from '../../permissions/headless-trust.js'
import { readLatestTurnId } from '../../tui/turn-changes.js'
import { historyBeforeReplaced } from '../acp-replace.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'
import { createDesktopHostExtensions } from '../desktop-host.js'

/**
 * A rewind is shown where it happened, and its undo and redo bring back what it took out, in a
 * conversation nothing has loaded since the app started.
 */

let root: string
let cwd: string
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'namzu-history-rewind-'))
	cwd = join(root, 'project')
	mkdirSync(join(cwd, '.git'), { recursive: true })
	mkdirSync(join(root, 'state'))
	vi.stubEnv('NAMZU_HOME', join(root, 'state'))
})
afterEach(() => {
	vi.unstubAllEnvs()
	removeTempDir(root)
})

async function exchange(
	log: SessionLog,
	lease: SessionLease,
	prompt: string,
	answer: string,
	rewindKeeping?: readonly string[],
	/** Messages of a fork's copy the rewind kept, which have no ids and are carried by value. */
	carried: readonly Message[] = [],
	/** A shortening this turn made first, and its copy of a message it went on with. */
	shortening?: { copy: Message },
	/** A message whose text a shortening in this turn cut. */
	cut?: { target: string; content: string },
	/** Also write the reply as the model finished it, which is what a search reads. */
	completed?: true,
) {
	const turnId = generateTurnId()
	const userMessageId = generateMessageId()
	const begun = await log.beginTurn(lease, {
		turnId,
		userMessageId,
		config: { model: 'fixture', timeoutMs: 0, tokenBudget: 0 },
	})
	if (shortening) {
		await log.append(lease, { ...(await summarised(log, [])), turnId })
		await log.append(lease, {
			type: 'message',
			turnId,
			messageId: generateMessageId(),
			role: 'user',
			content: shortening.copy as never,
		})
	}
	if (cut)
		await log.append(lease, {
			type: 'message_edited',
			turnId,
			ignorable: true,
			targetMessageId: cut.target as never,
			content: createUserMessage(cut.content),
			reason: 'shortened',
		})
	if (rewindKeeping) {
		// What the engine writes for a message sent after a rewind, before the message itself.
		await log.append(lease, {
			type: 'conversation_rewind',
			turnId,
			ignorable: true,
			compactionId: 'rewound',
			rewindId: 'rewound',
		})
		await log.append(lease, {
			type: 'compaction',
			turnId,
			compactionId: 'rewound',
			strategy: 'edit',
			trigger: 'manual',
			replacesSeqRange: [1, begun.record.seq],
			summary: [...carried],
			keptMessageIds: [...rewindKeeping] as never,
			tokensBefore: 0,
			tokensAfter: 0,
		})
	}
	await log.append(lease, {
		type: 'message',
		turnId,
		messageId: userMessageId,
		role: 'user',
		content: createUserMessage(prompt),
	})
	const answerId = generateMessageId()
	if (completed)
		await log.append(lease, {
			type: 'message_completed',
			turnId,
			iteration: 1,
			messageId: answerId,
			stopReason: 'end_turn',
			content: answer,
		})
	await log.append(lease, {
		type: 'message',
		turnId,
		messageId: answerId,
		role: 'assistant',
		content: createAssistantMessage(answer),
	})
	await log.append(lease, {
		type: 'turn_completed',
		turnId,
		result: answer,
		settlement: {
			status: 'completed' as const,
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
			resultSource: 'model' as const,
			abandonedTaskIds: [],
			abandonedJobIds: [],
		},
	})
	return [userMessageId, answerId]
}

/** A conversation of this project, ready to be written and then read as the app reads it. */
async function hosted() {
	const runtime = createCliAcpRuntime(
		{ config: {}, formatter: { name: 'text', print() {}, info() {}, error() {} } },
		{
			decideTrust: decideHeadlessTrust,
			resolveSession: async (sessionId: string) => ({ sessionId }),
		} as unknown as AcpRuntimeDependencies,
	)
	const host = createDesktopHostExtensions(runtime, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const state = await openSessions(cwd)
	const sessionId = await startConversation(state)
	const log = DiskSessionLog.at(state.paths, { sessionId })
	const claim = async () => {
		const lease = await log.claim({ holder: 'test:history-rewind', ttlMs: 30_000 })
		if (!lease) throw new Error('Expected fixture writer')
		return lease
	}
	const history = async () =>
		(await host['namzu/conversations/history']({
			sessionId,
			includeForkPositions: true,
		})) as History
	const close = async () => {
		closeSessions(state)
		await runtime.close()
	}
	return { host, state, sessionId, log, claim, history, close }
}

/** As a summary of everything said so far does, keeping `kept` by id. */
async function summarised(log: SessionLog, kept: readonly string[]) {
	const upTo = (await log.head())?.pointer.seq ?? 1
	return {
		type: 'compaction' as const,
		compactionId: 'summarised',
		strategy: 'summary',
		trigger: 'manual' as const,
		replacesSeqRange: [1, upTo] as [number, number],
		summary: [createAssistantMessage('what was said')],
		keptMessageIds: [...kept] as never,
		tokensBefore: 100,
		tokensAfter: 10,
	}
}

type History = {
	messages: { text: string; userOrdinal?: number; shortened?: true; rewindRefusal?: string }[]
	work: {
		rewinds?: { index: number; rewindId: string; restoresSeq: number; undone: boolean }[]
	}
}

it('places a rewind in the history and switches it back and forth after a restart', async () => {
	const runtime = createCliAcpRuntime(
		{ config: {}, formatter: { name: 'text', print() {}, info() {}, error() {} } },
		{
			decideTrust: decideHeadlessTrust,
			resolveSession: async (sessionId: string) => ({ sessionId }),
		} as unknown as AcpRuntimeDependencies,
	)
	const host = createDesktopHostExtensions(runtime, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const state = await openSessions(cwd)
	const sessionId = await startConversation(state)
	const log = DiskSessionLog.at(state.paths, { sessionId })
	const lease = await log.claim({ holder: 'test:history-rewind', ttlMs: 30_000 })
	if (!lease) throw new Error('Expected fixture writer')
	const first = await exchange(log, lease, 'first question', 'first answer')
	await exchange(log, lease, 'second question', 'second answer')
	await exchange(log, lease, 'second again', 'new answer', first)
	await log.release(lease)

	const history = async () =>
		(await host['namzu/conversations/history']({
			sessionId,
			includeForkPositions: true,
		})) as History
	const texts = (page: History) => page.messages.map((message) => message.text)

	const after = await history()
	expect(texts(after)).toEqual(['first question', 'first answer', 'second again', 'new answer'])
	expect(after.work.rewinds).toMatchObject([{ index: 2, rewindId: 'rewound', undone: false }])

	const mark = after.work.rewinds?.[0]
	if (!mark) throw new Error('Expected a rewind')
	const switchTo = host['namzu/conversations/rewind-switch']
	if (!switchTo) throw new Error('Expected the switch to be offered')
	await switchTo({ sessionId, rewindId: mark.rewindId, restoresSeq: mark.restoresSeq })
	const undone = await history()
	expect(texts(undone)).toEqual([
		'first question',
		'first answer',
		'second question',
		'second answer',
	])
	expect(undone.work.rewinds).toMatchObject([{ index: 2, undone: true }])
	// The button drawn before the switch no longer names what is there.
	await expect(
		switchTo({ sessionId, rewindId: mark.rewindId, restoresSeq: mark.restoresSeq }),
	).rejects.toThrow('has changed')
	// What the search reads follows the conversation back.
	const said = await readPersonWords(conversationLogPath(state, sessionId), 'undone')
	expect(said.words).toEqual(['first question', 'second question'])

	const redo = undone.work.rewinds?.[0]
	if (!redo) throw new Error('Expected a redo')
	await switchTo({ sessionId, rewindId: redo.rewindId, restoresSeq: redo.restoresSeq })
	const redone = await history()
	expect(texts(redone)).toEqual(texts(after))
	expect(redone.work.rewinds).toMatchObject([{ index: 2, undone: false }])

	closeSessions(state)
	await runtime.close()
})

it('rewinds to an earlier message, which an edit of the last one would refuse', async () => {
	const runtime = createCliAcpRuntime(
		{ config: {}, formatter: { name: 'text', print() {}, info() {}, error() {} } },
		{
			decideTrust: decideHeadlessTrust,
			resolveSession: async (sessionId: string) => ({ sessionId }),
		} as unknown as AcpRuntimeDependencies,
	)
	createDesktopHostExtensions(runtime, cwd)['namzu/project/trust']({ confirmed: true, cwd })
	const state = await openSessions(cwd)
	const sessionId = await startConversation(state)
	const log = DiskSessionLog.at(state.paths, { sessionId })
	const lease = await log.claim({ holder: 'test:history-rewind', ttlMs: 30_000 })
	if (!lease) throw new Error('Expected fixture writer')
	const [firstId] = await exchange(log, lease, 'first question', 'first answer')
	await exchange(log, lease, 'second question', 'second answer')
	await log.release(lease)
	const saved = await loadConversationSnapshot(state, sessionId)
	const target = { ordinal: 0, content: 'first question', messageId: firstId as never }
	expect(() => historyBeforeReplaced(saved.messages, saved.records, target)).toThrow(
		'Only the last message',
	)
	expect(historyBeforeReplaced(saved.messages, saved.records, { ...target, rewind: true })).toEqual(
		[],
	)
	// Nothing was shortened, so the person's view is the model's own.
	expect(await loadWholeConversation(state, sessionId, saved.records)).toBeNull()
	closeSessions(state)
	await runtime.close()
})

it('says which message a shortening keeps the conversation from going back to', async () => {
	const { log, claim, history, close } = await hosted()
	const lease = await claim()
	await exchange(log, lease, 'first question', 'first answer')
	const second = await exchange(log, lease, 'second question', 'second answer')
	// The message stays with the model by id, so it is not marked shortened as a whole.
	await log.append(lease, await summarised(log, second))
	await log.release(lease)

	const row = (await history()).messages.find((message) => message.text === 'second question')
	expect(row).toMatchObject({
		userOrdinal: 0,
		rewindRefusal:
			'This conversation was shortened after that message, so it can’t be rewound to it.',
	})
	expect(row).not.toHaveProperty('shortened')
	await close()
})

it('says so too in a page read without positions, as the app reads them', async () => {
	const { host, sessionId, log, claim, close } = await hosted()
	const lease = await claim()
	await exchange(log, lease, 'first question', 'first answer')
	const second = await exchange(log, lease, 'second question', 'second answer')
	await log.append(lease, await summarised(log, second))
	await log.release(lease)

	const page = (await host['namzu/conversations/history']({ sessionId })) as History
	const row = page.messages.find((message) => message.text === 'second question')
	expect(row).not.toHaveProperty('userOrdinal')
	expect(row?.rewindRefusal).toContain('was shortened after that message')
	await close()
})

it('gives back the words a shortening on an undone branch had cut', async () => {
	const { host, state, sessionId, log, claim, history, close } = await hosted()
	const lease = await claim()
	const first = await exchange(log, lease, 'first question', 'first answer')
	await exchange(log, lease, 'second question', 'second answer')
	await exchange(log, lease, 'second again', 'new answer', first)
	await exchange(log, lease, 'and more', 'more answer', undefined, [], undefined, {
		target: first[0] as string,
		content: 'first…',
	})
	await log.release(lease)
	const words = async () =>
		(await readPersonWords(conversationLogPath(state, sessionId), 'undone')).words
	const searched = async () =>
		(await readSaidInConversation(state, sessionId, false))?.said.split('\n') ?? []
	expect(await searched()).toContain('first…')

	const mark = (await history()).work.rewinds?.[0]
	if (!mark) throw new Error('Expected a rewind')
	await host['namzu/conversations/rewind-switch']?.({
		sessionId,
		rewindId: mark.rewindId,
		restoresSeq: mark.restoresSeq,
	})
	expect(await searched()).toContain('first question')
	expect(await searched()).not.toContain('first…')
	expect(await words()).toContain('first question')
	await close()
})

it('quotes nothing a rewind took out when another conversation searches this one', async () => {
	const { state, sessionId, log, claim, close } = await hosted()
	const lease = await claim()
	const reply = (prompt: string, answer: string, keeping?: readonly string[]) =>
		exchange(log, lease, prompt, answer, keeping, [], undefined, undefined, true)
	const first = await reply('which colour', 'the colour is open')
	await reply('and the invoice', 'the invoice is red')
	await reply('the invoice, again', 'the invoice is green', first)
	await log.release(lease)
	const other = await startConversation(state)
	const excerpts = async (query: string) =>
		(await searchPastConversations(state, other, { query })).map((match) => match.excerpt)

	expect(await excerpts('invoice is')).toEqual([expect.stringContaining('the invoice is green')])
	expect(await excerpts('is red')).toEqual([])
	await close()
})

/** The turns of a log, in the order they were sent. */
async function turnsOf(log: SessionLog): Promise<string[]> {
	const ids: string[] = []
	for await (const { record } of log.read())
		if (record.type === 'turn_started') ids.push(record.turnId)
	return ids
}

it('takes the latest reply of a rewound conversation to be one it still has', async () => {
	const { state, sessionId, log, claim, history, host, close } = await hosted()
	const lease = await claim()
	const first = await exchange(log, lease, 'first question', 'first answer')
	await exchange(log, lease, 'second question', 'second answer')
	await exchange(log, lease, 'second again', 'new answer', first)
	await log.release(lease)
	const [, second, again] = await turnsOf(log)
	const latest = () => readLatestTurnId(conversationLogPath(state, sessionId), sessionId)
	expect(await latest()).toBe(again)

	const mark = (await history()).work.rewinds?.[0]
	if (!mark) throw new Error('Expected a rewind')
	await host['namzu/conversations/rewind-switch']?.({
		sessionId,
		rewindId: mark.rewindId,
		restoresSeq: mark.restoresSeq,
	})
	expect(await latest()).toBe(second)
	await close()
})

it('exports the conversation a rewind and its undo left, not the reply that is off it', async () => {
	const { state, sessionId, log, claim, history, host, close } = await hosted()
	const lease = await claim()
	const first = await exchange(log, lease, 'first question', 'first answer')
	await exchange(log, lease, 'second question', 'second answer')
	await exchange(log, lease, 'second again', 'new answer', first)
	await log.release(lease)
	const exported = async () => (await conversationMarkdown(state, sessionId)).markdown
	const after = await exported()
	expect(after).toContain('new answer')
	expect(after).not.toContain('second answer')

	const mark = (await history()).work.rewinds?.[0]
	if (!mark) throw new Error('Expected a rewind')
	await host['namzu/conversations/rewind-switch']?.({
		sessionId,
		rewindId: mark.rewindId,
		restoresSeq: mark.restoresSeq,
	})
	const undone = await exported()
	expect(undone).toContain('second answer')
	expect(undone).not.toContain('new answer')
	await close()
})

it('takes files back to a prompt without starting at a reply that was rewound away', async () => {
	const { state, sessionId, log, claim, host, close } = await hosted()
	const lease = await claim()
	const first = await exchange(log, lease, 'first question', 'first answer')
	await exchange(log, lease, 'second question', 'second answer')
	await exchange(log, lease, 'second again', 'new answer', first)
	await log.release(lease)
	const [, left, kept] = await turnsOf(log)

	const file = join(cwd, 'a.txt')
	writeFileSync(file, 'before the rewound reply')
	const store = new FileCheckpointStore(state.paths.fileHistory({ sessionId }), cwd)
	for (const [turnId, prompt, content] of [
		[left, 'second question', 'what the rewound reply left'],
		[kept, 'second again', 'what the new reply wrote'],
	] as const) {
		store.beginTurn(prompt, turnId as string, { promptOrdinal: 1 })
		await store.snapshot(file, { turnId: turnId as string, tool: 'edit', toolUseId: prompt })
		writeFileSync(file, content)
		await store.settle(file, { ok: true, first: true, turnId: turnId as string })
	}
	await store.release()

	await host['namzu/turns/rewind']?.({
		sessionId,
		userOrdinal: 1,
		expectedText: 'second again',
	})
	expect(readFileSync(file, 'utf8')).toBe('what the rewound reply left')
	await close()
})

it('does not show the history as shortened for what only an undone branch shortened', async () => {
	const { host, state, sessionId, log, claim, history, close } = await hosted()
	const lease = await claim()
	const first = await exchange(log, lease, 'first question', 'first answer')
	await exchange(log, lease, 'second question', 'second answer')
	await exchange(log, lease, 'second again', 'new answer', first)
	await log.append(lease, await summarised(log, []))
	await log.release(lease)
	const mark = (await history()).work.rewinds?.[0]
	if (!mark) throw new Error('Expected a rewind')
	await host['namzu/conversations/rewind-switch']?.({
		sessionId,
		rewindId: mark.rewindId,
		restoresSeq: mark.restoresSeq,
	})
	const saved = await loadConversationSnapshot(state, sessionId)
	expect(await loadWholeConversation(state, sessionId, saved.records)).toBeNull()
	await close()
})

it.each([
	['short', 'copied first answer'],
	// Long enough to be kept apart from its record.
	['long', 'copied first answer '.repeat(20_000)],
])('takes a rewound copy out by place, with a %s answer', async (_, answer) => {
	const { state, sessionId, log, claim, history, close } = await hosted()
	const copied = [
		createUserMessage('continue'),
		createAssistantMessage(answer),
		createUserMessage('continue'),
		createAssistantMessage('copied second answer'),
	]
	await seedConversationHistory(state, sessionId, copied)
	const lease = await claim()
	await exchange(log, lease, 'asked here', 'answered here', [], copied.slice(0, 2))
	// The line stands where the rewind cut, after the first copied exchange.
	expect((await history()).work?.rewinds?.map((rewind) => rewind.index)).toEqual([2])
	await log.append(lease, await summarised(log, []))
	await log.release(lease)

	const saved = await loadConversationSnapshot(state, sessionId)
	const whole = await loadWholeConversation(state, sessionId, saved.records)
	expect(whole?.messages.map((message) => String(message.content).slice(0, 19))).toEqual([
		'continue',
		'copied first answer',
		'asked here',
		'answered here',
	])
	const said = await readPersonWords(conversationLogPath(state, sessionId), 'rewound')
	// A copy kept apart from its record is not among the person's words at all.
	expect(said.words.filter((word) => word === 'continue').length).toBeLessThan(2)
	expect(said.words).toContain('asked here')
	const searched = (await readSaidInConversation(state, sessionId, false))?.said
	expect(searched).not.toContain('copied second answer')
	await close()
})

it('leaves out of what is searched a copied message a rewind took out', async () => {
	const { state, sessionId, log, claim, history, close } = await hosted()
	const copied = [
		createUserMessage('copied first'),
		createAssistantMessage('copied first answer'),
		createUserMessage('copied second'),
		createAssistantMessage('copied second answer'),
	]
	await seedConversationHistory(state, sessionId, copied)
	const lease = await claim()
	await exchange(log, lease, 'asked here', 'answered here', [], copied.slice(0, 2))
	await log.release(lease)

	const said = await readPersonWords(conversationLogPath(state, sessionId), 'rewound')
	expect(said.words).toEqual(['copied first', 'asked here'])
	expect((await history()).messages.map((message) => message.text)).not.toContain('copied second')
	await close()
})

it('does not leave a message marked shortened by what an undone branch summarised', async () => {
	const { host, sessionId, log, claim, history, close } = await hosted()
	const lease = await claim()
	const first = await exchange(log, lease, 'first question', 'first answer')
	await exchange(log, lease, 'second question', 'second answer')
	await exchange(log, lease, 'second again', 'new answer', first)
	// A shortening on the rewound branch appends its own copy of the message it went on with.
	await exchange(log, lease, 'and more', 'more answer', undefined, [], {
		copy: createUserMessage('first question'),
	})
	await log.release(lease)

	const mark = (await history()).work.rewinds?.[0]
	if (!mark) throw new Error('Expected a rewind')
	await host['namzu/conversations/rewind-switch']?.({
		sessionId,
		rewindId: mark.rewindId,
		restoresSeq: mark.restoresSeq,
	})
	const row = (await history()).messages.find((message) => message.text === 'first question')
	expect(row).toMatchObject({ userOrdinal: 0 })
	expect(row).not.toHaveProperty('shortened')
	await close()
})

it('places a rewind after a shortening where it happened, not at the start', async () => {
	const { log, claim, history, close } = await hosted()
	const lease = await claim()
	await exchange(log, lease, 'first question', 'first answer')
	await exchange(log, lease, 'second question', 'second answer')
	// Nothing is kept by id, so the model holds only the summary and what comes after.
	const summary = await summarised(log, [])
	await log.append(lease, summary)
	await exchange(log, lease, 'third question', 'third answer')
	// The rewind keeps the summary, which has no id and so is carried by value.
	await exchange(log, lease, 'third again', 'new answer', [], summary.summary)
	await log.release(lease)

	const page = await history()
	expect(page.messages.map((message) => message.text)).toEqual([
		'first question',
		'first answer',
		'second question',
		'second answer',
		'third again',
		'new answer',
	])
	expect(page.work.rewinds).toMatchObject([{ index: 4 }])
	await close()
})

it('still lists a conversation a rewind left nothing in, and names a copy by what stays', async () => {
	const { state, sessionId, log, claim, close } = await hosted()
	const copied = [createUserMessage('copied opening'), createAssistantMessage('copied answer')]
	await seedConversationHistory(state, sessionId, copied)
	const lease = await claim()
	// Rewound to before the copied opening, and the message sent from there taken back again.
	await exchange(log, lease, 'something else', 'an answer', [])
	const listed = async () => (await listRecent(state))[0]
	expect((await listed())?.preview).not.toContain('copied opening')
	const upTo = (await log.head())?.pointer.seq ?? 1
	await log.append(lease, {
		type: 'compaction',
		compactionId: 'taken-back',
		strategy: 'edit',
		trigger: 'manual',
		replacesSeqRange: [1, upTo],
		summary: [],
		keptMessageIds: [],
		tokensBefore: 0,
		tokensAfter: 0,
	})
	await log.release(lease)
	expect((await listed())?.id).toBe(sessionId)
	await close()
})

it('finds a current reply behind many that a rewind took out', async () => {
	const { host, state, sessionId, log, claim, close } = await hosted()
	const lease = await claim()
	const reply = (prompt: string, answer: string, keeping?: readonly string[]) =>
		exchange(log, lease, prompt, answer, keeping, [], undefined, undefined, true)
	for (let at = 0; at < 9; at++) await reply(`question ${at}`, `old zebra ${at}`)
	await reply('asked again', 'new zebra', [])
	await log.release(lease)
	await state.index.refresh({
		slug: state.slug,
		logPath: conversationLogPath(state, sessionId),
		sessionId,
	})
	const found = (await host['namzu/conversations/search']({ query: 'zebra' })) as {
		hits: unknown[]
	}
	expect(found.hits).toHaveLength(1)
	await close()
})
