/**
 * Decision points: the places the host lets a System-1 decision model weigh in.
 *
 * A point is one named yes/no question the host already answers with a rule. The
 * decision model may be asked the same question beside the rule, and a point has a
 * mode:
 *
 * - `off`: nothing is asked. The default for every point but `pick`, because a
 *   question carries text of the conversation to the decision service.
 * - `shadow`: the model is asked and its answer is written to the log with what
 *   the rule decided, and nothing else happens. This is how a point earns trust:
 *   the log says how often the two agree before anyone lets the model act.
 * - `on`: the answer is handed back to the caller, which acts on it only where
 *   the model is confident and keeps its rule everywhere else.
 *
 * Nothing here throws, waits longer than its timeout, or lets a failure reach the
 * caller as anything but "no answer". The log holds no text of the conversation:
 * only which point, the mode, the probability, what the rule said, how long the
 * call took and how it ended.
 */

import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
	type DecisionCalibration,
	type DecisionModel,
	OPENAI_DEFAULT_TIMEOUT_MS,
	SELF_REPORTED_P,
} from '@namzu/decision'
import type { DecisionPointId, DecisionPointMode } from '../../config/schema.js'
import { namzuHomePath } from '../state/home.js'
import { SUBSCRIPTION_DEADLINE_MS } from './subscription.js'

/** One line of the decision log. */
export interface DecisionLogEntry {
	readonly at: number
	readonly point: DecisionPointId
	readonly mode: DecisionPointMode
	/** P(true) from the model, absent when there was no answer. */
	readonly p?: number
	/** What the host's own rule decided for the same question. */
	readonly rule: boolean
	readonly latencyMs: number
	/** `uncalibrated`: the model answered with a stand-in probability, so nothing acts on it. */
	readonly outcome: 'answered' | 'timeout' | 'error' | 'uncalibrated'
	/** Characters of the question's state: a size, never the text. */
	readonly chars: number
	/**
	 * For a choice among several options: whether the model's top option was the one the host (or
	 * the model being watched) chose. Absent for a yes/no question and when the model gave no answer.
	 */
	readonly agreed?: boolean
	/** For a choice: how many options were put to the model. */
	readonly options?: number
	/** How the probability was made, when the model said: from token probabilities or a named confidence. */
	readonly calibrated?: 'logprobs' | 'self-reported'
}

export interface DecisionQuestion {
	readonly point: DecisionPointId
	/** What the model is shown. It leaves the machine, so it is cut by the caller. */
	readonly state: string
	readonly instructions: string
	/** What makes the answer yes, in plain words; sent to services that want it. */
	readonly criteria?: string
	/** The answer the host's rule gave, for the log. */
	readonly rule: boolean
}

/** A choice among named options; the answer is a ranking of them. */
export interface DecisionChoiceQuestion {
	readonly point: DecisionPointId
	readonly state: string
	readonly instructions: string
	/** 2 to 255 distinct options. */
	readonly options: readonly string[]
	/**
	 * The option already chosen by the host's rule or by the model being watched, for the log. Absent
	 * when nothing has chosen: the answer then decides, and there is nothing to compare with.
	 */
	readonly chosen?: string
}

/** Options in order of fit, best first, each with the probability the model gave it. */
export interface DecisionRanking {
	readonly ranked: readonly { readonly option: string; readonly p: number }[]
}

export interface DecisionPointsOptions {
	readonly model: DecisionModel | undefined
	/**
	 * The provider the model comes from. A model reached through a subscription answers in about a
	 * second and is told to the person as quick decisions, so `pick`, which waits on it for every
	 * click, never asks it.
	 */
	readonly provider?: string
	readonly modes: Readonly<Partial<Record<DecisionPointId, DecisionPointMode>>> | undefined
	readonly timeoutMs?: number
	readonly now?: () => number
	/** Where entries go; the default appends to `<NAMZU_HOME>/decision/points.jsonl`. */
	readonly log?: (entry: DecisionLogEntry) => void
}

export interface DecisionPoints {
	/** The mode a point is in; `off` when no model is configured. */
	mode(point: DecisionPointId): DecisionPointMode
	/**
	 * Ask the model, as the point's mode allows. Resolves to P(true) only in `on` mode
	 * and only when the model answered in time; `undefined` in every other case, so a
	 * caller that gets nothing keeps its rule.
	 */
	ask(question: DecisionQuestion, signal?: AbortSignal): Promise<number | undefined>
	/**
	 * Ask the model to choose among options, as the point's mode allows. Resolves to the ranking only
	 * in `on` mode and only when the model answered in time; `undefined` otherwise. In `shadow` and
	 * `on` the answer is logged: the probability it gave the option already chosen, and whether its
	 * top option was that one.
	 */
	choose(
		question: DecisionChoiceQuestion,
		signal?: AbortSignal,
	): Promise<DecisionRanking | undefined>
}

