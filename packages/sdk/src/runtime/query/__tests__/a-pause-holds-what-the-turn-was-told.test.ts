import { describe, expect, it } from 'vitest'

import { CompletionInbox } from '../../../scheduler/completion-inbox.js'
import { InMemorySessionCheckpointStore } from '../../../store/checkpoint/index.js'
import type { TaskHandle, TaskScheduler } from '../../../types/agent/scheduler.js'
import type { TaskId } from '../../../types/ids/index.js'
import { type Message, createUserMessage } from '../../../types/message/index.js'
import { checkpointLogView } from '../session-storage.js'
import {
	type Extra,
	type Script,
	type Step,
	call,
	conversation,
	limit,
	said,
	say,
	script,
} from './support/continued.js'

/**
 * Things are added to a turn between its checkpoints: a nudge, a check the host
 * asks for, a finished worker's result, a message from outside. A request that
 * fails right after one pauses the turn, and the resume goes on from a
 * checkpoint, so the pause has to hold what was added.
 */

/** A host that asks for one more thing before the turn ends. */
function checkingOnce(): Extra {
	let asked = false
	return {
		turnConfig: {
			outcome: {
				beforeEnd: () => {
					if (asked) return undefined
					asked = true
					return 'RUN-THE-CHECK'
				},
			},
		},
	}
}

/** A stall watch that speaks up after the first call that changes nothing. */
const watched: Extra = {
	turnConfig: { reasoning: { stall: { nudgeAfterSteps: 1, forceAfterSteps: 50 } } },
}

const nudges = (messages: readonly Message[] | undefined) =>
	(messages ?? []).filter(
		(m) =>
			m.role === 'user' &&
			m.source?.type === 'runtime-context' &&
			m.source.kind === 'progress-nudge',
	)

/** Resumes, and gives back the one request the resumed turn made. */
async function resumedRequest(chat: ReturnType<typeof conversation>, provider: Script) {
	const before = provider.requests.length
	const turn = await chat.resume()
	expect(turn.status).toBe('completed')
	expect(provider.requests).toHaveLength(before + 1)
	return provider.requests[before]
}

describe('a resume after a failed request', () => {
	it('holds the answer and the host’s check before the end', async () => {
		const provider = script([say('FIRST ANSWER'), limit, say('CHECKED')])
		const chat = conversation(provider, checkingOnce())
		await chat.send('go')
		const interrupted = said(provider.requests.at(-1))

		const again = await resumedRequest(chat, provider)

		expect(interrupted).toContain('assistant: FIRST ANSWER')
		expect(interrupted.join('\n')).toContain('RUN-THE-CHECK')
		// The request that failed is the request that is made again.
		expect(said(again)).toEqual(interrupted)
	})

	it('holds a stall nudge when the call before it was off the checkpoint cadence', async () => {
		const provider = script([call, call, limit, say('END')])
		const chat = conversation(provider, {
			turnConfig: {
				checkpointEvery: 10,
				reasoning: { stall: { nudgeAfterSteps: 2, forceAfterSteps: 50 } },
			},
		})
		await chat.send('go')
		const interrupted = nudges(provider.requests.at(-1)).map((m) => m.content)

		const again = await resumedRequest(chat, provider)

		expect(interrupted).toHaveLength(1)
		expect(nudges(again).map((m) => m.content)).toEqual(interrupted)
	})

	it.each([
		['while the calls ran', [call, limit]],
		['while the turn waited to end', [say('I will wait.'), limit]],
	])('still has a worker’s result that arrived %s', async (_name, steps) => {
		let announce!: (handle: TaskHandle) => void
		const inbox = new CompletionInbox()
		inbox.attach({
			onTaskCompleted: (callback: typeof announce) => {
				announce = callback
				return () => {}
			},
			getTask: () => undefined,
		} as unknown as TaskScheduler)
		inbox.expect('worker' as TaskId)
		const [opening, failing] = steps as [Step, Step]
		const provider = script([
			{
				...opening,
				before: () =>
					announce({
						taskId: 'worker' as TaskId,
						agentId: 'worker',
						state: 'completed',
						createdAt: 1,
						completedAt: 2,
						result: { result: 'THE-WORKERS-RESULT' },
					} as unknown as TaskHandle),
			},
			failing,
			say('END'),
		])
		const chat = conversation(provider, { completionInbox: inbox })
		await chat.send('go')

		const again = await resumedRequest(chat, provider)

		expect(said(again).join('\n')).toContain('THE-WORKERS-RESULT')
		inbox.close()
	})

	it('still has a message delivered from outside, which its inbox no longer holds', async () => {
		const waiting = [createUserMessage('FROM OUTSIDE')]
		const provider = script([call, limit, say('END')])
		const chat = conversation(provider, {
			inboundMessages: () => waiting.splice(0, waiting.length),
		})
		await chat.send('go')

		const again = await resumedRequest(chat, provider)

		expect(said(again)).toContain('user: FROM OUTSIDE')
		expect(waiting).toEqual([])
	})

	it('holds a reminder written for the first request, before any checkpoint', async () => {
		let spoken = false
		const provider = script([limit, say('END')])
		const chat = conversation(provider, {
			reminders: () => {
				if (spoken) return undefined
				spoken = true
				return ['REMEMBER-THIS']
			},
		})
		await chat.send('go')
		const interrupted = said(provider.requests.at(-1))

		const again = await resumedRequest(chat, provider)

		expect(interrupted).toContain('user: REMEMBER-THIS')
		expect(said(again)).toEqual(interrupted)
		expect((await chat.records()).map((r) => r.type)).not.toContain('compaction')
	})

	it('holds what a step recorded after its calls, and records no shortening', async () => {
		const provider = script([call, limit, say('END')])
		const chat = conversation(provider, {
			// Said once, on the request that fails, after the calls' checkpoint.
			prepareStep: ({ stepNumber }) =>
				stepNumber === 2 && provider.requests.length === 1
					? { recordedContext: [{ key: 'seen-so-far', text: 'ONE-FILE-SEEN' }] }
					: {},
		})
		await chat.send('go')
		const interrupted = said(provider.requests.at(-1))

		const again = await resumedRequest(chat, provider)

		expect(interrupted.join('\n')).toContain('ONE-FILE-SEEN')
		expect(said(again)).toEqual(interrupted)
		expect((await chat.records()).map((r) => r.type)).not.toContain('compaction')
	})
})

