/**
 * The local driver: a decision model that runs on this computer, behind any server that speaks
 * the OpenAI-compatible `/v1/chat/completions` shape (Ollama, LM Studio, llama.cpp, vLLM).
 *
 * Every question is one non-streaming request at temperature 0 with a JSON schema the server must
 * decode against, so the answer is one of the offered values. The probability comes from the token
 * probabilities the server returns for the answer; a server that returns none gets a fixed
 * conservative probability and the answer is marked `calibrated: false`.
 *
 * Nothing leaves the computer when the address is local. Any failure is a {@link DecisionError},
 * the same contract as the other drivers, so the callers fail open the same way.
 */

import {
	type ChoiceDecision,
	DecisionError,
	type DecisionModel,
	type DecisionRequestOptions,
	type ScoreDecision,
	type YesNoDecision,
} from '../contract.js'
import { isRecord } from './wire.js'

export interface LocalDecisionConfig {
	/** Address of the server, such as `http://127.0.0.1:11434`. `/v1/chat/completions` is added. */
	url: string
	/** The model name the server knows. */
	model: string
	/** Milliseconds one question may take before it fails. Default 3000. */
	timeoutMs?: number
	/** Only for a server that wants a key; sent as a bearer token. */
	apiKey?: string
	/** Injectable for tests; defaults to `globalThis.fetch`. */
	fetch?: typeof fetch
}

export const LOCAL_DEFAULT_TIMEOUT_MS = 3000

/** The probability given to the answer a server did not back with token probabilities. */
export const LOCAL_UNCALIBRATED_P = 0.6

const SYSTEM_PROMPT =
	'You answer one question about the text you are given. Reply only with the JSON the schema asks for. ' +
	'Judge from the definitions and descriptions written in the question, not from how a name sounds.'

interface TokenProb {
	token: string
	logprob: number
	top_logprobs?: { token: string; logprob: number }[]
}

interface Asked {
	value: unknown
	/** The alternatives for the answer's own token, when the server returned token probabilities. */
	alternatives?: { text: string; p: number }[]
}

/** The request URL for a base address, whether or not the address already carries the path. */
export function localChatUrl(url: string): string {
	const base = url.trim().replace(/\/+$/, '')
	if (base.endsWith('/chat/completions')) return base
	if (base.endsWith('/v1')) return `${base}/chat/completions`
	return `${base}/v1/chat/completions`
}

