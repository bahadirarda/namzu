import { AsyncLocalStorage } from 'node:async_hooks'

import {
	type AutoReviewClassifier,
	type AutoReviewDecision,
	type AutoReviewRequest,
	type LLMProvider,
	type Logger,
	type ResumeHandler,
	type SessionId,
	type TokenUsage,
	type TurnId,
	createAutoReviewClassifier,
	describeCheckFailure,
} from '@namzu/sdk'

import { parseSmallModel } from '../integrations/small-model/route.js'
import type { AutoModeSettings } from './settings.js'

/**
 * The auto mode's classifier as this application builds it.
 *
 * The kernel owns the mechanism (`createAutoReviewClassifier`); this decides
 * three things it leaves to the host: which model answers, how a model is
 * reached for the session in hand, and who pays for the passes.
 *
 * ## The model
 *
 * `permissions.autoMode.model` names it and wins; `permissions.autoMode.judgeModel` names it
 * the same way. Left out, the side model answers when the session has one (it is the cheap,
 * fast second opinion Auto's chip promises), and the session's own model otherwise. `smallModel` as the value
 * means the side model, for an operator who would rather spend less. Anything
 * else is read like `smallModel` itself (`provider/model`, or a bare model of
 * the session's provider).
 *
 * ## Failing closed
 *
 * A model that cannot be reached, a provider with no credential on this
 * machine, a name nobody knows: each blocks the call it was asked about, in
 * the kernel's own words (`cause: 'unavailable'`). Nothing here turns "could
 * not check" into "go ahead".
 *
 * Three answers in a row that are no verdict (unreachable here or in the
 * kernel, or unreadable) mark the third with `noVerdictLimitReached`, and the
 * review policy ends the turn on it, and nothing runs unchecked. The person
 * reads why on each refused call (the kernel's refusal says the turn was
 * stopped) and, in the terminal, in one line more. The run is counted here, over the session, so a failure to reach
 * a model at all counts the same as a model that answered nonsense.
 */

/** The reserved word for the side model in `permissions.autoMode.model`. */
export const SMALL_MODEL_KEYWORD = 'smallModel'

/** The word for the conversation's own model in `permissions.autoMode.judgeModel`. */
export const SESSION_MODEL_KEYWORD = 'session'

/** What names the judge: `model` when set, else `judgeModel`; absent means the default (side model, else session). */
function judgeNamed(settings: AutoModeSettings | undefined): string | undefined {
	return settings?.model ?? settings?.judgeModel
}

export interface ClassifierTarget {
	readonly providerId: string
	readonly model: string
}

export interface SessionClassifierDeps {
	readonly settings?: AutoModeSettings | undefined
	/** The provider and model the conversation runs on right now. */
	readonly active: () => ClassifierTarget
	readonly isKnownProvider: (providerId: string) => boolean
	/** A provider client for `target`; rejects when the machine has no credential for it. */
	readonly providerFor: (sessionId: SessionId, target: ClassifierTarget) => Promise<LLMProvider>
	/** The side model's route, when it is wanted. Absent: `smallModel` cannot be honoured. */
	readonly smallRoute?: (sessionId: SessionId, signal: AbortSignal) => Promise<ClassifierTarget>
	readonly log?: Logger | undefined
	/**
	 * The conversation the session is on now. A blocked call, and the approval of its retry, belong
	 * to the one they happened in.
	 */
	readonly conversation?: () => string
	/** Counts what a pass cost against the turn it belongs to. */
	readonly charge?: (input: {
		readonly sessionId: SessionId
		readonly turnId: TurnId
		readonly usage: TokenUsage
		readonly stage: 1 | 2
	}) => void
	/** Overrides for tests (limits, retry sleep and the like). */
	readonly classifierOptions?: Partial<Parameters<typeof createAutoReviewClassifier>[0]>
}

/** A call the classifier turned down, kept for `/permissions`. */
export interface RecentBlock {
	readonly tool: string
	/** What the call was about, short: the command, the path or the address. */
	readonly summary: string
	/** All of it, to tell two calls with the same summary apart before approving one. */
	readonly detail: string
	readonly reason: string
}

/** What the judge decided for a person, counted for the line shown after a turn. */
export interface AutoTally {
	readonly allowed: number
	readonly stopped: number
}

