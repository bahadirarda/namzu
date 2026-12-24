import { afterEach, describe, expect, it, vi } from 'vitest'

import { openSessionTokenBudget } from '../../../store/budget/disk.js'
import type { SessionLog } from '../../../store/session-log/index.js'
import { InMemoryTopicStateStore } from '../../../store/topic/state.js'
import { type Message, createUserMessage } from '../../../types/message/index.js'
import type { PluginHookEvent, PluginHookResult } from '../../../types/plugin/index.js'
import { generateTurnId } from '../../../utils/id.js'
import { readRunTime } from '../run-time.js'
import { resolveSessionStorage } from '../session-storage.js'
import { type Step, call, conversation, hooks, limit, say, script } from './support/continued.js'
import { turnCheckpoints } from './support/session.js'

/**
 * A reply that goes on is the same reply: it has already run for a while, spent
 * something and been kept going some number of times. None of that starts over.
 */

afterEach(() => {
	vi.useRealTimers()
})

const DAY = 86_400_000

/** A clock the script moves: only `Date` is faked, so nothing waits on it. */
function clock() {
	let now = Date.parse('2026-01-01T00:00:00Z')
	vi.useFakeTimers({ toFake: ['Date'] })
	vi.setSystemTime(now)
	const pass = (ms: number) => {
		now += ms
		vi.setSystemTime(now)
	}
	return { pass, takes: (ms: number, step: Step): Step => ({ ...step, before: () => pass(ms) }) }
}

describe('time', () => {
	/** 4 s and 2 s, a day paused, 3 s, a day paused. */
	async function pausedTwice() {
		const time = clock()
		const provider = script([
			time.takes(4_000, call),
			time.takes(2_000, limit),
			time.takes(3_000, call),
			limit,
			say('END'),
		])
		const chat = conversation(provider, { turnConfig: { timeoutMs: 20_000 } })
		await chat.send('go')
		time.pass(DAY)
		await chat.resume()
		time.pass(DAY)
		return { chat, provider }
	}

	it('counts what every process ran, failed requests included, and no time spent paused', async () => {
		const { chat } = await pausedTwice()

		expect(await readRunTime(chat.log, chat.turnId)).toBe(9_000)
		const checkpoints = await turnCheckpoints({ ...chat.session, turnId: chat.turnId })
		// Written after the second tool call, before the second pause.
		expect(checkpoints.at(-1)?.guards.elapsedMs).toBe(9_000)
		const turn = await chat.resume()
		expect(turn.stopReason).toBe('end_turn')
	})

	it('holds the resumed reply to what is left of its limit', async () => {
		const { chat, provider } = await pausedTwice()
		const asked = provider.requests.length

		const turn = await chat.resume({ turnConfig: { timeoutMs: 8_000 } })

		expect(turn.stopReason).toBe('timeout')
		expect(provider.requests.length).toBe(asked)
	})

	it('counts a process that went away up to its last record', async () => {
		const at = (seconds: number, type: string) => ({
			record: { type, turnId: 'turn', ts: new Date(seconds * 1_000).toISOString() },
		})
		const log = {
			read: async function* () {
				yield at(0, 'turn_started')
				yield at(5, 'message')
				// No pause: the process was killed. An hour later another one goes on.
				yield at(3_600, 'turn_resuming')
				yield at(3_603, 'turn_paused')
				// An answer given while nobody ran it.
				yield at(7_200, 'decision_resolved')
			},
		} as unknown as SessionLog

		expect(await readRunTime(log, 'turn' as ReturnType<typeof generateTurnId>)).toBe(8_000)
	})
})

