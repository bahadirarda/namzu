/**
 * The wire of the OpenAI Decisions endpoint (`POST /v1/decisions`), kept apart from the driver so
 * the mapping is plain functions. The request is `{ model, input, questions: [...] }` with a typed
 * question per entry (`predicate`, `choice` or `score`) and a unique `name`; the answer is an
 * `answers` array that is matched back to the questions by `name`, never by position.
 */

import {
	type ChoiceDecision,
	DecisionError,
	type ScoreDecision,
	type YesNoDecision,
} from '../contract.js'
import { isProbability, isRecord } from './wire.js'

/** The most questions one request may carry; a longer list is split into several requests. */
export const OPENAI_MAX_QUESTIONS = 400

/** What a question is, in Namzu's words. */
export type OpenAiQuestionSpec =
	| { kind: 'yesno'; instructions: string; criteria?: string }
	| { kind: 'choice'; instructions: string; options: readonly string[] }
	| { kind: 'score'; instructions: string; levels: readonly string[] }

/** The decision for one question, in the shape the driver's methods return. */
export type OpenAiDecision = YesNoDecision | ChoiceDecision<string> | ScoreDecision

export type OpenAiQuestion = Record<string, unknown> & { type: string; name: string }

/** The name a question carries on the wire: its place in the list it was sent with. */
export function questionName(index: number): string {
	return `q${index}`
}

/**
 * One question as the endpoint takes it. The endpoint has no separate field for what makes a yes/no
 * answer yes, so that sentence is folded into `instructions`.
 */
export function toWireQuestion(spec: OpenAiQuestionSpec, name: string): OpenAiQuestion {
	if (spec.kind === 'yesno') {
		const criteria = spec.criteria
		return {
			type: 'predicate',
			name,
			instructions:
				criteria !== undefined && criteria.length > 0
					? `${spec.instructions}\n\nThe answer is yes when: ${criteria}`
					: spec.instructions,
		}
	}
	if (spec.kind === 'choice') {
		return {
			type: 'choice',
			name,
			instructions: spec.instructions,
			choices: spec.options.map((value) => ({ value })),
		}
	}
	return {
		type: 'score',
		name,
		instructions: spec.instructions,
		levels: spec.levels.map((label) => ({ label })),
	}
}

export function buildBody(
	model: string,
	input: string,
	specs: readonly OpenAiQuestionSpec[],
	firstIndex = 0,
): { model: string; input: string; questions: OpenAiQuestion[] } {
	return {
		model,
		input,
		questions: specs.map((spec, i) => toWireQuestion(spec, questionName(firstIndex + i))),
	}
}

/** Cut a list into requests of at most {@link OPENAI_MAX_QUESTIONS}, keeping the order. */
export function splitQuestions<T>(items: readonly T[], size = OPENAI_MAX_QUESTIONS): T[][] {
	const out: T[][] = []
	for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
	return out
}

/** The answers of a response by question name. A body without an `answers` array is not this wire. */
export function answersByName(json: unknown): Map<string, Record<string, unknown>> {
	const answers = isRecord(json) ? json.answers : undefined
	if (!Array.isArray(answers)) {
		throw new DecisionError(
			'The server did not answer in the decision format',
			undefined,
			'not-decision-wire',
		)
	}
	const byName = new Map<string, Record<string, unknown>>()
	for (const answer of answers) {
		if (isRecord(answer) && typeof answer.name === 'string') byName.set(answer.name, answer)
	}
	return byName
}

/**
 * Probabilities by option, from the shapes a service may use: an object keyed by the option, or a
 * list of `{ value | choice | label, probability }` entries. Anything else reads as none.
 */
function probabilityMap(value: unknown): Map<string, number> {
	const out = new Map<string, number>()
	if (Array.isArray(value)) {
		value.forEach((item, index) => {
			// A plain list of numbers is by level order.
			if (isProbability(item)) out.set(String(index), item)
			if (!isRecord(item) || !isProbability(item.probability)) return
			const key = [item.value, item.choice, item.label].find((v) => typeof v === 'string')
			if (typeof key === 'string') out.set(key, item.probability)
		})
	} else if (isRecord(value)) {
		for (const [key, p] of Object.entries(value)) if (isProbability(p)) out.set(key, p)
	}
	return out
}

function refuse(answer: Record<string, unknown>): never {
	throw new DecisionError(
		typeof answer.reason === 'string' && answer.reason.length > 0
			? `The model declined to answer: ${answer.reason.slice(0, 200)}`
			: 'The model declined to answer',
		undefined,
		'refusal',
	)
}

