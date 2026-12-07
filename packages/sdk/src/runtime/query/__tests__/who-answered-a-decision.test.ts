import { describe, expect, it } from 'vitest'
import type { CheckpointId, HITLDecisionRequest } from '../../../types/hitl/index.js'
import type { TurnId } from '../../../types/ids/index.js'
import type { ActorRef } from '../../../types/session/actor.js'
import type { SessionRecord } from '../../../types/session/records.js'
import { generateUserId } from '../../../utils/id.js'
import { CheckpointManager } from '../checkpoint.js'
import { createReviewHandler } from '../review-policy.js'
import {
	type CheckpointedSession,
	TEST_SCOPE,
	checkpointRecords,
	sessionWithCheckpoint,
} from './support/session.js'

/**
 * The journal is the record of who allowed a command. A decision taken from an
 * approval card was written as the approval policy's; a person's answer is now
 * written as theirs, and a decision no person took stays the system's.
 */

const TURN_ID = '54bf5651-0b7b-443e-a3c6-05170fe66108' as TurnId
const person: ActorRef = {
	kind: 'user',
	userId: generateUserId(),
	tenantId: TEST_SCOPE.tenantId,
	displayName: 'Ada',
}

function session(): Promise<CheckpointedSession> {
	return sessionWithCheckpoint({
		turnId: TURN_ID,
		document: {
			iteration: 1,
			tokenUsage: {
				promptTokens: 1,
				completionTokens: 1,
				totalTokens: 2,
				cachedTokens: 0,
				cacheWriteTokens: 0,
			},
			guards: { iteration: 1, elapsedMs: 1 },
		},
	})
}

const request = (s: CheckpointedSession, checkpointId: CheckpointId): HITLDecisionRequest =>
	({
		type: 'tool_review',
		sessionId: s.sessionId,
		turnId: s.turnId,
		checkpointId,
		toolCalls: [{ id: 'call_1', name: 'bash', input: { command: 'ls' }, isDestructive: false }],
	}) as HITLDecisionRequest

async function resolutions(s: CheckpointedSession) {
	const found: Extract<SessionRecord, { type: 'decision_resolved' }>[] = []
	for await (const { record } of s.log.read({ mode: 'tolerant' })) {
		if ((record as SessionRecord).type === 'decision_resolved')
			found.push(record as Extract<SessionRecord, { type: 'decision_resolved' }>)
	}
	return found
}

describe('who a journaled decision belongs to', () => {
	it('records a person who answered as a user, and keeps the field out of the decision', async () => {
		const s = await session()
		const manager = new CheckpointManager(checkpointRecords(s), s.store, s.scope)
		await manager.park({ id: s.checkpointId }, request(s, s.checkpointId))
		await manager.unpark(s.checkpointId, { action: 'approve_tools', answeredBy: person })
		const [resolved] = await resolutions(s)
		expect(resolved?.resolvedBy).toEqual(person)
		expect(resolved?.decision).toEqual({ action: 'approve_tools' })
	})

	it('records a person who refused as a user too', async () => {
		const s = await session()
		const manager = new CheckpointManager(checkpointRecords(s), s.store, s.scope)
		await manager.park({ id: s.checkpointId }, request(s, s.checkpointId))
		await manager.unpark(s.checkpointId, {
			action: 'reject_tools',
			feedback: 'no',
			declined: {},
			answeredBy: person,
		})
		const [resolved] = await resolutions(s)
		expect(resolved?.resolvedBy.kind).toBe('user')
	})

	it('keeps a decision nobody took as the approval policy, whatever a handler puts in the field', async () => {
		const s = await session()
		const manager = new CheckpointManager(checkpointRecords(s), s.store, s.scope)
		await manager.park({ id: s.checkpointId }, request(s, s.checkpointId))
		await manager.unpark(s.checkpointId, {
			action: 'approve_tools',
			answeredBy: { kind: 'agent', agentId: 'worker', tenantId: TEST_SCOPE.tenantId },
		})
		const [resolved] = await resolutions(s)
		expect(resolved?.resolvedBy).toMatchObject({ kind: 'system', role: 'sys_approval_policy' })
		expect(resolved?.decision).toEqual({ action: 'approve_tools' })
	})

	it('keeps a plain decision as the approval policy, as a journal written before this reads', async () => {
		const s = await session()
		const manager = new CheckpointManager(checkpointRecords(s), s.store, s.scope)
		await manager.park({ id: s.checkpointId }, request(s, s.checkpointId))
		await manager.unpark(s.checkpointId, { action: 'approve_tools' })
		const [resolved] = await resolutions(s)
		expect(resolved?.resolvedBy).toMatchObject({ kind: 'system', role: 'sys_approval_policy' })
	})
})

describe('the review handler carries the person a host names', () => {
	const review = (): HITLDecisionRequest =>
		({
			type: 'tool_review',
			toolCalls: [{ id: 'c1', name: 'bash', input: { command: 'ls' }, isDestructive: false }],
		}) as HITLDecisionRequest

	it('names the person on an approval and on a refusal', async () => {
		const approve = createReviewHandler({
			mode: 'prompt',
			prompt: async () => ({ kind: 'approve', answeredBy: person }),
		})
		expect(await approve(review())).toMatchObject({ action: 'approve_tools', answeredBy: person })
		const reject = createReviewHandler({
			mode: 'prompt',
			prompt: async () => ({ kind: 'reject', feedback: 'no', answeredBy: person }),
		})
		expect(await reject(review())).toMatchObject({ action: 'reject_tools', answeredBy: person })
	})

	it('names nobody when the host does not, or when no question was asked', async () => {
		const unnamed = createReviewHandler({
			mode: 'prompt',
			prompt: async () => ({ kind: 'approve' }),
		})
		expect(await unnamed(review())).not.toHaveProperty('answeredBy')
		const nobodyAsked = createReviewHandler({
			mode: 'bypass',
			prompt: async () => ({ kind: 'approve', answeredBy: person }),
		})
		expect(await nobodyAsked(review())).not.toHaveProperty('answeredBy')
	})
})
