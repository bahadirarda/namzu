import {
	type LLMProvider,
	type Logger,
	MockLLMProvider,
	type SessionId,
	type TurnId,
	createReviewHandler,
	createUserMessage,
} from '@namzu/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
	type ClassifierTarget,
	SMALL_MODEL_KEYWORD,
	classifierUnavailableReason,
	createSessionClassifier,
	withClassifierScope,
} from '../auto-classifier.js'

const SESSION = '052b7785-2bcc-458a-8184-76dfbdbfdf58' as SessionId
const TURN = '64e436d8-4c5f-46f7-b3fb-35ca1a31a891' as TurnId
const MAIN: ClassifierTarget = { providerId: 'anthropic', model: 'main-model' }
const KNOWN = new Set(['anthropic', 'openai'])

const ALLOW = {
	text: '<verdict>allow</verdict>',
	usage: { promptTokens: 40, completionTokens: 2, totalTokens: 42 },
}

const request = {
	call: { id: 'call_1', name: 'bash', input: { command: 'npm test' } },
	transcript: [createUserMessage('run the tests')],
}

/** Runs `review` inside the scope a real turn's handler would give it. */
function inTurn<T>(run: () => Promise<T>): Promise<T> {
	let result: Promise<T> | undefined
	const handler = withClassifierScope(async () => {
		result = run()
		await result
		return { action: 'approve_tools' }
	})
	return handler({ type: 'tool_review', sessionId: SESSION, turnId: TURN } as never).then(
		() => result as Promise<T>,
	)
}

function build(overrides: Partial<Parameters<typeof createSessionClassifier>[0]> = {}) {
	const provider = new MockLLMProvider({ turns: [ALLOW] })
	const providerFor = vi.fn(async (_session: SessionId, _target: ClassifierTarget) => provider)
	const charge = vi.fn()
	const classifier = createSessionClassifier({
		active: () => MAIN,
		isKnownProvider: (id) => KNOWN.has(id),
		providerFor: providerFor as unknown as (
			sessionId: SessionId,
			target: ClassifierTarget,
		) => Promise<LLMProvider>,
		charge,
		...overrides,
	})
	return { classifier, provider, providerFor, charge }
}

describe('which model the classifier asks', () => {
	it('is the session’s own model unless another is named', async () => {
		const { classifier, providerFor, provider } = build()

		const decision = await inTurn(() => classifier.review(request))

		expect(decision).toMatchObject({ verdict: 'allow', stage: 1 })
		expect(providerFor).toHaveBeenCalledWith(SESSION, MAIN)
		expect(provider.requests[0]?.model).toBe('main-model')
	})

	it('follows a model switch in the middle of the session', async () => {
		let active = MAIN
		const { classifier, providerFor } = build({ active: () => active })

		await inTurn(() => classifier.review(request))
		active = { providerId: 'openai', model: 'other-model' }
		await inTurn(() => classifier.review(request))

		expect(providerFor.mock.calls.map(([, target]) => target)).toEqual([MAIN, active])
	})

	it('reads a named model like smallModel: provider/model, or a bare model of the same provider', async () => {
		const bare = build({ settings: { model: 'cheap-model' } })
		await inTurn(() => bare.classifier.review(request))
		expect(bare.providerFor).toHaveBeenCalledWith(SESSION, {
			providerId: 'anthropic',
			model: 'cheap-model',
		})

		const qualified = build({ settings: { model: 'openai/gpt-small' } })
		await inTurn(() => qualified.classifier.review(request))
		expect(qualified.providerFor).toHaveBeenCalledWith(SESSION, {
			providerId: 'openai',
			model: 'gpt-small',
		})
	})

	it('uses the side model when the setting says smallModel', async () => {
		const smallRoute = vi.fn(async () => ({ providerId: 'openai', model: 'tiny' }))
		const { classifier, providerFor } = build({
			settings: { model: SMALL_MODEL_KEYWORD },
			smallRoute,
		})

		await inTurn(() => classifier.review(request))

		expect(smallRoute).toHaveBeenCalledOnce()
		expect(providerFor).toHaveBeenCalledWith(SESSION, { providerId: 'openai', model: 'tiny' })
	})
})