describe('money', () => {
	/**
	 * A reply under a cost limit pauses, then a request made beside it (a title,
	 * a summary) is counted on its ledger for a model without a price.
	 */
	async function pausedWithUnpricedSpendBeside(recordsCost: boolean) {
		const provider = script([limit, say('END')])
		const chat = conversation(provider, {
			pricing: { inputCostPer1M: 1, outputCostPer1M: 1 },
			turnConfig: { costLimitUsd: 1 },
		})
		await chat.send('go')

		const storage = await resolveSessionStorage({
			sessionId: chat.session.sessionId,
			sessionLog: chat.log,
		})
		const budget = await openSessionTokenBudget({
			store: storage.tokenBudget,
			scope: { rootSessionId: chat.session.sessionId, rootTurnId: chat.turnId },
		})
		const beside = budget.reserve(5_000)
		beside.bindTurn(chat.session.sessionId, generateTurnId())
		const request = await beside.beginRequest()
		await beside.finishRequest(request, {
			promptTokens: 200,
			completionTokens: 100,
			totalTokens: 300,
			cachedTokens: 0,
			cacheWriteTokens: 0,
		})
		// A delegated agent records what it cost with each answer, priced or not.
		if (recordsCost) beside.recordCost({ totalCost: 0, cacheDiscount: 0, unpricedTokens: 300 }, 300)
		beside.settle()
		await budget.flush()
		return { chat, provider }
	}

	it('a title or summary without a price does not stop the resumed reply', async () => {
		const { chat } = await pausedWithUnpricedSpendBeside(false)

		const turn = await chat.resume()

		expect(turn.stopReason).toBe('end_turn')
	})

	it('a delegated agent’s unpriced spend still does', async () => {
		const { chat } = await pausedWithUnpricedSpendBeside(true)

		const turn = await chat.resume()

		expect(turn.stopReason).toBe('cost_unmeasurable')
	})
})

/** A plugin whose turn-end hook always asks for more. */
const refusing = () =>
	hooks((event: PluginHookEvent): PluginHookResult[] =>
		event === 'turn_end' ? [{ action: 'skip', reason: 'not yet' }] : [],
	)

const cutOff: Step = { text: 'half of it', cut: true }

describe('what kept a reply going', () => {
	it('a hook’s refusals are still counted when it is resumed twice', async () => {
		// Two refusals are allowed, and each pause comes after one more of them.
		const provider = script([say('a'), limit, say('b'), limit, say('c'), say('not asked for')])
		const chat = conversation(provider, {
			pluginManager: refusing().manager,
			turnConfig: { maxHookRefusals: 2 },
		})
		await chat.send('go')

		await chat.resume()
		const turn = await chat.resume()

		expect(turn.stopReason).toBe('end_turn')
		// Three answers and two limited requests: no third continuation.
		expect(provider.requests).toHaveLength(5)
	})

	it('a cut reply keeps the count, whatever was queued when it goes on', async () => {
		const queue = new InMemoryTopicStateStore()
		const provider = script([say('a'), limit, say('b'), say('not asked for')])
		const chat = conversation(provider, {
			pluginManager: refusing().manager,
			topicStateStore: queue,
			turnConfig: { maxHookRefusals: 1 },
		})
		await chat.send('go')
		await queue.setQueuedMessages(
			chat.session.topicId,
			chat.session.tenantId,
			[createUserMessage('and this')],
			{ revision: 0 },
		)

		await chat.goOn()

		expect(provider.requests).toHaveLength(3)
	})

	it('a tool call ends the run, so a resume after one has the whole allowance', async () => {
		const provider = script([say('a'), call, limit, say('b'), say('c'), say('not asked for')])
		const chat = conversation(provider, {
			pluginManager: refusing().manager,
			turnConfig: { maxHookRefusals: 1 },
		})
		await chat.send('go')

		await chat.resume()

		// After the call: one answer refused once more, then the end.
		expect(provider.requests).toHaveLength(5)
	})

	it('a reply cut at the output limit is continued no more often for being paused', async () => {
		const provider = script([cutOff, limit, cutOff, say('not asked for')])
		const chat = conversation(provider, { maxOutputContinuations: 1 })
		await chat.send('go')

		const turn = await chat.resume()

		expect(turn.stopReason).toBe('output_limit')
		expect(provider.requests).toHaveLength(3)
		const asked = (provider.requests.at(-1) ?? []).filter(
			(m: Message) => m.role === 'user' && m.source?.type === 'runtime-context',
		)
		expect(asked).toHaveLength(1)
	})
})