/** The one dim line after a turn that Auto decided something for the person, or undefined. */
export function autoTallyLine(tally: AutoTally): string | undefined {
	const { allowed, stopped } = tally
	if (allowed + stopped === 0) return undefined
	const checked = `Auto mode checked ${allowed + stopped} ${allowed + stopped === 1 ? 'action' : 'actions'}`
	if (stopped === 0) return `${checked} and allowed ${allowed === 1 ? 'it' : 'all of them'}.`
	return `${checked}: allowed ${allowed}, stopped ${stopped}. /permissions lists what was stopped.`
}

/** What identifies a call: one a person approved and one asked for again are compared by it. */
interface CallIdentity {
	readonly conversation: string | undefined
	readonly tool: string
	readonly input: string
	/** The folder a command runs in, and the scripts it launches, as read for the check. */
	readonly target: string
}

/** JSON with the keys of every object in one order, so equal inputs read the same. */
function stable(value: unknown): string {
	return (
		JSON.stringify(value, (_key, item) =>
			item && typeof item === 'object' && !Array.isArray(item)
				? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
				: item,
		) ?? ''
	)
}

/**
 * The call as an approval covers it. For a command, how the step is titled is not part of what
 * runs; everything else in the input is.
 */
function identityOf(request: AutoReviewRequest, conversation: string | undefined): CallIdentity {
	const { name, input } = request.call
	let acts = input
	if (
		request.tools?.get(name)?.commandArgument !== undefined &&
		input &&
		typeof input === 'object'
	) {
		const { description: _title, ...rest } = input as Record<string, unknown>
		acts = rest
	}
	return {
		conversation,
		tool: name,
		input: stable(acts),
		target: stable([request.workingDirectory ?? null, request.scripts ?? []]),
	}
}

function sameCall(a: CallIdentity, b: CallIdentity): boolean {
	return (
		a.conversation === b.conversation &&
		a.tool === b.tool &&
		a.input === b.input &&
		a.target === b.target
	)
}

/**
 * The call as the list of refusals shows it: the command with what else was asked for it, or
 * everything the tool was given. A line break is shown as written (`\n`), so two commands never
 * read the same.
 */
function detailOf(request: AutoReviewRequest): string {
	const { name, input } = request.call
	const argument = request.tools?.get(name)?.commandArgument
	if (argument === undefined || !input || typeof input !== 'object') return stable(input)
	const {
		[argument]: command,
		description: _title,
		timeout: _limit,
		...rest
	} = input as Record<string, unknown>
	if (typeof command !== 'string') return stable(input)
	const line = JSON.stringify(command)
		.slice(1, -1)
		.replace(/\\(["\\])/g, '$1')
	const beside = Object.keys(rest).length > 0 ? ` ${stable(rest)}` : ''
	return `${line}${beside}`
}

/**
 * The longest one check may take in all: getting hold of the model that checks,
 * both passes and every retry. A check that stops answering is given up after
 * this, and the call is then refused or put to the person as any check with no
 * verdict is.
 */
const CHECK_DEADLINE_MS = 90_000

/** How many blocked calls are kept; the oldest drop first. */
export const RECENT_BLOCKS_KEPT = 20

/** Answers in a row with no verdict before the turn is ended. */
export const NO_VERDICT_LIMIT = 3

function summaryOf(input: unknown): string {
	if (input && typeof input === 'object') {
		const record = input as Record<string, unknown>
		for (const key of ['command', 'path', 'file_path', 'url']) {
			const value = record[key]
			if (typeof value === 'string' && value.trim() !== '') return value.trim().slice(0, 200)
		}
	}
	try {
		return (JSON.stringify(input) ?? '').slice(0, 200)
	} catch {
		return ''
	}
}

/**
 * `work`, or the abort of `signal` (a stop, or the check's limit), whichever comes first. Getting
 * hold of a model can take as long as a sign-in renewal and is not told to stop: what is given up
 * goes on by itself, and its outcome is dropped.
 */
function untilStopped<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
	return new Promise((resolve, reject) => {
		const stop = () => reject(signal.reason)
		signal.addEventListener('abort', stop, { once: true })
		work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop))
		if (signal.aborted) stop()
	})
}

/** The session and turn whose handler is running; the classifier has no other way to know. */
interface ClassifierScope {
	readonly sessionId: SessionId
	readonly turnId: TurnId
}

const scope = new AsyncLocalStorage<ClassifierScope>()

/**
 * Runs a review handler inside the scope the classifier reads its session and
 * turn from. The kernel passes the classifier the call and the transcript, not
 * the turn that asked, and a pass has to be charged to a turn.
 */
