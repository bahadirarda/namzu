import {
	type ChoiceDecision,
	DecisionError,
	type DecisionModel,
	type DecisionRequestOptions,
	type ScoreDecision,
	type YesNoDecision,
} from '../contract.js'
import {
	type OpenAiDecision,
	type OpenAiQuestionSpec,
	answersByName,
	buildBody,
	parseAnswer,
	questionName,
	splitQuestions,
} from './openai-wire.js'
import { clipServiceText, isRecord } from './wire.js'

/** The model the vendor's page names. */
export const OPENAI_DOCS_MODEL = 'gpt-6-luna'
/** The id another vendor client sends for the same model. Tried once when the first is not found. */
export const OPENAI_ALTERNATE_MODEL = 'gpt-5.6-luna'
export const OPENAI_DEFAULT_BASE_URL = 'https://api.openai.com/v1'
export const OPENAI_DEFAULT_TIMEOUT_MS = 6000
const MAX_BODY_CHARS = 4_000_000

export interface OpenAiDecisionConfig {
	/** The API key. A function is read at each call, so a rotated key is picked up. */
	apiKey: string | (() => string | Promise<string>)
	/** The model id; defaults to {@link OPENAI_DOCS_MODEL}. */
	model?: string
	/** Defaults to {@link OPENAI_DEFAULT_BASE_URL}. */
	baseUrl?: string
	/** The deadline for one request, body included. Defaults to {@link OPENAI_DEFAULT_TIMEOUT_MS}. */
	timeoutMs?: number
	/** Injectable for tests; defaults to `globalThis.fetch`. */
	fetch?: typeof fetch
	/** The clock, in ms; injectable for tests. */
	now?: () => number
	/** Called once when the other known id answered, so a caller may save it. */
	onModelChange?: (model: string) => void
}

/** Wait after a 429 that names no Retry-After: five minutes. */
export const OPENAI_DEFAULT_COOLDOWN_MS = 5 * 60_000

/** True for the two ids the driver may switch between; any other id is the person's own. */
export function isKnownModel(model: string): boolean {
	return model === OPENAI_DOCS_MODEL || model === OPENAI_ALTERNATE_MODEL
}

/** The other of the two known ids for the model. */
export function alternateModel(model: string): string {
	return model === OPENAI_DOCS_MODEL ? OPENAI_ALTERNATE_MODEL : OPENAI_DOCS_MODEL
}

/** The longest wait a Retry-After may ask for: fifteen minutes. */
export const OPENAI_MAX_COOLDOWN_MS = 15 * 60_000

/**
 * The wait a Retry-After header asks for (seconds or an HTTP date), in ms, capped at
 * {@link OPENAI_MAX_COOLDOWN_MS}; undefined for a negative or unreadable value.
 */
function retryAfterMs(value: string | null, now: number): number | undefined {
	if (value === null) return undefined
	const text = value.trim()
	if (/^-?\d+(\.\d+)?$/u.test(text)) {
		const seconds = Number(text)
		return seconds >= 0 ? Math.min(seconds * 1000, OPENAI_MAX_COOLDOWN_MS) : undefined
	}
	const date = Date.parse(text)
	return Number.isNaN(date) ? undefined : Math.min(Math.max(0, date - now), OPENAI_MAX_COOLDOWN_MS)
}

/**
 * Decisions from the OpenAI API, for a person who gave Namzu an API key. Typed questions go as
 * `predicate`, `choice` and `score`, many to a request; answers are matched by name.
 */
export class OpenAiDecisionModel implements DecisionModel {
	private model: string
	/** While a 404 is being answered with the other id: resolves to the id that worked, or undefined. */
	private switching: Promise<string | undefined> | undefined
	/** After a 429: no request before this time (ms). */
	private coolUntil = 0
	/** After a 401: no request while the key is still this one. */
	private refusedKey: string | undefined

	constructor(private readonly config: OpenAiDecisionConfig) {
		this.model = config.model ?? OPENAI_DOCS_MODEL
	}

	async yesno(
		state: string,
		instructions: string,
		opts?: DecisionRequestOptions,
	): Promise<YesNoDecision> {
		const [decision] = await this.decide(
			state,
			[
				{
					kind: 'yesno',
					instructions,
					...(opts?.criteria !== undefined ? { criteria: opts.criteria } : {}),
				},
			],
			opts,
		)
		return decision as YesNoDecision
	}

	async choice<const T extends string>(
		state: string,
		instructions: string,
		options: readonly T[],
		opts?: DecisionRequestOptions,
	): Promise<ChoiceDecision<T>> {
		const [decision] = await this.decide(state, [{ kind: 'choice', instructions, options }], opts)
		return decision as ChoiceDecision<T>
	}

	async score(
		state: string,
		instructions: string,
		levels: readonly string[],
		opts?: DecisionRequestOptions,
	): Promise<ScoreDecision> {
		const [decision] = await this.decide(state, [{ kind: 'score', instructions, levels }], opts)
		return decision as ScoreDecision
	}

