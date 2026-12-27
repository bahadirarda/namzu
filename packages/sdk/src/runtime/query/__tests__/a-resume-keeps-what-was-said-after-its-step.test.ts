import { describe, expect, it } from 'vitest'

import type { SessionLease } from '../../../store/session-log/index.js'
import { createUserMessage } from '../../../types/message/index.js'
import { generateMessageId } from '../../../utils/id.js'
import { type Script, call, conversation, limit, said, say, script } from './support/continued.js'

/**
 * A process can record what somebody said to a reply and die before it saves
 * another step. The step a resume goes on from does not hold the message, and
 * it must still reach the model.
 */

/** A paused turn whose log holds a message recorded after its latest saved step. */
async function saidAfterTheStep(provider: Script) {
	const chat = conversation(provider)
	await chat.send('go')
	const steps = (await chat.records()).flatMap((record) =>
		record.type === 'checkpoint_written' ? [record.checkpointId] : [],
	)
	const latest = steps.at(-1)
	if (!latest) throw new Error('the paused turn saved no step')
	const lease = (await chat.log.claim({
		holder: 'the lost process',
		ttlMs: 60_000,
	})) as SessionLease
	await chat.log.append(lease, {
		type: 'turn_resuming',
		turnId: chat.turnId,
		fromCheckpointId: latest,
	})
	await chat.log.append(lease, {
		type: 'message',
		turnId: chat.turnId,
		messageId: generateMessageId(),
		role: 'user',
		content: createUserMessage('and one more thing'),
	})
	await chat.log.release(lease)
	return { chat, steps }
}

const times = (lines: readonly string[]) =>
	lines.filter((line) => line === 'user: and one more thing').length

describe('a resume after a message was recorded past the saved step', () => {
	it('sends the message, once, however often the reply is taken up again', async () => {
		const provider = script([limit, limit, limit, say('END')])
		const { chat } = await saidAfterTheStep(provider)

		await chat.resume()
		expect(times(said(provider.requests.at(-1)))).toBe(1)
		await chat.resume()
		expect(times(said(provider.requests.at(-1)))).toBe(1)
		const done = await chat.resume()

		expect(done.stopReason).toBe('end_turn')
		expect(times(said(provider.requests.at(-1)))).toBe(1)
	})

	it('leaves it behind when the person goes back to an earlier step', async () => {
		const provider = script([call, limit, say('END')])
		const { chat, steps } = await saidAfterTheStep(provider)
		expect(steps.length).toBeGreaterThan(1)

		await chat.resume({ checkpointId: steps[0] } as never)

		expect(times(said(provider.requests.at(-1)))).toBe(0)
	})
})