export function withClassifierScope(handler: ResumeHandler): ResumeHandler {
	return (request, context) =>
		scope.run({ sessionId: request.sessionId, turnId: request.turnId }, () =>
			handler(request, context),
		)
}

/** Why the classifier cannot be used with these settings, or undefined when it can. */
export function classifierUnavailableReason(opts: {
	readonly settings?: AutoModeSettings | undefined
	readonly disabled?: boolean | undefined
	readonly active: ClassifierTarget
	readonly isKnownProvider: (providerId: string) => boolean
	/** Whether this machine holds a credential for the provider. */
	readonly hasCredential: (providerId: string) => boolean
	readonly hasSmallModel: boolean
}): string | undefined {
	if (opts.disabled) return 'Auto mode is turned off by permissions.disableAutoMode.'
	const named = judgeNamed(opts.settings)
	if (named === undefined || named === SESSION_MODEL_KEYWORD) return undefined
	if (named === SMALL_MODEL_KEYWORD) {
		return opts.hasSmallModel ? undefined : 'Auto mode has no small model to ask in this session.'
	}
	const target = parseSmallModel(named, opts.active.providerId, opts.isKnownProvider)
	if (!opts.isKnownProvider(target.providerId) || !opts.hasCredential(target.providerId)) {
		return `Auto mode asks ${named}, which this machine has no way to reach.`
	}
	return undefined
}

/** The block for a check that could not be reached, naming the class of failure. */
function unavailable(why: string): Extract<AutoReviewDecision, { verdict: 'block' }> {
	return {
		verdict: 'block',
		cause: 'unavailable',
		stage: 0,
		reason: `the safety check could not be completed (${why}), so the action was not run`,
		latencyMs: 0,
	}
}

/** The block for a check given up on a stop before the model was in hand, in the kernel's words. */
function stopped(): AutoReviewDecision {
	return {
		verdict: 'block',
		cause: 'aborted',
		stage: 0,
		reason: 'the review was cancelled before it finished',
		latencyMs: 0,
	}
}

/**
 * The class of a failure to reach the check model, in plain words. A provider
 * client that cannot be built on this machine is almost always a missing
 * credential; anything else is classified by the kernel from the error.
 */
function whyUnreachable(error: unknown, model?: string): string {
	return describeCheckFailure(error, undefined, model)
}

/**
 * One classifier for the session. The model it asks is settled on each review,
 * so a model switch mid-session is followed; the block counters belong to the
 * model in use, and start again when it changes.
 */
