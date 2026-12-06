import { afterEach, describe, expect, it, vi } from 'vitest'

import { EventTranslator } from '../../../runtime/query/events.js'
import { InMemorySessionLog } from '../../../store/session-log/index.js'
import type { SessionId } from '../../../types/ids/index.js'
import { generateTurnId } from '../../../utils/id.js'
import { TurnRecorder } from '../turn-recorder.js'

/**
 * On Windows a lease file another program holds open makes the renewal's
 * rename fail with EPERM. That says nothing about who owns the session, so it
 * must not end the turn: the recorder keeps the lease it holds, warns, and asks
 * again. Only a taker that really holds the session may stop the turn.
 */

const WARN = vi.fn()
const LOG = {
	info: vi.fn(),
	warn: WARN,
	error: vi.fn(),
	debug: vi.fn(),
	child: vi.fn(() => LOG),
}
const SESSION = '1b9fa4ed-2300-43ac-9ee1-c641c9ae66d1' as SessionId
const SCOPE = {
	sessionId: SESSION,
	topicId: '07c17470-7e89-4c5e-9680-2d10d92ac22a',
	projectId: '4dfa889d-312b-4570-a8e3-e1ccd3f2274b',
	tenantId: '2c8e25c0-8fc7-4427-8e9e-f338d6e51c02',
}
const HEARTBEAT_MS = 150_001

type Renewal = 'works' | 'eperm' | 'taken'

class FlakyRenewalLog extends InMemorySessionLog {
	renewal: Renewal = 'works'
	#claims = 0
	override async claim(
		...args: Parameters<InMemorySessionLog['claim']>
	): ReturnType<InMemorySessionLog['claim']> {
		this.#claims++
		// The first claim opens the turn; later ones are renewals.
		if (this.#claims > 1) {
			if (this.renewal === 'eperm') {
				throw Object.assign(new Error("EPERM: operation not permitted, rename 'x' -> 'y'"), {
					code: 'EPERM',
				})
			}
			if (this.renewal === 'taken') return null
		}
		return super.claim(...args)
	}
}

async function openTurn(log: FlakyRenewalLog) {
	const recorder = new TurnRecorder({
		turnId: generateTurnId(),
		agentId: 'a',
		agentName: 'A',
		turnConfig: { model: 'mock', tokenBudget: 0, timeoutMs: 0 },
		providerId: 'mock',
		log: LOG,
		...SCOPE,
		sessionLog: log,
	} as never)
	await recorder.open({ session: { cwd: '/tmp' } })
	await new EventTranslator(recorder).beginTurn({})
	recorder.markRunning()
	return recorder
}

function envelope(recorder: TurnRecorder, iteration: number) {
	return recorder.appendEvent({
		type: 'request_envelope',
		sessionId: SESSION,
		turnId: recorder.turnId,
		iteration,
		model: 'mock',
		systemPrompt: 'p',
		toolNames: [],
		toolSchemaDigest: 'd',
	} as never)
}

describe('a lease renewal that fails does not end the turn', () => {
	afterEach(() => {
		vi.useRealTimers()
		WARN.mockClear()
	})

	it('keeps writing after a renewal the machine refused, and renews again once it works', async () => {
		vi.useFakeTimers()
		const log = new FlakyRenewalLog({ sessionId: SESSION })
		const recorder = await openTurn(log)

		log.renewal = 'eperm'
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS)
		expect(WARN).toHaveBeenCalledWith(
			expect.stringContaining('Session lease renewal failed'),
			expect.objectContaining({ 'namzu.session.id': SESSION }),
		)

		await expect(envelope(recorder, 1)).resolves.toBeDefined()
		await expect(envelope(recorder, 2)).resolves.toBeDefined()

		log.renewal = 'works'
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS)
		await expect(envelope(recorder, 3)).resolves.toBeDefined()
		await recorder.release()
	})

	it('stops the turn, in plain words, when another process really took the session', async () => {
		vi.useFakeTimers()
		const log = new FlakyRenewalLog({ sessionId: SESSION })
		const recorder = await openTurn(log)

		log.renewal = 'taken'
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS)

		await expect(envelope(recorder, 1)).rejects.toThrow(/Another process took over session/)
		await recorder.release()
	})
})