describe('failing closed', () => {
	it('gives up on a check that stops answering after 90 s in all', async () => {
		vi.useFakeTimers()
		try {
			const silent = {
				id: 'silent',
				name: 'Silent',
				chatStream: () => ({
					[Symbol.asyncIterator]: () => ({ next: () => new Promise<never>(() => {}) }),
				}),
			} as unknown as LLMProvider
			const { classifier } = build({ providerFor: async () => silent })
			let decision: unknown
			const pending = inTurn(() => classifier.review(request)).then((made) => {
				decision = made
			})

			await vi.advanceTimersByTimeAsync(89_999)
			expect(decision).toBeUndefined()
			await vi.advanceTimersByTimeAsync(1)
			await pending

			expect(decision).toMatchObject({ verdict: 'block', cause: 'unavailable' })
			expect((decision as { reason: string }).reason).toContain('timed out after 90 s')
		} finally {
			vi.useRealTimers()
		}
	})

	const silentModel = {
		id: 'silent',
		name: 'Silent',
		chatStream: () => ({
			[Symbol.asyncIterator]: () => ({ next: () => new Promise<never>(() => {}) }),
		}),
	} as unknown as LLMProvider

	/** The decision made after exactly `ms` of fake time, and not one millisecond sooner. */
	async function decidedAt(ms: number, review: () => Promise<unknown>): Promise<unknown> {
		let decision: unknown
		const pending = review().then((made) => {
			decision = made
		})
		await vi.advanceTimersByTimeAsync(ms - 1)
		expect(decision).toBeUndefined()
		await vi.advanceTimersByTimeAsync(1)
		await pending
		return decision
	}

	it.each([
		['its model', {}],
		['the side model’s route', { settings: { model: SMALL_MODEL_KEYWORD } }],
	])(
		'counts getting hold of %s in the same 90 s, and ends with the same decision',
		async (what, overrides) => {
			vi.useFakeTimers()
			try {
				const never = () => new Promise<never>(() => {})
				const { classifier } = build({
					...overrides,
					...(what === 'its model' ? { providerFor: never } : { smallRoute: never }),
				})

				const decision = await decidedAt(90_000, () => inTurn(() => classifier.review(request)))

				expect(decision).toMatchObject({
					verdict: 'block',
					cause: 'unavailable',
					reason:
						'the safety check could not be completed (timed out after 90 s), so the action was not run',
				})
			} finally {
				vi.useRealTimers()
			}
		},
	)

	it('gives a model that took long to reach only what is left of the 90 s', async () => {
		vi.useFakeTimers()
		try {
			const { classifier } = build({
				providerFor: () => new Promise((resolve) => setTimeout(() => resolve(silentModel), 50_000)),
			})

			const decision = await decidedAt(90_000, () => inTurn(() => classifier.review(request)))

			expect(decision).toMatchObject({ verdict: 'block', cause: 'unavailable' })
			expect((decision as { reason: string }).reason).toContain('timed out after 90 s')
		} finally {
			vi.useRealTimers()
		}
	})

	it('drops a model that arrives after its check ran out', async () => {
		vi.useFakeTimers()
		try {
			const held: ((provider: LLMProvider) => void)[] = []
			const late = new MockLLMProvider({ turns: [ALLOW] })
			const ready = new MockLLMProvider({ turns: [ALLOW, ALLOW] })
			const providerFor = vi
				.fn<() => Promise<LLMProvider>>()
				.mockImplementationOnce(() => new Promise((resolve) => held.push(resolve)))
				.mockImplementation(async () => ready)
			const { classifier } = build({ providerFor })

			await decidedAt(90_000, () => inTurn(() => classifier.review(request)))
			const later = await inTurn(() => classifier.review(request))
			for (const answer of held) answer(late)
			await vi.advanceTimersByTimeAsync(0)
			await inTurn(() => classifier.review(request))

			expect(later).toMatchObject({ verdict: 'allow' })
			expect(ready.requests).toHaveLength(2)
			expect(late.requests).toHaveLength(0)
		} finally {
			vi.useRealTimers()
		}
	})

	it('blocks, without throwing, when the model cannot be reached', async () => {
		const { classifier } = build({
			providerFor: async () => {
				throw new Error('no credential for this provider')
			},
		})

		const decision = await inTurn(() => classifier.review(request))

		expect(decision).toMatchObject({ verdict: 'block', cause: 'unavailable' })
	})

	it('blocks when smallModel is named and there is no side model', async () => {
		const { classifier } = build({ settings: { model: SMALL_MODEL_KEYWORD } })

		expect(await inTurn(() => classifier.review(request))).toMatchObject({
			verdict: 'block',
			cause: 'unavailable',
		})
	})

	it('blocks a review that was not made inside a turn, which has no session to ask for', async () => {
		const { classifier, providerFor } = build()

		expect(await classifier.review(request)).toMatchObject({ verdict: 'block' })
		expect(providerFor).not.toHaveBeenCalled()
	})

	it('shows nothing of the failure in the reason it gives the model', async () => {
		const { classifier } = build({
			providerFor: async () => {
				throw new Error('sk-secret-token rejected')
			},
		})

		const decision = await inTurn(() => classifier.review(request))

		expect(JSON.stringify(decision)).not.toContain('sk-secret')
	})
})

