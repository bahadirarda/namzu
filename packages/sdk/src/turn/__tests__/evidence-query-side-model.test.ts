import { afterEach, describe, expect, it, vi } from 'vitest'
import { StepStopped } from '../../provider/step-stopped.js'
import { createAssistantMessage, createUserMessage } from '../../types/message/index.js'
import type {
	PreparationTextRequest,
	PrepareStepContext,
} from '../../types/session/prepare-step.js'
import {
	generateProjectId,
	generateSessionId,
	generateTenantId,
	generateTurnId,
} from '../../utils/id.js'
import type { Logger } from '../../utils/logger.js'
import {
	EVIDENCE_PLAN_TIMEOUT_MS,
	EvidencePlanTimeout,
	buildEvidenceQueryInput,
	createEvidenceQueryResolver,
} from '../evidence-query.js'
import { type EvidenceRecallRequest, createEvidenceRecallStep } from '../evidence-recall.js'
import { PreparationContextError } from '../preparation-context-error.js'

// A follow-up that shares no word with the history it points at: the lookup is needed.
const question = 'Az önce baktığın kaydın iki kimliğini aynen yazar mısın?'
const earlier = 'DELTA takip kodu ve hedef depo bilgisini incele.'
const usage = {
	promptTokens: 100,
	completionTokens: 20,
	totalTokens: 120,
	cachedTokens: 0,
	cacheWriteTokens: 0,
}

function planText(): string {
	const history = [{ position: 7, role: 'user', text: earlier, truncated: false }]
	const vocabulary = buildEvidenceQueryInput(question, history)!.tokens
	return JSON.stringify({
		mode: 'contextual',
		time: 'past',
		termIds: ['DELTA', 'takip', 'depo'].map((term) => vocabulary.indexOf(term)),
		basis: [{ message: 0, quote: 'DELTA takip kodu ve hedef depo' }],
	})
}

function context(generateText: PrepareStepContext['generateText']): PrepareStepContext {
	const current = createUserMessage(question)
	return {
		sessionId: generateSessionId(),
		turnId: generateTurnId(),
		stepNumber: 1,
		steps: [],
		prepared: {},
		latestUserMessage: current,
		messages: [createUserMessage(earlier), createAssistantMessage('İnceleme tamamlandı.'), current],
		generateText,
	}
}

const answer = async (_request: PreparationTextRequest) => ({
	text: planText(),
	usage,
	servedBy: { model: 'test', providerId: 'mock', chainIndex: 0 },
})

afterEach(() => {
	vi.useRealTimers()
})

describe('the lookup plan runs on the small model', () => {
	it('asks for the model the host names and passes it on the request', async () => {
		const generateText = vi.fn(answer)
		const model = vi.fn(async () => 'small-fast')
		const plan = await createEvidenceQueryResolver({ model })(context(generateText), question)
		expect(model).toHaveBeenCalledTimes(1)
		expect(generateText).toHaveBeenCalledTimes(1)
		expect(generateText.mock.calls[0]![0]).toMatchObject({ model: 'small-fast', maxTokens: 512 })
		expect(plan).toMatchObject({ terms: ['DELTA', 'takip', 'depo'] })
	})

	it('still gives the Turkish follow-up its lookup, with no word shared with the history', async () => {
		const generateText = vi.fn(answer)
		const plan = await createEvidenceQueryResolver({ model: () => 'small-fast' })(
			context(generateText),
			question,
		)
		expect(generateText).toHaveBeenCalledTimes(1)
		expect(plan).toMatchObject({ time: 'past', terms: ['DELTA', 'takip', 'depo'] })
	})

	it('sends no model when the host has none set aside, so the turn model answers', async () => {
		for (const model of [undefined, () => undefined]) {
			const generateText = vi.fn(answer)
			await createEvidenceQueryResolver(model ? { model } : {})(context(generateText), question)
			expect(generateText.mock.calls[0]![0]).not.toHaveProperty('model')
		}
	})

	it('falls back to the turn model when choosing the small one fails', async () => {
		const generateText = vi.fn(answer)
		await createEvidenceQueryResolver({
			model: async () => {
				throw new Error('listing failed')
			},
		})(context(generateText), question)
		expect(generateText).toHaveBeenCalledTimes(1)
		expect(generateText.mock.calls[0]![0]).not.toHaveProperty('model')
	})
})