const checkpointsWritten = async (chat: ReturnType<typeof conversation>) =>
	(await chat.records()).filter((r) => r.type === 'checkpoint_written').length

describe('a reply that does not pause', () => {
	it('keeps what was asked of it in memory: no checkpoint beyond the ordinary ones', async () => {
		const answers = [call, say('FIRST ANSWER'), say('CHECKED')]
		// Neither the watch nor the check: what the turn writes of its own accord.
		const plain = conversation(script(answers))
		await plain.send('go')
		const provider = script(answers)
		const checked = conversation(provider, {
			turnConfig: { ...watched.turnConfig, ...checkingOnce().turnConfig },
		})

		await checked.send('go')

		// The nudge and the check were both there.
		expect(nudges(provider.requests.at(-1)).length).toBeGreaterThanOrEqual(2)
		expect(await checkpointsWritten(checked)).toBe(await checkpointsWritten(plain))
	})

	it('is not ended by a checkpoint store that cannot write', async () => {
		const provider = script([say('FIRST ANSWER'), say('CHECKED')])
		const chat = conversation(provider, checkingOnce())
		const store = new InMemorySessionCheckpointStore({ log: checkpointLogView(chat.log) })
		store.write = async () => {
			throw new Error('the checkpoint store is down')
		}

		const turn = await chat.send('go', { checkpointStore: store })

		expect(turn.status).toBe('completed')
		expect(turn.result).toBe('CHECKED')
		expect(provider.requests).toHaveLength(2)
	})
})

describe('a pause on the approval of a call that also earns a nudge', () => {
	it('is the last thing the turn writes about itself, so it can be resumed', async () => {
		let reviews = 0
		const provider = script([call, say('END')])
		const chat = conversation(provider, {
			...watched,
			resumeHandler: async (request) => {
				if (request.type !== 'tool_review') return { action: 'continue' }
				return ++reviews === 1 ? { action: 'pause', reason: 'ask me' } : { action: 'approve_tools' }
			},
		})

		const paused = await chat.send('go')

		expect(paused.stopReason).toBe('paused')
		const types = (await chat.records()).map((r) => r.type)
		expect(types.slice(types.indexOf('turn_paused'))).not.toContain('checkpoint_written')
		const turn = await chat.resume({ pendingDecision: { action: 'approve_tools' } })
		expect(turn.stopReason).toBe('end_turn')
		expect(chat.touched).toHaveLength(1)
	})
})