describe('what a pass costs', () => {
	it('is charged to the turn that asked, with the stage that spent it', async () => {
		const { classifier, charge } = build()

		await inTurn(() => classifier.review(request))

		expect(charge).toHaveBeenCalledWith(
			expect.objectContaining({
				sessionId: SESSION,
				turnId: TURN,
				stage: 1,
				usage: expect.objectContaining({ promptTokens: 40 }),
			}),
		)
	})
})

describe('the operator’s rules', () => {
	it('reach the classifier’s instructions, with $defaults keeping the built-ins', async () => {
		const { classifier, provider } = build({
			settings: {
				allow: ['$defaults', 'Running our staging deploy script.'],
				environment: ['Our organisation is Acme.'],
			},
		})

		await inTurn(() => classifier.review(request))

		const system = JSON.stringify(provider.requests[0]?.messages)
		expect(system).toContain('Running our staging deploy script.')
		expect(system).toContain('Our organisation is Acme.')
		expect(system).toContain('Local build, test, lint')
	})
})

describe('whether the auto mode can be entered', () => {
	const base = {
		active: MAIN,
		isKnownProvider: (id: string) => KNOWN.has(id),
		hasCredential: (id: string) => id === 'anthropic',
		hasSmallModel: true,
	}

	it('can, with the session’s own model', () => {
		expect(classifierUnavailableReason(base)).toBeUndefined()
	})

	it('cannot when the settings switched it off', () => {
		expect(classifierUnavailableReason({ ...base, disabled: true })).toContain(
			'permissions.disableAutoMode',
		)
	})

	it('cannot when the model it is told to ask has no credential on this machine', () => {
		expect(
			classifierUnavailableReason({ ...base, settings: { model: 'openai/gpt-small' } }),
		).toContain('openai/gpt-small')
		expect(
			classifierUnavailableReason({ ...base, settings: { model: 'anthropic/small' } }),
		).toBeUndefined()
	})

	it('cannot with smallModel and no side model', () => {
		expect(
			classifierUnavailableReason({
				...base,
				hasSmallModel: false,
				settings: { model: SMALL_MODEL_KEYWORD },
			}),
		).toContain('small model')
	})
})