/**
 * The mode of a point the operator did not name, once a decision model is configured. Every point
 * is `off` except `pick` and `goal`. `pick` sends the names of the controls of one window and a few
 * words of intent, never conversation text, and acts only when the model is sure. `goal` is not a
 * question for the decision service at all: it is the switch for checking a goal's completion
 * report on the person's own provider (see `rounds/goal-judge.ts`), which is why it is on once a
 * decision model is configured and `off` turns the check off.
 */
export function defaultPointMode(point: DecisionPointId): DecisionPointMode {
	return point === 'pick' || point === 'goal' ? 'on' : 'off'
}

/**
 * Whether a point may act on an answer whose confidence the model named itself (`self-reported`).
 * A point that can only miss a chime, withdraw a suggestion or end a goal check may, and only on
 * the `high` bucket; `memory` keeps a memory out of the store, so it acts on measured answers only.
 */
export const ACTS_ON_SELF_REPORTED: Readonly<Record<DecisionPointId, boolean>> = {
	notify: true,
	skill: true,
	goal: true,
	memory: false,
	pick: false,
}

/** The points that are never asked of a model reached through a subscription. */
export const NOT_ASKED_OF_SUBSCRIPTION: readonly DecisionPointId[] = ['pick']

/** The answers of a model that named its own confidence are acted on only at the top bucket, either way. */
export function selfReportedIsHigh(p: number): boolean {
	return p >= SELF_REPORTED_P.high - 1e-9 || p <= 1 - SELF_REPORTED_P.high + 1e-9
}

/** Whether an answer of this calibration may act at this point: measured answers always, a named confidence only where the point allows it and only at `high`. */
export function mayAct(
	point: DecisionPointId,
	calibrated: DecisionCalibration | undefined,
	p: number,
): boolean {
	if (calibrated === false) return false
	if (calibrated !== 'self-reported') return true
	return ACTS_ON_SELF_REPORTED[point] && selfReportedIsHigh(p)
}

const DEFAULT_TIMEOUT_MS = 1_500

/**
 * How long a point waits for the model of this provider. A typed service answers in well under two
 * seconds; the plan route reads a token, may list models and then asks a general model, so it gets
 * its own deadline (the driver's), not the typed one.
 */
export function decisionPointTimeoutMs(provider: string | undefined): number {
	if (provider === 'subscription') return SUBSCRIPTION_DEADLINE_MS
	// The typed Decisions driver carries its own deadline; a shorter point timeout would cut it off.
	if (provider === 'openai') return OPENAI_DEFAULT_TIMEOUT_MS
	return DEFAULT_TIMEOUT_MS
}

/**
 * A call that could only be recorded, never acted on, is not sent through a subscription: `memory`
 * names a confidence itself there and never acts on it, so shadow mode would send text for nothing.
 */
function sendsNothing(
	provider: string | undefined,
	point: DecisionPointId,
	mode: DecisionPointMode,
): boolean {
	return provider === 'subscription' && point === 'memory' && mode === 'shadow'
}
const LOG_ROTATE_BYTES = 1_000_000