	/**
	 * Many questions about one state, in as few requests as the endpoint allows (400 each). The
	 * decisions come back in the order of the questions. One question the service did not answer,
	 * or refused, fails the whole call, so a caller never reads a shifted list.
	 */
	async decide(
		state: string,
		specs: readonly OpenAiQuestionSpec[],
		opts?: DecisionRequestOptions,
	): Promise<OpenAiDecision[]> {
		const out: OpenAiDecision[] = []
		let first = 0
		for (const chunk of splitQuestions(specs)) {
			const answers = answersByName(await this.post(state, chunk, first, opts?.signal))
			out.push(...chunk.map((spec, i) => parseAnswer(spec, answers.get(questionName(first + i)))))
			first += chunk.length
		}
		return out
	}

	/** One request. A 404 that names the model is asked again once with the other known id. */
	private async post(
		state: string,
		chunk: readonly OpenAiQuestionSpec[],
		first: number,
		signal?: AbortSignal,
	): Promise<unknown> {
		const tried = this.model
		try {
			return await this.request(buildBody(tried, state, chunk, first), signal)
		} catch (error) {
			// A person's own id is never swapped for another one.
			if (!isKnownModel(tried) || !isModelNotFound(error)) throw error
			// Another call already switched: use what it settled on, once.
			if (this.model !== tried)
				return await this.request(buildBody(this.model, state, chunk, first), signal)
			// Another call is switching now: wait for it, then use the id it settled on.
			if (this.switching) {
				const settled = await this.switching
				if (settled === undefined) throw error
				return await this.request(buildBody(settled, state, chunk, first), signal)
			}
			const next = alternateModel(tried)
			let settle: (id: string | undefined) => void = () => {}
			this.switching = new Promise((resolve) => {
				settle = resolve
			})
			try {
				const json = await this.request(buildBody(next, state, chunk, first), signal)
				// Kept for the life of this model, so each later call goes straight to the id that works.
				this.model = next
				this.config.onModelChange?.(next)
				settle(next)
				return json
			} catch (fallbackError) {
				// A failed switch (a network error, say) leaves the way open for a later call.
				settle(undefined)
				throw fallbackError
			} finally {
				this.switching = undefined
			}
		}
	}

	private async request(body: unknown, caller?: AbortSignal): Promise<unknown> {
		const key =
			typeof this.config.apiKey === 'function' ? await this.config.apiKey() : this.config.apiKey
		const now = this.config.now ?? Date.now
		if (this.refusedKey !== undefined && this.refusedKey === key) {
			throw new DecisionError(
				'The OpenAI API key was refused; no request is sent until the key changes',
				401,
				'cooldown',
			)
		}
		if (now() < this.coolUntil) {
			throw new DecisionError(
				'The OpenAI API rate limit was reached; waiting before the next request',
				429,
				'cooldown',
			)
		}
		const timeoutMs = this.config.timeoutMs ?? OPENAI_DEFAULT_TIMEOUT_MS
		const timer = new AbortController()
		const handle = setTimeout(() => timer.abort(), timeoutMs)
		const joined = caller ? AbortSignal.any([timer.signal, caller]) : timer.signal
		const scrub = (text: string) => (key ? text.split(key).join('[key]') : text)
		try {
			const res = await (this.config.fetch ?? globalThis.fetch)(
				`${(this.config.baseUrl ?? OPENAI_DEFAULT_BASE_URL).replace(/\/+$/u, '')}/decisions`,
				{
					method: 'POST',
					// The key travels in this header and nowhere else.
					headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
					body: JSON.stringify(body),
					signal: joined,
					redirect: 'error',
				},
			)
			const text = scrub(await res.text())
			if (text.length > MAX_BODY_CHARS) {
				throw new DecisionError('The decision answer was too large', res.status, 'invalid')
			}
			let json: unknown
			try {
				json = JSON.parse(text)
			} catch {
				json = undefined
			}
			if (res.status === 401) this.refusedKey = key
			if (res.status === 429) {
				this.coolUntil =
					now() +
					(retryAfterMs(res.headers.get('retry-after'), now()) ?? OPENAI_DEFAULT_COOLDOWN_MS)
			}
			if (!res.ok) throw httpError(res.status, json)
			return json
		} catch (error) {
			// The caller's own abort passes through as it is; the deadline is named.
			if (caller?.aborted) throw error
			if (timer.signal.aborted) {
				throw new DecisionError(`No answer within ${timeoutMs} ms`, undefined, 'timeout')
			}
			if (error instanceof DecisionError) throw error
			if (/redirect/iu.test(error instanceof Error ? error.message : '')) {
				throw new DecisionError(
					'The decision service answered with a redirect, which is refused',
					undefined,
					'network',
				)
			}
			throw new DecisionError('Could not reach the decision service', undefined, 'network')
		} finally {
			clearTimeout(handle)
		}
	}
}

function httpError(status: number, json: unknown): DecisionError {
	const err = isRecord(json) && isRecord(json.error) ? json.error : {}
	const message =
		typeof err.message === 'string'
			? clipServiceText(err.message)
			: status === 401
				? 'The OpenAI API key was refused'
				: status === 429
					? 'The OpenAI API rate limit was reached'
					: `Decision request failed (${status})`
	return new DecisionError(
		message,
		status,
		typeof err.code === 'string' ? err.code : typeof err.type === 'string' ? err.type : undefined,
	)
}

/** A 404 that is about the model (not a wrong address): the code or the text names it. */
function isModelNotFound(error: unknown): boolean {
	if (!(error instanceof DecisionError) || error.status !== 404) return false
	return /model/iu.test(`${error.code ?? ''} ${error.message}`)
}