function bareToken(text: string): string {
	return text.replace(/^[\s"']+|[\s"']+$/g, '').toLowerCase()
}

function entropyConfidence(ps: readonly number[]): number | undefined {
	const live = ps.filter((p) => p > 0)
	if (live.length < 2) return live.length === 1 ? 1 : undefined
	const h = -live.reduce((sum, p) => sum + p * Math.log(p), 0)
	return Math.max(0, Math.min(1, 1 - h / Math.log(ps.length)))
}

/** The probabilities of the answer's token: the token whose text covers where the value begins. */
function answerAlternatives(
	content: string,
	key: string,
	tokens: unknown,
): { text: string; p: number }[] | undefined {
	if (!Array.isArray(tokens) || tokens.length === 0) return undefined
	const at = new RegExp(`"${key}"\\s*:\\s*"?`).exec(content)
	if (!at) return undefined
	const valueStart = at.index + at[0].length
	let offset = 0
	for (const raw of tokens as unknown[]) {
		if (!isRecord(raw) || typeof raw.token !== 'string') return undefined
		const token = raw as unknown as TokenProb
		const end = offset + token.token.length
		if (end > valueStart) {
			// A token that starts before the value (the quote, or the colon and the value together)
			// is judged by its text once the leading punctuation is stripped.
			const list = Array.isArray(token.top_logprobs) ? token.top_logprobs : []
			const seen = new Map<string, number>()
			for (const alt of list.length > 0 ? list : [token]) {
				if (typeof alt.token !== 'string' || typeof alt.logprob !== 'number') continue
				const text = bareToken(alt.token)
				seen.set(text, (seen.get(text) ?? 0) + Math.exp(alt.logprob))
			}
			return [...seen.entries()].map(([text, p]) => ({ text, p }))
		}
		offset = end
	}
	return undefined
}

export class LocalDecisionModel implements DecisionModel {
	constructor(private readonly config: LocalDecisionConfig) {}

	async yesno(
		state: string,
		instructions: string,
		opts?: DecisionRequestOptions,
	): Promise<YesNoDecision> {
		const criteria =
			opts?.criteria !== undefined && opts.criteria.length > 0
				? `\nThe answer is yes when: ${opts.criteria}`
				: ''
		const asked = await this.ask(
			`Question: ${instructions}${criteria}\nAnswer "yes" or "no".\n\nText:\n${state}`,
			{
				type: 'object',
				properties: { answer: { type: 'string', enum: ['yes', 'no'] } },
				required: ['answer'],
				additionalProperties: false,
			},
			'answer',
			8,
			5,
			opts,
		)
		const said = asked.value
		if (said !== 'yes' && said !== 'no') {
			throw new DecisionError('Decision response did not answer yes or no', undefined, 'invalid')
		}
		const yes = (asked.alternatives ?? []).filter((a) => a.text === 'yes')
		const no = (asked.alternatives ?? []).filter((a) => a.text === 'no')
		const py = yes.reduce((n, a) => n + a.p, 0)
		const pn = no.reduce((n, a) => n + a.p, 0)
		if (py + pn > 0) return { p: py / (py + pn) }
		return {
			p: said === 'yes' ? LOCAL_UNCALIBRATED_P : 1 - LOCAL_UNCALIBRATED_P,
			calibrated: false,
		}
	}

	async choice<const T extends string>(
		state: string,
		instructions: string,
		options: readonly T[],
		opts?: DecisionRequestOptions,
	): Promise<ChoiceDecision<T>> {
		if (options.length < 2) {
			throw new DecisionError('A choice needs at least two options', undefined, 'invalid')
		}
		const ids = options.map((_, i) => i + 1)
		const listed = options.map((option, i) => `${i + 1}. ${option}`).join('\n')
		const asked = await this.ask(
			`Question: ${instructions}\nChoose by the description of each option, and answer with its number.\n\nOptions:\n${listed}\n\nText:\n${state}`,
			{
				type: 'object',
				properties: { choice: { type: 'integer', enum: ids } },
				required: ['choice'],
				additionalProperties: false,
			},
			'choice',
			12,
			Math.min(20, Math.max(5, options.length)),
			opts,
		)
		const index = typeof asked.value === 'number' ? ids.indexOf(asked.value) : -1
		const option = options[index]
		if (option === undefined) {
			throw new DecisionError(
				'Decision response did not choose an offered option',
				undefined,
				'invalid',
			)
		}
		const masses = ids.map((id) =>
			(asked.alternatives ?? []).filter((a) => a.text === String(id)).reduce((n, a) => n + a.p, 0),
		)
		const total = masses.reduce((n, m) => n + m, 0)
		if (total > 0 && (masses[index] ?? 0) > 0) {
			const ps = masses.map((m) => m / total)
			const confidence = entropyConfidence(ps)
			return {
				option,
				probabilities: Object.fromEntries(options.map((o, i) => [o, ps[i] ?? 0])) as Record<
					T,
					number
				>,
				...(confidence !== undefined ? { confidence } : {}),
			}
		}
		const rest = (1 - LOCAL_UNCALIBRATED_P) / (options.length - 1)
		return {
			option,
			probabilities: Object.fromEntries(
				options.map((o, i) => [o, i === index ? LOCAL_UNCALIBRATED_P : rest]),
			) as Record<T, number>,
			calibrated: false,
		}
	}

	async score(
		state: string,
		instructions: string,
		levels: readonly string[],
		opts?: DecisionRequestOptions,
	): Promise<ScoreDecision> {
		if (levels.length < 2) {
			throw new DecisionError('A score needs at least two levels', undefined, 'invalid')
		}
		const indices = levels.map((_, i) => i)
		const listed = levels.map((level, i) => `${i} = ${level}`).join('\n')
		const asked = await this.ask(
			`Question: ${instructions}\nRate it on this scale, lowest first, and answer with the number:\n${listed}\n\nText:\n${state}`,
			{
				type: 'object',
				properties: { level: { type: 'integer', enum: indices } },
				required: ['level'],
				additionalProperties: false,
			},
			'level',
			12,
			Math.min(20, Math.max(5, levels.length)),
			opts,
		)
		const level = typeof asked.value === 'number' ? asked.value : -1
		if (!indices.includes(level)) {
			throw new DecisionError(
				'Decision response was outside the offered scale',
				undefined,
				'invalid',
			)
		}
		const masses = indices.map((i) =>
			(asked.alternatives ?? []).filter((a) => a.text === String(i)).reduce((n, a) => n + a.p, 0),
		)
		const total = masses.reduce((n, m) => n + m, 0)
		if (total > 0 && (masses[level] ?? 0) > 0) {
			const ps = masses.map((m) => m / total)
			const confidence = entropyConfidence(ps)
			return {
				level,
				probabilities: ps,
				score: ps.reduce((n, p, i) => n + p * i, 0),
				...(confidence !== undefined ? { confidence } : {}),
			}
		}
		const rest = (1 - LOCAL_UNCALIBRATED_P) / (levels.length - 1)
		return {
			level,
			probabilities: indices.map((i) => (i === level ? LOCAL_UNCALIBRATED_P : rest)),
			calibrated: false,
		}
	}

	/**
	 * One tiny request so the model is loaded before the first real question. Resolves to whether
	 * the server answered; never throws.
	 */
	async warm(opts?: { signal?: AbortSignal }): Promise<boolean> {
		try {
			await this.post(
				{
					model: this.config.model,
					messages: [{ role: 'user', content: 'Reply with ok.' }],
					temperature: 0,
					max_tokens: 1,
				},
				opts?.signal,
			)
			return true
		} catch {
			return false
		}
	}

	private async ask(
		prompt: string,
		schema: Record<string, unknown>,
		key: string,
		maxTokens: number,
		topLogprobs: number,
		opts?: DecisionRequestOptions,
	): Promise<Asked> {
		const json = await this.post(
			{
				model: this.config.model,
				messages: [
					{ role: 'system', content: SYSTEM_PROMPT },
					{ role: 'user', content: prompt },
				],
				temperature: 0,
				max_tokens: maxTokens,
				stream: false,
				logprobs: true,
				top_logprobs: topLogprobs,
				response_format: {
					type: 'json_schema',
					json_schema: { name: 'decision', strict: true, schema },
				},
			},
			opts?.signal,
		)
		const choice = isRecord(json) && Array.isArray(json.choices) ? json.choices[0] : undefined
		const message = isRecord(choice) && isRecord(choice.message) ? choice.message : undefined
		if (typeof message?.refusal === 'string' && message.refusal.length > 0) {
			throw new DecisionError('The model refused the question', undefined, 'refused')
		}
		const content = message?.content
		if (typeof content !== 'string') {
			throw new DecisionError('Decision response carried no answer', undefined, 'invalid')
		}
		let parsed: unknown
		try {
			parsed = JSON.parse(content)
		} catch {
			throw new DecisionError(
				'Decision response was not the JSON the question asked for',
				undefined,
				'invalid',
			)
		}
		if (!isRecord(parsed) || !(key in parsed)) {
			throw new DecisionError(
				'Decision response did not carry the answer field',
				undefined,
				'invalid',
			)
		}
		const logprobs =
			isRecord(choice) && isRecord(choice.logprobs) ? choice.logprobs.content : undefined
		const alternatives = answerAlternatives(content, key, logprobs)
		return { value: parsed[key], ...(alternatives ? { alternatives } : {}) }
	}

	private async post(body: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
		const timeoutMs = this.config.timeoutMs ?? LOCAL_DEFAULT_TIMEOUT_MS
		const timer = new AbortController()
		const handle = setTimeout(() => timer.abort(), timeoutMs)
		const signals = [timer.signal, ...(signal ? [signal] : [])]
		const joined = signals.length > 1 ? AbortSignal.any(signals) : timer.signal
		try {
			const res = await (this.config.fetch ?? globalThis.fetch)(localChatUrl(this.config.url), {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					...(this.config.apiKey ? { Authorization: `Bearer ${this.config.apiKey}` } : {}),
				},
				body: JSON.stringify(body),
				signal: joined,
			})
			let json: unknown
			try {
				json = await res.json()
			} catch {
				json = undefined
			}
			if (!res.ok) {
				const err = isRecord(json) && isRecord(json.error) ? json.error : {}
				throw new DecisionError(
					typeof err.message === 'string' ? err.message : `Decision request failed (${res.status})`,
					res.status,
					typeof err.code === 'string' ? err.code : undefined,
				)
			}
			return json
		} catch (error) {
			// The caller's own abort passes through as it is; only the driver's deadline is renamed.
			if (timer.signal.aborted && !signal?.aborted) {
				throw new DecisionError(`No answer within ${timeoutMs} ms`, undefined, 'timeout')
			}
			throw error
		} finally {
			clearTimeout(handle)
		}
	}
}