export function createDecisionPoints(options: DecisionPointsOptions): DecisionPoints {
	const { model } = options
	const now = options.now ?? Date.now
	const timeoutMs = options.timeoutMs ?? decisionPointTimeoutMs(options.provider)
	const log = options.log ?? appendDecisionLog
	const mode = (point: DecisionPointId): DecisionPointMode =>
		model === undefined ||
		(options.provider === 'subscription' && NOT_ASKED_OF_SUBSCRIPTION.includes(point))
			? 'off'
			: (options.modes?.[point] ?? defaultPointMode(point))

	/** Runs one call to the model inside the timeout and the caller's signal. Never throws. */
	const timed = async <T>(
		exec: (model: DecisionModel, signal: AbortSignal) => Promise<T>,
		model: DecisionModel,
		signal: AbortSignal | undefined,
	): Promise<{ value?: T; outcome: DecisionLogEntry['outcome'] }> => {
		const controller = new AbortController()
		let timer: ReturnType<typeof setTimeout> | undefined
		const onOuterAbort = () => controller.abort()
		signal?.addEventListener('abort', onOuterAbort, { once: true })
		if (signal?.aborted) controller.abort()
		try {
			const timedOut = new Promise<never>((_, reject) => {
				timer = setTimeout(() => {
					// Say it timed out first: aborting settles the model's own call, which would otherwise win the race.
					reject(new Error('timeout'))
					controller.abort()
				}, timeoutMs)
			})
			const value = await Promise.race([exec(model, controller.signal), timedOut])
			return { value, outcome: 'answered' }
		} catch (error) {
			return {
				outcome: error instanceof Error && error.message === 'timeout' ? 'timeout' : 'error',
			}
		} finally {
			if (timer !== undefined) clearTimeout(timer)
			signal?.removeEventListener('abort', onOuterAbort)
		}
	}
	const record = (entry: DecisionLogEntry): void => {
		try {
			log(entry)
		} catch {
			// A log that cannot be written is not a reason to lose the decision.
		}
	}

	return {
		mode,
		async ask(question, signal) {
			const current = mode(question.point)
			if (current === 'off' || model === undefined) return undefined
			if (sendsNothing(options.provider, question.point, current)) return undefined
			const startedAt = now()
			const called = await timed(
				(m, s) =>
					m.yesno(question.state, question.instructions, {
						signal: s,
						...(question.criteria !== undefined ? { criteria: question.criteria } : {}),
					}),
				model,
				signal,
			)
			let p: number | undefined = called.value?.p
			let outcome = called.outcome
			const calibration = measuredBy(called.value?.calibrated)
			if (outcome === 'answered' && called.value?.calibrated === false) {
				// A fixed stand-in is not a measurement: the rule keeps the decision.
				p = undefined
				outcome = 'uncalibrated'
			}
			if (
				outcome === 'answered' &&
				(typeof p !== 'number' || !Number.isFinite(p) || p < 0 || p > 1)
			) {
				p = undefined
				outcome = 'error'
			}
			record({
				at: startedAt,
				point: question.point,
				mode: current,
				...(p !== undefined ? { p } : {}),
				rule: question.rule,
				latencyMs: Math.max(0, now() - startedAt),
				outcome,
				chars: question.state.length,
				...(calibration ? { calibrated: calibration } : {}),
			})
			// A named confidence is recorded in every mode, but acts only where the point allows it.
			if (p !== undefined && !mayAct(question.point, called.value?.calibrated, p)) return undefined
			return current === 'on' ? p : undefined
		},
		async choose(question, signal) {
			const current = mode(question.point)
			if (current === 'off' || model === undefined) return undefined
			if (sendsNothing(options.provider, question.point, current)) return undefined
			if (question.options.length < 2 || question.options.length > 255) return undefined
			const startedAt = now()
			const called = await timed(
				(m, s) =>
					m.choice(question.state, question.instructions, question.options, {
						signal: s,
					}),
				model,
				signal,
			)
			let ranking: DecisionRanking | undefined
			let outcome = called.outcome
			if (outcome === 'answered' && called.value?.calibrated === false) {
				outcome = 'uncalibrated'
			} else if (outcome === 'answered') {
				ranking = rankOptions(question.options, called.value?.probabilities)
				if (!ranking) outcome = 'error'
			}
			const top = ranking?.ranked[0]
			const chosenP =
				question.chosen !== undefined
					? ranking?.ranked.find((entry) => entry.option === question.chosen)?.p
					: top?.p
			record({
				at: startedAt,
				point: question.point,
				mode: current,
				...(chosenP !== undefined ? { p: chosenP } : {}),
				rule: question.chosen !== undefined,
				latencyMs: Math.max(0, now() - startedAt),
				outcome,
				chars: question.state.length,
				options: question.options.length,
				...(top && question.chosen !== undefined ? { agreed: top.option === question.chosen } : {}),
				...(measuredBy(called.value?.calibrated)
					? { calibrated: measuredBy(called.value?.calibrated) }
					: {}),
			})
			if (top && !mayAct(question.point, called.value?.calibrated, top.p)) return undefined
			return current === 'on' ? ranking : undefined
		},
	}
}

function measuredBy(
	calibrated: DecisionCalibration | undefined,
): 'logprobs' | 'self-reported' | undefined {
	return calibrated === 'logprobs' || calibrated === 'self-reported' ? calibrated : undefined
}

/** The options sorted by the probability the model gave them; undefined when it gave none usable. */
function rankOptions(
	options: readonly string[],
	probabilities: Readonly<Record<string, number>> | undefined,
): DecisionRanking | undefined {
	if (!probabilities) return undefined
	const ranked = options
		.map((option) => ({ option, p: probabilities[option] }))
		.filter(
			(entry): entry is { option: string; p: number } =>
				typeof entry.p === 'number' && Number.isFinite(entry.p) && entry.p >= 0 && entry.p <= 1,
		)
		.sort((a, b) => b.p - a.p)
	return ranked.length > 0 ? { ranked } : undefined
}

/** Appends one entry to the decision log, rotating it once at a megabyte. Never throws. */
export function appendDecisionLog(entry: DecisionLogEntry, home: string = namzuHomePath()): void {
	try {
		const directory = join(home, 'decision')
		const file = join(directory, 'points.jsonl')
		mkdirSync(directory, { recursive: true, mode: 0o700 })
		try {
			if (statSync(file).size >= LOG_ROTATE_BYTES) renameSync(file, `${file}.1`)
		} catch {
			// No log yet.
		}
		appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 })
	} catch {
		// Optional record keeping must never reach the person.
	}
}

/** The answer a caller acts on: only a confident one is `yes` or `no`. */
export type Verdict = 'yes' | 'no' | 'unsure'

export const CONFIDENT_YES = 0.7
export const CONFIDENT_NO = 0.3

export function verdictOf(p: number | undefined): Verdict {
	if (p === undefined) return 'unsure'
	if (p >= CONFIDENT_YES) return 'yes'
	if (p <= CONFIDENT_NO) return 'no'
	return 'unsure'
}