describe('the planning request has a time limit', () => {
	it('aborts a slow request, reports it, and lets the turn go on without evidence', async () => {
		vi.useFakeTimers()
		let seen: AbortSignal | undefined
		const generateText = vi.fn(
			(request: Parameters<NonNullable<PrepareStepContext['generateText']>>[0]) =>
				new Promise<never>((_resolve, reject) => {
					seen = request.signal
					request.signal?.addEventListener('abort', () => reject(request.signal?.reason), {
						once: true,
					})
				}),
		)
		const onTimeout = vi.fn()
		const pending = createEvidenceQueryResolver({ model: () => 'small-fast', onTimeout })(
			context(generateText),
			question,
		)
		// A rejection the recall step turns into a search by the question's own words.
		const rejected = expect(pending).rejects.toBeInstanceOf(EvidencePlanTimeout)
		await vi.advanceTimersByTimeAsync(EVIDENCE_PLAN_TIMEOUT_MS - 1)
		expect(seen?.aborted).toBe(false)
		expect(onTimeout).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(1)
		await rejected
		expect(seen?.aborted).toBe(true)
		// The ledger closes an abort like this on an estimate rather than leaving it unresolved.
		expect(seen?.reason).toBeInstanceOf(StepStopped)
		expect(onTimeout).toHaveBeenCalledWith({
			timeoutMs: EVIDENCE_PLAN_TIMEOUT_MS,
			elapsedMs: EVIDENCE_PLAN_TIMEOUT_MS,
			model: 'small-fast',
		})
	})

	it('counts the choosing of the model against the same limit', async () => {
		vi.useFakeTimers()
		const generateText = vi.fn(answer)
		const onTimeout = vi.fn()
		const pending = createEvidenceQueryResolver({
			timeoutMs: 200,
			onTimeout,
			model: (signal) =>
				new Promise<string>((_resolve, reject) =>
					signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
				),
		})(context(generateText), question)
		const rejected = expect(pending).rejects.toBeInstanceOf(EvidencePlanTimeout)
		await vi.advanceTimersByTimeAsync(200)
		await rejected
		expect(generateText).not.toHaveBeenCalled()
		expect(onTimeout).toHaveBeenCalledTimes(1)
	})

	it('keeps the answer of a request that finishes in time and sets no stray timer', async () => {
		vi.useFakeTimers()
		const onTimeout = vi.fn()
		const plan = await createEvidenceQueryResolver({ onTimeout })(context(vi.fn(answer)), question)
		expect(plan).toMatchObject({ terms: ['DELTA', 'takip', 'depo'] })
		expect(vi.getTimerCount()).toBe(0)
		await vi.advanceTimersByTimeAsync(EVIDENCE_PLAN_TIMEOUT_MS * 2)
		expect(onTimeout).not.toHaveBeenCalled()
	})

	it('reuses a timed-out plan for the rest of the turn instead of asking again', async () => {
		vi.useFakeTimers()
		const generateText = vi.fn(
			(request: Parameters<NonNullable<PrepareStepContext['generateText']>>[0]) =>
				new Promise<never>((_resolve, reject) =>
					request.signal?.addEventListener('abort', () => reject(request.signal?.reason), {
						once: true,
					}),
				),
		)
		const resolver = createEvidenceQueryResolver()
		const ctx = context(generateText)
		const first = resolver(ctx, question)
		const rejected = expect(first).rejects.toBeInstanceOf(EvidencePlanTimeout)
		await vi.advanceTimersByTimeAsync(EVIDENCE_PLAN_TIMEOUT_MS)
		await rejected
		await expect(resolver(ctx, question)).rejects.toBeInstanceOf(EvidencePlanTimeout)
		expect(generateText).toHaveBeenCalledTimes(1)
	})

	it('still reports a turn the person cancelled as a cancellation, not as a timeout', async () => {
		vi.useFakeTimers()
		const turn = new AbortController()
		const onTimeout = vi.fn()
		const generateText = vi.fn(
			(request: Parameters<NonNullable<PrepareStepContext['generateText']>>[0]) =>
				new Promise<never>((_resolve, reject) =>
					request.signal?.addEventListener('abort', () => reject(request.signal?.reason), {
						once: true,
					}),
				),
		)
		const pending = createEvidenceQueryResolver({ onTimeout })(
			{ ...context(generateText), signal: turn.signal },
			question,
		)
		const settled = expect(pending).rejects.toThrow('stop')
		turn.abort(new Error('stop'))
		await settled
		expect(onTimeout).not.toHaveBeenCalled()
	})
})

describe('a recall step whose planning request ran out of time', () => {
	it('searches by the words of the question, tells the model, and records one plain event', async () => {
		vi.useFakeTimers()
		const info = vi.fn()
		const log: Logger = { debug: vi.fn(), info, warn: vi.fn(), error: vi.fn(), child: () => log }
		const retrieve = vi.fn(async (_request: EvidenceRecallRequest) => ({
			scannedBytes: 0,
			incomplete: false,
			candidates: [],
		}))
		const generateText = vi.fn(
			(request: PreparationTextRequest) =>
				new Promise<never>((_resolve, reject) =>
					request.signal?.addEventListener('abort', () => reject(request.signal?.reason), {
						once: true,
					}),
				),
		)
		const recall = createEvidenceRecallStep({
			scope: {
				tenantId: generateTenantId(),
				projectId: generateProjectId(),
				sessionId: generateSessionId(),
			},
			retrieve,
			resolveQuery: true,
			resolveQueryModel: () => 'small-fast',
			log,
		})
		const pending = recall(context(generateText))
		const failure = Promise.resolve(pending).then(
			() => undefined,
			(error: unknown) => error,
		)
		await vi.advanceTimersByTimeAsync(EVIDENCE_PLAN_TIMEOUT_MS)
		// The runtime bridge turns this error into the model's note, as for any failed plan.
		const error = await failure
		expect(error).toBeInstanceOf(PreparationContextError)
		expect((error as PreparationContextError).context).toContain('ran out of time')
		expect(retrieve).toHaveBeenCalledTimes(1)
		expect(info).not.toHaveBeenCalledWith('History lookup did not run', expect.anything())
		expect(info).toHaveBeenCalledWith('History lookup planning timed out', {
			'namzu.evidence.stage': 'query_planning',
			'namzu.evidence.reason': 'planning_timeout',
			'namzu.evidence.timeout_ms': EVIDENCE_PLAN_TIMEOUT_MS,
			'namzu.evidence.elapsed_ms': EVIDENCE_PLAN_TIMEOUT_MS,
			'namzu.evidence.model': 'small-fast',
		})
	})
})