describe('the calls it refused', () => {
	const usage = { promptTokens: 40, completionTokens: 2, totalTokens: 42 }

	it('are kept, newest first, with the call and the reason', async () => {
		const provider = new MockLLMProvider({
			turns: [
				{ text: '<verdict>block', usage },
				{
					text: '<verdict>block</verdict><rule>Data sent out</rule><reason>It uploads the file.</reason>',
					usage,
				},
				{ text: '<verdict>allow</verdict>', usage },
			],
		})
		const { classifier } = build({ providerFor: async () => provider })

		await inTurn(() => classifier.review(request))
		await inTurn(() => classifier.review(request))

		expect(classifier.recentBlocks()).toEqual([
			{
				tool: 'bash',
				summary: 'npm test',
				reason: 'It uploads the file.',
				// The whole call, for the list that shows one in full.
				detail: '{"command":"npm test"}',
			},
		])
	})

	it('leave out a check that could not be completed', async () => {
		const { classifier } = build({
			providerFor: async () => {
				throw new Error('no credential')
			},
		})

		await inTurn(() => classifier.review(request))

		expect(classifier.recentBlocks()).toEqual([])
	})
})

describe('a run of answers with no verdict', () => {
	const usage = { promptTokens: 40, completionTokens: 2, totalTokens: 42 }

	it('marks the third in a row when no model can be reached, and starts over', async () => {
		const { classifier } = build({
			providerFor: async () => {
				throw new Error('no credential')
			},
		})
		const marks: boolean[] = []
		for (let i = 0; i < 4; i += 1) {
			const decision = await inTurn(() => classifier.review(request))
			marks.push(decision.verdict === 'block' && decision.noVerdictLimitReached === true)
		}
		expect(marks).toEqual([false, false, true, false])
	})

	it('counts a model that answered nothing readable the same way', async () => {
		// Two passes a review, three reviews: each pass answers without a verdict.
		const provider = new MockLLMProvider({
			turns: Array.from({ length: 6 }, () => ({ text: 'I am not sure.', usage })),
		})
		const { classifier } = build({ providerFor: async () => provider })
		await inTurn(() => classifier.review(request))
		await inTurn(() => classifier.review(request))
		expect(await inTurn(() => classifier.review(request))).toMatchObject({
			verdict: 'block',
			cause: 'unreadable',
			noVerdictLimitReached: true,
		})
	})

	it('does not count three actions too long to read, which never reach a model', async () => {
		const provider = new MockLLMProvider({ turns: [ALLOW] })
		const providerFor = vi.fn(async () => provider)
		const { classifier } = build({ providerFor })
		const long = {
			...request,
			call: { ...request.call, input: { command: `${'#'.repeat(9_000)}; make` } },
		}
		for (let i = 0; i < 3; i += 1) {
			const decision = await inTurn(() => classifier.review(long))
			expect(decision).toMatchObject({ verdict: 'block', cause: 'oversized' })
			expect(decision).not.toHaveProperty('noVerdictLimitReached')
		}
		expect(classifier.recentBlocks()).toEqual([])
	})

	it('starts over on a real verdict and on a reset', async () => {
		let reachable = false
		const { classifier } = build({
			providerFor: async () => {
				if (!reachable) throw new Error('no credential')
				return new MockLLMProvider({ turns: [ALLOW] })
			},
		})
		await inTurn(() => classifier.review(request))
		await inTurn(() => classifier.review(request))
		reachable = true
		expect(await inTurn(() => classifier.review(request))).toMatchObject({ verdict: 'allow' })
		reachable = false
		await inTurn(() => classifier.review(request))
		classifier.reset()
		await inTurn(() => classifier.review(request))
		expect(await inTurn(() => classifier.review(request))).not.toHaveProperty(
			'noVerdictLimitReached',
		)
	})
})