function checkType(answer: Record<string, unknown>, ...types: string[]): void {
	if (answer.type === 'refusal') refuse(answer)
	if (typeof answer.type === 'string' && !types.includes(answer.type)) {
		throw new DecisionError(`Decision answer has an unexpected type "${answer.type}"`)
	}
}

export function parsePredicate(answer: Record<string, unknown>): YesNoDecision {
	checkType(answer, 'predicate')
	if (isProbability(answer.probability)) return { p: answer.probability }
	// A bare verdict carries no probability: it is a stand-in, flagged as such.
	const verdict = [answer.value, answer.answer, answer.result].find((v) => typeof v === 'boolean')
	if (typeof verdict === 'boolean') return { p: verdict ? 1 : 0, calibrated: false }
	throw new DecisionError('Decision answer carried no valid probability')
}

export function parseChoiceAnswer<const T extends string>(
	answer: Record<string, unknown>,
	options: readonly T[],
): ChoiceDecision<T> {
	checkType(answer, 'choice')
	const offered = new Set<string>(options)
	const found = probabilityMap(answer.probabilities)
	const listed = [...found].filter(([key]) => offered.has(key))
	const named = [answer.choice, answer.value].find((v) => typeof v === 'string')
	let option: unknown = named
	if (option === undefined) option = [...listed].sort((a, b) => b[1] - a[1])[0]?.[0]
	if (typeof option !== 'string' || !offered.has(option)) {
		throw new DecisionError('Decision answer did not choose an offered option')
	}
	// Calibrated only when the probabilities back the named option and add up to about 1.
	const top = Math.max(0, ...listed.map(([, p]) => p))
	const namedP = found.get(option as string) ?? 0
	const calibrated = listed.length > 0 && namedP >= top && sumsToOne(listed.map(([, p]) => p))
	const probabilities = Object.fromEntries(
		options.map((o) => [o, listed.length > 0 ? (found.get(o) ?? 0) : o === option ? 1 : 0]),
	) as Record<T, number>
	return {
		option: option as T,
		probabilities,
		...(calibrated && isProbability(answer.confidence) ? { confidence: answer.confidence } : {}),
		...(calibrated ? {} : { calibrated: false }),
	}
}

export function parseScoreAnswer(
	answer: Record<string, unknown>,
	levels: readonly string[],
): ScoreDecision {
	checkType(answer, 'score')
	// Probabilities may be keyed by level index or by level label.
	const raw = probabilityMap(answer.probabilities)
	const probabilities = levels.map((label, i) => raw.get(String(i)) ?? raw.get(label) ?? 0)
	const anyListed = probabilities.some((p) => p > 0)
	const calibrated = anyListed && sumsToOne(probabilities)
	const given = typeof answer.score === 'number' ? answer.score : undefined
	if (given !== undefined && !(given >= 0 && given <= levels.length - 1)) {
		throw new DecisionError('Decision answer score was outside the offered scale')
	}
	if (!anyListed) {
		if (given === undefined) throw new DecisionError('Decision answer carried no score')
		const level = Math.round(given)
		return {
			level,
			probabilities: levels.map((_, i) => (i === level ? 1 : 0)),
			score: given,
			calibrated: false,
			...(isProbability(answer.confidence) ? { confidence: answer.confidence } : {}),
		}
	}
	let level = 0
	probabilities.forEach((p, i) => {
		if (p > (probabilities[level] ?? 0)) level = i
	})
	const total = probabilities.reduce((a, b) => a + b, 0)
	const mean = probabilities.reduce((sum, p, i) => sum + p * i, 0) / (total || 1)
	return {
		level,
		probabilities,
		score: given ?? mean,
		...(calibrated
			? isProbability(answer.confidence)
				? { confidence: answer.confidence }
				: {}
			: { calibrated: false as const }),
	}
}

/** Probabilities of one question that add up to about 1 (a tenth either way). */
function sumsToOne(values: readonly number[]): boolean {
	return Math.abs(values.reduce((a, b) => a + b, 0) - 1) <= 0.1
}

/** The decision for one question out of the answer found for its name. */
export function parseAnswer(
	spec: OpenAiQuestionSpec,
	answer: Record<string, unknown> | undefined,
): OpenAiDecision {
	if (answer === undefined) {
		throw new DecisionError(
			'The service sent no answer for a question',
			undefined,
			'missing-answer',
		)
	}
	if (spec.kind === 'yesno') return parsePredicate(answer)
	if (spec.kind === 'choice') return parseChoiceAnswer(answer, spec.options)
	return parseScoreAnswer(answer, spec.levels)
}
