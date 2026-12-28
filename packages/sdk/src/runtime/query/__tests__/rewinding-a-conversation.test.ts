import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { removeTempDirs } from '../../../__fixtures__/temp-dir.js'
import { readFoldedHistory } from '../../../manager/session/turn-recorder.js'
import { MockLLMProvider } from '../../../provider/mock.js'
import {
	blockerOfReplacement,
	followCopiedHistory,
	recordsLeftByRewinds,
	rewindSwitchDrafts,
	turnsLeftByRewinds,
	turnsReplacedByEdits,
} from '../../../store/session-log/edit.js'
import { foldSessionMessages, readRewindMarks } from '../../../store/session-log/fold.js'
import { InMemorySessionLog } from '../../../store/session-log/index.js'
import { fixtureId } from '../../../test-support/ids.js'
import type { MessageId, TurnId } from '../../../types/ids/index.js'
import {
	type Message,
	createAssistantMessage,
	createUserMessage,
} from '../../../types/message/index.js'
import type { SessionRecord } from '../../../types/session/records.js'
import { generateMessageId, generateTurnId } from '../../../utils/id.js'
import { drainQuery } from '../index.js'

/**
 * A person goes back to before an earlier message and sends from there. What followed leaves the
 * conversation, stays in the log, and an undo brings all of it back; a redo swaps again.
 */

const dirs: string[] = []
afterEach(async () => {
	await removeTempDirs(dirs)
	dirs.length = 0
})

const scope = {
	projectId: fixtureId.project('rewind'),
	sessionId: fixtureId.session('rewind'),
	topicId: fixtureId.topic('rewind'),
	tenantId: fixtureId.tenant('rewind'),
}

type From = { ordinal: number; content: string; rewind?: boolean }

/** With `copied`, a fork that opened with those messages instead of having said them here. */
async function conversation(copied?: Message[]) {
	const dir = await mkdtemp(join(tmpdir(), 'namzu-rewind-'))
	dirs.push(dir)
	const provider = new MockLLMProvider({
		turns: Array.from({ length: 8 }, (_, index) => ({ text: `answer ${index + 1}` })),
	})
	const sessionLog = new InMemorySessionLog({ sessionId: scope.sessionId })
	const send = (text: string, replaceFrom?: From) =>
		drainQuery(
			{
				...scope,
				provider,
				toolsets: [],
				sessionLog,
				agentId: 'rewind',
				agentName: 'Rewind',
				workingDirectory: dir,
				turnConfig: { model: 'mock', timeoutMs: 20_000, tokenBudget: 100_000, maxIterations: 2 },
				messages: [createUserMessage(text)],
				...(replaceFrom ? { replaceFrom } : {}),
			},
			() => {},
		)
	const records = async () => {
		const all: SessionRecord[] = []
		for await (const { record } of sessionLog.read({ mode: 'tolerant' })) all.push(record)
		return all
	}
	const folded = async () =>
		(await readFoldedHistory(sessionLog))
			.map((entry) => entry.message)
			.filter((message) => message.role !== 'system')
	const shown = async () => (await folded()).map((message) => message.content)
	/** Undo or redo the newest rewind the conversation stands on. */
	const swap = async () => {
		const all = await records()
		const mark = readRewindMarks(all).at(-1)
		if (!mark) throw new Error('no rewind to swap')
		const lease = await sessionLog.claim({ holder: 'test', ttlMs: 60_000 })
		if (!lease) throw new Error('no lease')
		for (const draft of await rewindSwitchDrafts(all, mark)) await sessionLog.append(lease, draft)
		await sessionLog.release(lease)
	}
	const shorten = async (summary: string) => {
		const all = await records()
		const lease = await sessionLog.claim({ holder: 'test', ttlMs: 60_000 })
		if (!lease) throw new Error('no lease')
		await sessionLog.append(lease, {
			type: 'compaction',
			compactionId: `shortened-${all.length}`,
			strategy: 'summary',
			trigger: 'manual',
			replacesSeqRange: [1, all.at(-1)?.seq ?? 1],
			summary: [{ role: 'assistant', content: summary }],
			// The last exchange stays in full, so there is still a message to go back before.
			keptMessageIds: (await folded()).slice(-2).flatMap((message) => message.id ?? []),
			tokensBefore: 100,
			tokensAfter: 10,
		})
		await sessionLog.release(lease)
	}
	if (copied) {
		const lease = await sessionLog.claim({ holder: 'test', ttlMs: 60_000 })
		if (!lease) throw new Error('no lease')
		await sessionLog.append(lease, {
			type: 'session_started',
			projectId: scope.projectId,
			tenantId: scope.tenantId,
			topicId: scope.topicId,
			cwd: dir,
			agent: { id: 'rewind', name: 'Rewind' },
		})
		await sessionLog.append(lease, {
			type: 'compaction',
			compactionId: 'copied',
			strategy: 'fork',
			trigger: 'manual',
			replacesSeqRange: [1, 1],
			summary: copied,
			keptMessageIds: [],
			tokensBefore: 0,
			tokensAfter: 0,
		})
		await sessionLog.release(lease)
	} else {
		await send('first question')
		await send('second question')
	}
	await send('third question')
	/** As a shortening that cuts one message's text does, in the newest turn. */
	const cutText = async (targetMessageId: MessageId, content: string) => {
		const turnId = generateTurnId()
		const lease = await sessionLog.claim({ holder: 'test', ttlMs: 60_000 })
		if (!lease) throw new Error('no lease')
		await sessionLog.beginTurn(lease, {
			turnId,
			userMessageId: generateMessageId(),
			config: { model: 'mock', timeoutMs: 0, tokenBudget: 0 },
		})
		await sessionLog.append(lease, {
			type: 'message_edited',
			turnId,
			ignorable: true,
			targetMessageId,
			content: createUserMessage(content),
			reason: 'shortened',
		})
		await sessionLog.release(lease)
	}
	return {
		cutText,
		provider,
		send,
		records,
		folded,
		shown,
		swap,
		shorten,
	}
}