describe('saying why the check could not be completed', () => {
	const warned: { message: string; data?: Record<string, unknown> }[] = []
	const log: Logger = {
		debug: () => {},
		info: () => {},
		warn: (message, data) => warned.push({ message, data }),
		error: () => {},
		child: () => log,
	}

	it.each([
		[
			'a missing credential',
			new Error('No API key for provider codex'),
			'no credential for the check model',
		],
		[
			'a provider that answered 400',
			Object.assign(new Error('bad request body'), { status: 400 }),
			'provider returned 400',
		],
		[
			'a failure with no status',
			new Error('CodexProvider: the driver refused the request'),
			'provider error (',
		],
	])('names the class for %s and keeps the cause in the log', async (_what, error, why) => {
		warned.length = 0
		const { classifier } = build({
			log,
			providerFor: async () => {
				throw error
			},
		})

		const decision = await inTurn(() => classifier.review(request))

		expect(decision).toMatchObject({ verdict: 'block', cause: 'unavailable' })
		expect((decision as { reason: string }).reason).toContain(why)
		expect(JSON.stringify(warned)).toContain(String(error.message))
	})

	/** A scripted session: a classifier that throws, a bash call to review, a person or nobody. */
	const bash = {
		id: 'call_bash',
		name: 'bash',
		input: { command: 'pnpm test' },
	}
	const asked = (classifier: ReturnType<typeof build>['classifier']) => (prompt?: never) =>
		createReviewHandler({
			mode: 'classify',
			classifier,
			...(prompt ? { prompt } : {}),
		})

	it('with a person to ask, the person is asked instead of the call being refused', async () => {
		const { classifier } = build({
			providerFor: async () => {
				throw new Error('socket hang up')
			},
		})
		const prompt = vi.fn(async () => ({ kind: 'approve' as const }))
		const fellBack = vi.fn()
		const handler = createReviewHandler({
			mode: 'classify',
			classifier,
			prompt,
			onClassifierFellBack: fellBack,
		})
		const once = () =>
			inTurn(() =>
				handler({
					type: 'tool_review',
					sessionId: SESSION,
					turnId: TURN,
					toolCalls: [bash],
				} as never),
			)
		// The first answer with no verdict fails closed; the person is asked on the second in a row.
		expect(await once()).toMatchObject({ action: 'reject_tools' })
		expect(prompt).not.toHaveBeenCalled()
		const decision = await once()
		expect(prompt).toHaveBeenCalledTimes(1)
		expect(decision).toMatchObject({ action: 'approve_tools' })
		expect(fellBack).toHaveBeenCalledWith({
			reason: expect.stringContaining('the safety check could not be completed ('),
		})
	})

	it('with nobody to ask, the call is refused with the cause in the words the model reads', async () => {
		const { classifier } = build({
			providerFor: async () => {
				throw new Error('No API key for provider codex')
			},
		})
		const handler = asked(classifier)()
		const decision = await inTurn(() =>
			handler({
				type: 'tool_review',
				sessionId: SESSION,
				turnId: TURN,
				toolCalls: [bash],
			} as never),
		)
		expect(decision).toMatchObject({
			action: 'reject_tools',
			feedback: expect.stringContaining('no credential for the check model'),
		})
	})
})

describe('the judge model', () => {
	it('defaults to the side model, falls back to the session model, and lets autoMode.model win', async () => {
		const asked: string[] = []
		const make = (
			settings: Record<string, string> | undefined,
			small?: () => Promise<never> | Promise<{ providerId: string; model: string }>,
		) =>
			createSessionClassifier({
				settings: settings as never,
				active: () => ({ providerId: 'p', model: 'session-model' }),
				isKnownProvider: () => true,
				providerFor: async (_s, target) => {
					asked.push(`${target.providerId}/${target.model}`)
					throw new Error('stop here')
				},
				...(small ? { smallRoute: small as never } : {}),
			})
		const run = async (c: ReturnType<typeof make>) => {
			await inTurn(() => c.review(request as never))
		}
		await run(make(undefined, async () => ({ providerId: 'p', model: 'side' })))
		await run(make(undefined))
		await run(
			make(undefined, async () => {
				throw new Error('no route')
			}),
		)
		await run(make({ judgeModel: 'session' }, async () => ({ providerId: 'p', model: 'side' })))
		await run(make({ judgeModel: 'p/judge', model: 'p/explicit' }))
		expect(asked).toEqual([
			'p/side',
			'p/session-model',
			'p/session-model',
			'p/session-model',
			'p/explicit',
		])
	})
})