export function createSessionClassifier(deps: SessionClassifierDeps): AutoReviewClassifier & {
	/**
	 * The same check for the turns of one conversation: what it refuses, and the approvals it may
	 * use, are that conversation's, also when the screen has moved to another.
	 */
	boundTo(conversation: string): AutoReviewClassifier
	/** Forget the approvals of the conversation on screen that no retry has used. */
	dropApprovals(): void
	/** The calls refused in the conversation on screen, newest first. */
	recentBlocks(): readonly RecentBlock[]
	/**
	 * The person approves one retry of a call from {@link recentBlocks}, which leaves the list.
	 * The check is told at that retry. Answers false when the call is no longer listed.
	 */
	approveRetry(block: RecentBlock): boolean
	/** The approved retries not yet used, in words for the model that may make them. */
	approvalNotes(): readonly string[]
	/** What the judge allowed and stopped since the last call; reading it starts the count again. */
	takeTally(): AutoTally
} {
	const blocks: RecentBlock[] = []
	const identities = new WeakMap<RecentBlock, CallIdentity>()
	let approvals: (CallIdentity & { readonly detail: string })[] = []
	const here = (): RecentBlock[] =>
		blocks.filter((block) => identities.get(block)?.conversation === deps.conversation?.())
	let tally: AutoTally = { allowed: 0, stopped: 0 }
	/** Answers in a row that were no verdict; any real verdict ends the run. */
	let noVerdict = 0
	const noVerdictLimit = deps.classifierOptions?.limits?.noVerdict ?? NO_VERDICT_LIMIT
	/** The decision, marked when it completes a run of answers with no verdict. */
	const counted = (decision: AutoReviewDecision): AutoReviewDecision => {
		if (decision.verdict === 'allow') tally = { ...tally, allowed: tally.allowed + 1 }
		else if (decision.verdict === 'block' && decision.cause === 'rule') {
			tally = { ...tally, stopped: tally.stopped + 1 }
		}
		if (decision.verdict === 'too_long') return decision
		if (decision.verdict === 'allow' || decision.cause === 'rule') {
			noVerdict = 0
			return decision
		}
		// A cancelled review, and an action too long to read (no model was
		// asked), say nothing about whether the check can be reached.
		if (decision.cause === 'aborted' || decision.cause === 'oversized') return decision
		noVerdict += 1
		if (noVerdict < noVerdictLimit) return decision
		noVerdict = 0
		return { ...decision, noVerdictLimitReached: true }
	}
	const rules = deps.settings
		? {
				...(deps.settings.allow ? { allow: deps.settings.allow } : {}),
				...(deps.settings.softDeny ? { softDeny: deps.settings.softDeny } : {}),
				...(deps.settings.hardDeny ? { hardDeny: deps.settings.hardDeny } : {}),
				...(deps.settings.environment ? { environment: deps.settings.environment } : {}),
			}
		: undefined
	let current: { readonly key: string; readonly classifier: AutoReviewClassifier } | undefined
	const now = deps.classifierOptions?.now ?? Date.now

	const resolveTarget = async (
		sessionId: SessionId,
		signal: AbortSignal | undefined,
	): Promise<ClassifierTarget | undefined> => {
		const active = deps.active()
		const named = judgeNamed(deps.settings)
		if (named === SESSION_MODEL_KEYWORD) return active
		if (named === undefined) {
			// The default judge is the side model: cheap and fast, and the session's model stays
			// free for the work. With no side model, or one that cannot be reached, the session's
			// own model judges rather than turning every action into a question.
			try {
				return (
					(await deps.smallRoute?.(sessionId, signal ?? new AbortController().signal)) ?? active
				)
			} catch {
				return active
			}
		}
		if (named === SMALL_MODEL_KEYWORD) {
			return deps.smallRoute?.(sessionId, signal ?? new AbortController().signal)
		}
		return parseSmallModel(named, active.providerId, deps.isKnownProvider)
	}

	const classifierFor = async (
		sessionId: SessionId,
		signal: AbortSignal | undefined,
		/** Told which model is to be asked, before it is reached. */
		settled: (model: string) => void,
	): Promise<AutoReviewClassifier | undefined> => {
		const target = await resolveTarget(sessionId, signal)
		if (target === undefined) return undefined
		settled(target.model)
		const key = `${sessionId}\n${target.providerId}\n${target.model}`
		if (current?.key === key) return current.classifier
		const provider = await deps.providerFor(sessionId, target)
		// A check that was given up does not replace the classifier of a later one.
		signal?.throwIfAborted()
		// The run of answers with no verdict is counted above, over the session,
		// not again inside each model's classifier.
		const { noVerdict: _countedHere, ...innerLimits } = deps.classifierOptions?.limits ?? {}
		const classifier = createAutoReviewClassifier({
			provider,
			model: target.model,
			...(rules ? { rules } : {}),
			...(deps.log ? { log: deps.log } : {}),
			onUsage: (usage, stage) => {
				const turn = scope.getStore()
				if (turn) deps.charge?.({ ...turn, usage, stage })
			},
			deadlineMs: CHECK_DEADLINE_MS,
			...deps.classifierOptions,
			...(deps.classifierOptions?.limits ? { limits: innerLimits } : {}),
		})
		current = { key, classifier }
		return classifier
	}

	/**
	 * One line when a check ends, however it ends: how long it took from the moment it was asked
	 * for, getting hold of the model included, and what came of it. A slow answer that did not
	 * fail leaves a line too, so a wait can be explained afterwards. Nothing of the call or of the
	 * conversation is in it.
	 */
	const ended = (
		decision: AutoReviewDecision,
		startedAt: number,
		reached: {
			/** The model settled on for the check; absent when there was none. */
			readonly model?: string
			/** How long getting hold of it took; absent when it was never in hand. */
			readonly readyMs?: number
		} = {},
	): AutoReviewDecision => {
		deps.log?.info('auto review check ended', {
			'namzu.auto_review.duration_ms': now() - startedAt,
			'namzu.auto_review.verdict': decision.verdict,
			...(decision.verdict === 'block' ? { 'namzu.auto_review.cause': decision.cause } : {}),
			...(reached.model !== undefined ? { 'namzu.auto_review.model': reached.model } : {}),
			...(reached.readyMs !== undefined ? { 'namzu.auto_review.ready_ms': reached.readyMs } : {}),
		})
		return counted(decision)
	}

	const review = async (
		request: AutoReviewRequest,
		conversation: string | undefined,
	): Promise<AutoReviewDecision> => {
		const startedAt = now()
		const turn = scope.getStore()
		const identity = identityOf(request, conversation)
		// One retry: used by the call that matches it, whatever the check then makes of it. A check
		// that judged nothing can end in the permission card, and a no there must stay a no.
		const approval = approvals.find((held) => sameCall(held, identity))
		if (approval) approvals = approvals.filter((held) => held !== approval)
		let decision: AutoReviewDecision
		const reached: { model?: string; readyMs?: number } = {}
		// Getting hold of the model runs under the check's own limit: a lookup that never
		// answers would otherwise leave the call with no decision.
		const limitMs = deps.classifierOptions?.deadlineMs ?? CHECK_DEADLINE_MS
		const late = new AbortController()
		const timer = setTimeout(() => {
			const ranOut = new Error('the safety check took too long')
			ranOut.name = 'DeadlineError'
			late.abort(ranOut)
		}, limitMs)
		try {
			const signal = request.signal ? AbortSignal.any([request.signal, late.signal]) : late.signal
			const classifier = turn
				? await untilStopped(
						classifierFor(turn.sessionId, signal, (model) => {
							reached.model = model
						}),
						signal,
					)
				: undefined
			// From here the classifier keeps the time, counted from when the check was asked for.
			clearTimeout(timer)
			if (!classifier) {
				deps.log?.warn('auto review has no model to ask', {
					'namzu.auto_review.failure': 'no check model',
				})
				return ended(unavailable('no check model is available'), startedAt)
			}
			reached.readyMs = now() - startedAt
			decision = await classifier.review({
				...request,
				askedAt: startedAt,
				...(approval ? { personApproved: true } : {}),
			})
		} catch (error) {
			// A stop says nothing about whether the model can be reached.
			if (request.signal?.aborted) {
				return ended(stopped(), startedAt, reached)
			}
			const model = judgeNamed(deps.settings) ?? deps.active().model
			const why = late.signal.aborted
				? describeCheckFailure(late.signal.reason, limitMs)
				: whyUnreachable(error, model)
			deps.log?.warn('auto review could not reach the check model', {
				'namzu.auto_review.failure': why,
				'namzu.auto_review.model': model,
				'namzu.auto_review.error': error instanceof Error ? error.message : String(error),
			})
			return ended(unavailable(why), startedAt, reached)
		} finally {
			clearTimeout(timer)
		}
		// A block that reaches the limit goes to the person, so it is not one auto mode refused.
		if (
			decision.verdict === 'block' &&
			decision.cause === 'rule' &&
			decision.limitReached === undefined
		) {
			const block: RecentBlock = {
				tool: request.call.name,
				summary: summaryOf(request.call.input),
				detail: detailOf(request),
				reason: decision.reason,
			}
			identities.set(block, identity)
			blocks.unshift(block)
			blocks.length = Math.min(blocks.length, RECENT_BLOCKS_KEPT)
		}
		return ended(decision, startedAt, reached)
	}

	return {
		review: (request: AutoReviewRequest) => review(request, deps.conversation?.()),
		boundTo(conversation) {
			const self = this
			return {
				review: (request) => review(request, conversation),
				get denials() {
					return self.denials
				},
				reset: () => self.reset(),
			}
		},
		recentBlocks() {
			return here()
		},
		approveRetry(block) {
			const identity = identities.get(block)
			const at = blocks.indexOf(block)
			if (!identity || at < 0 || identity.conversation !== deps.conversation?.()) return false
			blocks.splice(at, 1)
			if (!approvals.some((held) => sameCall(held, identity)))
				approvals.push({ ...identity, detail: block.detail })
			return true
		},
		dropApprovals() {
			approvals = approvals.filter((held) => held.conversation !== deps.conversation?.())
		},
		approvalNotes() {
			return approvals
				.filter((held) => held.conversation === deps.conversation?.())
				.map(
					(held) =>
						`The person approved one retry of a call auto mode refused. You may make exactly that call again. This does not cover a changed or similar call, and auto mode still checks it.\nApproved call: ${held.tool}: ${held.detail}`,
				)
		},
		takeTally() {
			const taken = tally
			tally = { allowed: 0, stopped: 0 }
			return taken
		},
		get denials() {
			return current?.classifier.denials ?? { consecutive: 0, total: 0 }
		},
		reset() {
			noVerdict = 0
			current?.classifier.reset()
		},
	}
}