const whole = [
	'first question',
	'answer 1',
	'second question',
	'answer 2',
	'third question',
	'answer 3',
]
const rewound = ['first question', 'answer 1', 'second, again', 'answer 4']
const back = { ordinal: 1, content: 'second question', rewind: true }

describe('rewinding a conversation', () => {
	it('names the turns a rewind took out apart from those an edit replaced', async () => {
		const { send, records, swap } = await conversation()
		const turns = async () =>
			(await records()).flatMap((record) => (record.type === 'turn_started' ? [record.turnId] : []))
		const [, second, third] = await turns()
		await send('second, again', back)
		expect([...turnsLeftByRewinds(await records())]).toEqual([second, third])

		await swap()
		const again = (await turns()).at(-1)
		expect([...turnsLeftByRewinds(await records())]).toEqual([again])
		// An edit of the last message is no rewind: its turn's files follow the new message.
		await send('third, edited', { ordinal: 2, content: 'third question' })
		expect([...turnsLeftByRewinds(await records())]).toEqual([again])
		expect([...turnsReplacedByEdits(await records())]).toEqual([again, third])
	})

	it('goes back past later messages and keeps them for the undo', async () => {
		const { send, records, folded, shown, swap } = await conversation()
		const ids = (await folded()).map((message) => message.id)
		await send('second, again', back)
		expect(await shown()).toEqual(rewound)
		const [mark] = readRewindMarks(await records())
		expect(mark).toMatchObject({ undone: false, userMessagesBefore: 1, afterMessageId: ids[1] })
		expect(mark?.cutSeq).toBe(
			(await records()).find((record) => record.type === 'message' && record.messageId === ids[2])
				?.seq,
		)

		await swap()
		expect(await shown()).toEqual(whole)
		// The messages come back as they were, under their own ids.
		expect((await folded()).map((message) => message.id)).toEqual(ids)
		expect(readRewindMarks(await records())).toMatchObject([
			{ rewindId: mark?.rewindId, undone: true },
		])

		await swap()
		expect(await shown()).toEqual(rewound)
		expect(readRewindMarks(await records())).toMatchObject([
			{ rewindId: mark?.rewindId, undone: false },
		])
	})

	it('swaps back and forth with what was said after the rewind', async () => {
		const { send, shown, swap } = await conversation()
		await send('second, again', back)
		await send('and more')
		const branch = [...rewound, 'and more', 'answer 5']
		await swap()
		expect(await shown()).toEqual(whole)
		await send('on from the old one')
		await swap()
		expect(await shown()).toEqual(branch)
		await swap()
		expect(await shown()).toEqual([...whole, 'on from the old one', 'answer 6'])
	})

	it('reads the same on a release that does not know rewinds', async () => {
		const { send, records, shown, swap } = await conversation()
		await send('second, again', back)
		await swap()
		const older = (await records()).filter((record) => record.type !== 'conversation_rewind')
		const read = (await foldSessionMessages(older))
			.filter((message: Message) => message.role !== 'system')
			.map((message) => message.content)
		expect(read).toEqual(await shown())
	})

	it('tells a reader of records which turns the conversation no longer holds', async () => {
		const { send, records, swap } = await conversation()
		await send('second, again', back)
		const turns = async () => {
			const all = await records()
			const replaced = turnsReplacedByEdits(all)
			return all.flatMap((record) =>
				record.type === 'turn_started' ? [replaced.has(record.turnId)] : [],
			)
		}
		expect(await turns()).toEqual([false, true, true, false])
		await swap()
		expect(await turns()).toEqual([false, false, false, true])
		await swap()
		expect(await turns()).toEqual([false, true, true, false])
	})

	it('is refused before a shortening, and allowed again once the shortened branch is left', async () => {
		const { send, records, folded, shorten, swap, shown } = await conversation()
		await send('second, again', back)
		await shorten('what was said')
		await expect(
			send('once more', { ordinal: 0, content: 'second, again', rewind: true }),
		).rejects.toThrow('was shortened after that message')
		// The shortening was made on the branch this undo leaves, so it holds nothing back.
		await swap()
		expect(await shown()).toEqual(whole)
		const messages = await folded()
		expect(blockerOfReplacement(messages, await records(), 2, { rewind: true })).toBeUndefined()
	})

	it('names what was written on a branch an undo or a redo left', async () => {
		const { send, records, shorten, swap } = await conversation()
		await send('second, again', back)
		await shorten('on the rewound branch')
		const shortenings = async () => {
			const all = await records()
			const left = recordsLeftByRewinds(all)
			return all.flatMap((record) =>
				record.type === 'compaction' && record.strategy === 'summary' ? [left.has(record.seq)] : [],
			)
		}
		expect(await shortenings()).toEqual([false])
		await swap()
		expect(await shortenings()).toEqual([true])
		await swap()
		expect(await shortenings()).toEqual([false])
	})

	it('forgets a rewind that a further one goes back past', async () => {
		const { send, records, swap, shown } = await conversation()
		await send('third, again', { ordinal: 2, content: 'third question', rewind: true })
		await send('second, again', back)
		const marks = readRewindMarks(await records())
		expect(marks).toMatchObject([{ userMessagesBefore: 1 }])
		// Undoing it brings the earlier rewind back with the messages it sat among.
		await swap()
		expect(readRewindMarks(await records())).toMatchObject([
			{ userMessagesBefore: 2, undone: false },
			{ userMessagesBefore: 1, undone: true },
		])
		expect((await shown()).at(-2)).toBe('third, again')
	})

	it('brings a message back whole, whatever the branch left behind cut of it', async () => {
		const { send, folded, shown, swap, cutText } = await conversation()
		await send('second, again', back)
		const [first] = await folded()
		await cutText(first?.id as MessageId, 'first…')
		expect((await shown())[0]).toBe('first…')
		await swap()
		expect((await shown())[0]).toBe('first question')
		await swap()
		expect((await shown())[0]).toBe('first…')
	})

	it('keeps the start of the conversation for a release that does not know rewinds', async () => {
		const { send, records, swap } = await conversation()
		await send('second, again', back)
		await swap()
		const older = (await records()).filter((record) => record.type !== 'conversation_rewind')
		const [first] = older.flatMap((record) =>
			record.type === 'turn_started' ? [record.turnId] : [],
		)
		expect(turnsReplacedByEdits(older).has(first as TurnId)).toBe(false)
	})

	const copied = () => [
		createUserMessage('first question'),
		createAssistantMessage('answer 1'),
		createUserMessage('second question'),
		createAssistantMessage('answer 2'),
	]

	it('counts what still stands of a copy a rewind goes back into', async () => {
		const { send, records, swap } = await conversation(copied())
		const standing = async () => (await records()).map(followCopiedHistory()).at(-1)
		expect(await standing()).toBe(4)
		await send('second, again', back)
		expect(await standing()).toBe(2)
		// A copied message has no place among the records, so the line is placed by counting.
		expect(readRewindMarks(await records()).at(-1)).not.toHaveProperty('cutSeq')
		await swap()
		expect(await standing()).toBe(4)
		await swap()
		expect(await standing()).toBe(2)
	})

	it('forgets a rewind that a deeper one goes back past, inside a copy too', async () => {
		const { send, records } = await conversation(copied())
		await send('second, again', back)
		await send('first, again', { ordinal: 0, content: 'first question', rewind: true })
		expect(readRewindMarks(await records())).toMatchObject([{ userMessagesBefore: 0 }])
	})

	it('counts the messages before a rewind as the person sees them, context left out', async () => {
		const context: Message = {
			...createUserMessage('the project’s instructions'),
			source: { type: 'runtime-context', kind: 'turn-context' },
		} as Message
		const { send, records } = await conversation([context, ...copied()])
		await send('second, again', { ordinal: 2, content: 'second question', rewind: true })
		expect(readRewindMarks(await records())).toMatchObject([{ userMessagesBefore: 1 }])
	})
})