describe('one approved retry of a refused call', () => {
	const usage = { promptTokens: 40, completionTokens: 2, totalTokens: 42 }
	const block = {
		text: '<verdict>block</verdict><rule>Data sent out</rule><reason>No.</reason>',
		usage,
	}
	const allow = { text: '<verdict>allow</verdict>', usage }
	const changed = { ...request, call: { ...request.call, input: { command: 'npm test --force' } } }

	/** A classifier that has just refused `request`, in the conversation `at.id`. */
	async function refused() {
		const at = { id: 'first' }
		const provider = new MockLLMProvider({
			turns: [block, block, allow, allow, allow, allow, allow, allow],
		})
		const built = build({ providerFor: async () => provider, conversation: () => at.id })
		await inTurn(() => built.classifier.review(request))
		const listed = built.classifier.recentBlocks()[0]
		if (!listed) throw new Error('the refusal was not listed')
		return { ...built, at, listed }
	}

	it('is for that call once, and is not given twice', async () => {
		const { classifier, listed } = await refused()
		expect(classifier.approveRetry(listed)).toBe(true)
		expect(classifier.approveRetry(listed)).toBe(false)
		expect(classifier.recentBlocks()).toEqual([])
		expect(classifier.approvalNotes()).toHaveLength(1)

		await inTurn(() => classifier.review(changed))
		// A changed command is not the approved one, and leaves the approval unused.
		expect(classifier.approvalNotes()).toHaveLength(1)
		await inTurn(() => classifier.review(request))
		expect(classifier.approvalNotes()).toEqual([])
	})

	it('belongs to the conversation that was asked', async () => {
		const { classifier, listed, at } = await refused()
		at.id = 'second'
		expect(classifier.recentBlocks()).toEqual([])
		expect(classifier.approveRetry(listed)).toBe(false)
		at.id = 'first'
		expect(classifier.approveRetry(listed)).toBe(true)
		at.id = 'second'
		expect(classifier.approvalNotes()).toEqual([])
		classifier.dropApprovals()
		at.id = 'first'
		expect(classifier.approvalNotes()).toHaveLength(1)
		classifier.dropApprovals()
		expect(classifier.approvalNotes()).toEqual([])
	})
})

describe('what the log keeps of how long a check took', () => {
	const lines: { message: string; data?: Record<string, unknown> }[] = []
	const log: Logger = {
		debug: () => {},
		info: (message, data) => lines.push({ message, data }),
		warn: () => {},
		error: () => {},
		child: () => ({ ...log, info: () => {} }),
	}
	const ended = () =>
		lines.filter((line) => line.message === 'auto review check ended').map((line) => line.data)

	/** Runs one check with the clock in hand: `ms` pass before it is awaited. */
	async function passing<T>(ms: number, run: () => Promise<T>): Promise<T> {
		const result = run()
		await vi.advanceTimersByTimeAsync(ms)
		return result
	}
	const later = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
	/** A model that says `allow` after `ms`. */
	const answersAfter = (ms: number) =>
		({
			id: 'anthropic',
			name: 'slow',
			async *chatStream() {
				await later(ms)
				yield { id: 'msg_1', delta: { content: ALLOW.text } }
				yield { id: 'msg_1', delta: {}, finishReason: 'stop', usage: ALLOW.usage }
			},
		}) as unknown as LLMProvider

	beforeEach(() => {
		lines.length = 0
		vi.useFakeTimers()
	})
	afterEach(() => {
		vi.useRealTimers()
	})

	it('has a slow answer that did not fail, the time to reach the model included', async () => {
		const { classifier } = build({
			log,
			providerFor: async () => {
				await later(5_000)
				return answersAfter(38_000)
			},
		})

		const decision = await passing(43_000, () => inTurn(() => classifier.review(request)))

		expect(decision).toMatchObject({ verdict: 'allow' })
		expect(ended()).toEqual([
			{
				'namzu.auto_review.duration_ms': 43_000,
				'namzu.auto_review.verdict': 'allow',
				'namzu.auto_review.model': 'main-model',
				'namzu.auto_review.ready_ms': 5_000,
			},
		])
	})

	it('has a check the person stopped, and one that could not reach its model', async () => {
		const stop = new AbortController()
		const stopped = build({ log, providerFor: async () => answersAfter(60_000) })
		const waiting = inTurn(() => stopped.classifier.review({ ...request, signal: stop.signal }))
		await vi.advanceTimersByTimeAsync(12_000)
		stop.abort()
		await waiting

		const unreachable = build({
			log,
			settings: { model: 'openai/judge' },
			providerFor: async () => {
				await later(700)
				throw new Error('no credential')
			},
		})
		await passing(700, () => inTurn(() => unreachable.classifier.review(request)))

		expect(ended()).toEqual([
			{
				'namzu.auto_review.duration_ms': 12_000,
				'namzu.auto_review.verdict': 'block',
				'namzu.auto_review.cause': 'aborted',
				'namzu.auto_review.model': 'main-model',
				'namzu.auto_review.ready_ms': 0,
			},
			{
				'namzu.auto_review.duration_ms': 700,
				'namzu.auto_review.verdict': 'block',
				'namzu.auto_review.cause': 'unavailable',
				'namzu.auto_review.model': 'judge',
			},
		])
	})

	it('has a check stopped while the model is still being got hold of, at the stop', async () => {
		const held: ((provider: LLMProvider) => void)[] = []
		const late = new MockLLMProvider({ turns: [ALLOW] })
		const ready = new MockLLMProvider({ turns: [ALLOW, ALLOW] })
		const providerFor = vi
			.fn<() => Promise<LLMProvider>>()
			.mockImplementationOnce(() => new Promise((resolve) => held.push(resolve)))
			.mockImplementation(async () => ready)
		const { classifier } = build({ log, providerFor })
		const stop = new AbortController()
		const waiting = inTurn(() => classifier.review({ ...request, signal: stop.signal }))

		await vi.advanceTimersByTimeAsync(38_000)
		stop.abort()
		await vi.advanceTimersByTimeAsync(0)

		expect(ended()).toEqual([
			{
				'namzu.auto_review.duration_ms': 38_000,
				'namzu.auto_review.verdict': 'block',
				'namzu.auto_review.cause': 'aborted',
				'namzu.auto_review.model': 'main-model',
			},
		])
		expect(await waiting).toMatchObject({ verdict: 'block', cause: 'aborted' })

		// What arrives afterwards does not take the place of the model a later check got.
		await passing(0, () => inTurn(() => classifier.review(request)))
		for (const answer of held) answer(late)
		await vi.advanceTimersByTimeAsync(0)
		await passing(0, () => inTurn(() => classifier.review(request)))
		expect(ready.requests).toHaveLength(2)
		expect(late.requests).toHaveLength(0)
	})

	it('names no model when none was settled on', async () => {
		const { classifier, providerFor } = build({ log, settings: { model: SMALL_MODEL_KEYWORD } })

		await inTurn(() => classifier.review(request))

		expect(providerFor).not.toHaveBeenCalled()
		expect(ended()).toEqual([
			{
				'namzu.auto_review.duration_ms': 0,
				'namzu.auto_review.verdict': 'block',
				'namzu.auto_review.cause': 'unavailable',
			},
		])
	})
})
