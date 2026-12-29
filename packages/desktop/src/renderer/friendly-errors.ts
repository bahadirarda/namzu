/**
 * What a person reads when a reply fails. The runtime's own sentences name internal parts
 * (receipts, accounting, HTTP codes, vendor JSON); this turns them into one plain sentence and a
 * next step, and keeps the original behind a "Details" disclosure. The mapping reads only text, so
 * it can be tested without a window.
 */

import { type FailedAccount, signInFailure } from '../shared/named-failures.js'
import { ENGINE_CODE_SENTENCES, engineCodeFromText, isPlainMessage } from '../shared/plain-error.js'
import { WAITING_FOR_NETWORK } from '../shared/protocol.js'
import type { TurnFailure } from '../shared/turn-failure.js'

export type FailureAction =
	| 'try-again'
	| 'settings'
	/** Close the stopped turn, keep working here, and put the message back in the box. */
	| 'continue'
	/** Open the model picker in the message box. */
	| 'model'
	/** Sign in to the account that failed. */
	| 'sign-in'

export interface FriendlyFailure {
	kind:
		| 'connection'
		| 'rejected-key'
		| 'missing-key'
		| 'rate-limit'
		| 'out-of-credit'
		| 'model-access'
		| 'model-missing'
		| 'timeout'
		| 'too-large'
		| 'bad-reply'
		| 'server'
		| 'too-long'
		| 'rejected-request'
		| 'lost-connection'
		| 'cannot-repeat'
		| 'busy'
		| 'signed-out'
		| 'usage-limit'
		| 'declined'
		| 'unserved'
		| 'other'
	text: string
	/** Whose sign-in the failure is about, for the sign-in action. */
	account?: FailedAccount
	/** In the order the buttons are drawn; the first is the one that usually fixes it. */
	actions: FailureAction[]
	/** The original message with markup, long tokens and key-shaped text removed. */
	details?: string
}

const PROVIDER_NAMES = new Map<string, string>([
	['anthropic', 'Anthropic'],
	['openai', 'OpenAI'],
	['codex', 'ChatGPT'],
	['google', 'Google'],
	['openrouter', 'OpenRouter'],
	['zen', 'OpenCode Zen'],
	['zen-go', 'OpenCode Go'],
	['ollama', 'Ollama'],
	['lmstudio', 'LM Studio'],
	['m365copilot', 'Microsoft 365 Copilot'],
	['mistral', 'Mistral'],
	['groq', 'Groq'],
	['xai', 'xAI'],
	['deepseek', 'DeepSeek'],
])

/** The name a person knows a provider by; an unknown id is capitalised rather than shown raw. */
export function providerName(id: string | undefined, label?: string): string {
	const known = id ? PROVIDER_NAMES.get(id) : undefined
	if (known) return known
	if (label?.trim()) return label.replace(/\s*\(.*\)\s*$/, '').trim()
	if (!id) return 'the provider'
	return id.charAt(0).toUpperCase() + id.slice(1)
}

/**
 * The message as a support note: markup gone, key-shaped text hidden, one run of text, bounded. A
 * vendor that echoes the start of a key in its error never reaches the screen.
 */
export function sanitizeDetails(raw: string): string {
	const text = raw
		.replace(/<[^>]*>/g, ' ')
		.replace(/\b(?:sk|pk|rk|key|tok|ghp|xox[a-z])[-_][A-Za-z0-9*._-]{4,}/gi, '[hidden]')
		.replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[hidden]')
		.replace(/\b(\d{3})(?:\s+\1\b)+/g, '$1')
		.replace(/\s+/g, ' ')
		.trim()
	return text.length > 500 ? `${text.slice(0, 499)}…` : text
}

/** The model a vendor says the account cannot use. */
const MODEL_ACCESS = /(?:access to|use|allowed to use) (?:the )?model[ :`'"]*([\w.:/-]*[\w])/i
/** A quota the account has used up. A free-tier rate limit that merely suggests a payment method is not this. */
const OUT_OF_CREDIT =
	/insufficient[_ ]quota|exceeded your current quota|out of credit|credit balance is too low/i
const CREDITS_REQUIRED = /\bcredits[_ ]required\b|\bcredits are required\b/i
const KEY_PROBLEM = /api key|invalid[_ ]key|unauthori[sz]ed|authentication/i

const PROVIDER_FAILURE = /^([a-z0-9][a-z0-9-]*)(?: \(HTTP (\d{3})\))? — ([^:]+?)(?:: ([\s\S]*))?$/i

/**
 * What Details says when a reply did arrive but its provider never reported what it used. A
 * request that failed before any reply came has nothing to report, so its Details carry no usage line.
 */
export function unknownUsageDetail(): string {
	return 'No usage was reported for the failed attempts.'
}
export const UNKNOWN_USAGE_DETAIL = unknownUsageDetail()

/** Repeated runs of words (an HTML title and its heading) read once. */
function collapseRepeats(text: string): string {
	let previous = ''
	let current = text
	while (current !== previous) {
		previous = current
		current = current.replace(/\b((?:\S+\s+){0,5}\S+)\s+\1\b/gi, '$1')
	}
	return current
}

/** Thousands grouped, so a token count reads as 131,452. Short numbers (statuses, years) stay. */
function groupNumbers(text: string): string {
	return text.replace(/(?<![\d.,])\d{5,}(?![\d.,])/g, (digits) =>
		Number(digits).toLocaleString('en-US'),
	)
}

const REQUEST_ID =
	/,?\s*["']?\b(?:cf[- ]?)?(?:ray id|request[ _-]?id)["']?\s*[:=]?\s*["']?([A-Za-z0-9_-]{8,})["']?/i
const PROJECT_ID = /\bproj_[A-Za-z0-9]{4,}\b/

interface VendorBody {
	message: string
	type?: string
	code?: string
	param?: string
	requestId?: string
}

const asText = (value: unknown): string | undefined =>
	typeof value === 'string' && value.trim()
		? value.trim()
		: typeof value === 'number'
			? String(value)
			: undefined

function findKey(value: unknown, names: string[], depth = 0): string | undefined {
	if (!value || typeof value !== 'object' || depth > 3) return undefined
	for (const [key, item] of Object.entries(value)) {
		if (names.includes(key.toLowerCase())) {
			const text = asText(item)
			if (text) return text
		}
	}
	for (const item of Object.values(value)) {
		const found = findKey(item, names, depth + 1)
		if (found) return found
	}
	return undefined
}

/**
 * A vendor's error body as labelled fields. Read: {type, error: {type, message}},
 * {error: {message, type, code, param}}, {error: {code, message, status}} and a bare JSON string; any other shape gives undefined and the caller falls back to an excerpt.
 */
function vendorBody(body: string): VendorBody | undefined {
	const start = body.indexOf('{')
	const end = body.lastIndexOf('}')
	let parsed: unknown
	try {
		parsed = JSON.parse(start >= 0 && end > start ? body.slice(start, end + 1) : body.trim())
	} catch {
		return undefined
	}
	if (typeof parsed === 'string') return parsed.trim() ? { message: parsed.trim() } : undefined
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
	const root = parsed as Record<string, unknown>
	const inner =
		root.error && typeof root.error === 'object' ? (root.error as Record<string, unknown>) : root
	const message = asText(inner.message) ?? asText(root.message) ?? asText(root.error)
	if (!message) return undefined
	const requestId = findKey(parsed, ['request_id', 'requestid'])
	const type = asText(inner.type) ?? asText(inner.status)
	const code = asText(inner.code)
	const param = asText(inner.param)
	return {
		message,
		...(type && type !== 'error' ? { type } : {}),
		...(code && code !== type ? { code } : {}),
		...(param ? { param } : {}),
		...(requestId ? { requestId } : {}),
	}
}

/** Unknown shapes: the braces and quotes go, what is left is one capped line. */
function plainExcerpt(text: string): string {
	const flat = text
		.replace(/[{}[\]"]/g, ' ')
		.replace(/\s*,\s*/g, ' · ')
		.replace(/\s*:\s*/g, ': ')
		.replace(/\s+/g, ' ')
		.replace(/^[\s·]+|[\s·]+$/g, '')
	return flat.length > 200 ? `${flat.slice(0, 199)}…` : flat
}
/** The runtime's own wording for a kind of failure, as a person reads it in Details. */
const DETAIL_SENTENCE: Record<string, string> = {
	'the provider rejected the request credentials': 'access was refused',
}
const REQUEST_TOKEN = /\breq_[A-Za-z0-9]{8,}\b/

/** A vendor's message as one plain phrase: ids named by their role, no markup, no echoed status. */
function plainSaid(text: string, status: string | undefined): string {
	let said = sanitizeDetails(text.replace(/`/g, ''))
	if (/[{}]/.test(said)) said = plainExcerpt(said)
	said = said
		.replace(/\b(?:project\s+)?proj_[A-Za-z0-9]{4,}\b/gi, (hit) =>
			/^project/i.test(hit) ? 'Your project' : 'your project',
		)
		.replace(REQUEST_ID, ' ')
		.replace(REQUEST_TOKEN, ' ')
		.replace(/\b(?:cloudflare|nginx(?:\/[\d.]+)?)\b/gi, ' ')
		.replace(/\bstatus code\b/gi, ' ')
		.replace(/\(\s*no body\s*\)/gi, ' ')
		.replace(/\(\s*\)/g, ' ')
		.replace(/\s+/g, ' ')
		.trim()
	said = groupNumbers(collapseRepeats(said))
	// Some vendor SDKs word their error "403 <message>"; the status already has its own field.
	if (status) said = said.replace(new RegExp(`^${status}(?:\\s+|$)`), '').trim()
	return said.replace(/\.$/, '')
}

/**
 * The provider's own wording as plain lines, the same labelled fields whichever wire answered:
 * who answered and with what, then Status, what the provider said, its type, code and field when
 * it sent them, the project it named and a labelled request ID. One driver hands over the message
 * already parsed and another's arrives as JSON; both end up here. Nothing is said twice
 * and no accounting words appear.
 */
function plainProviderDetails(raw: string): string[] {
	const matched = PROVIDER_FAILURE.exec(raw.trim())
	if (!matched) return [raw]
	const name = providerName(matched[1]?.toLowerCase())
	const body = matched[4] ?? ''
	const vendor = vendorBody(body)
	const sentenceText = (matched[3] ?? '').trim().replace(/\.$/, '')
	const sentence = DETAIL_SENTENCE[sentenceText.toLowerCase()] ?? sentenceText
	const status = matched[2]
	const said = plainSaid(vendor ? vendor.message : body, status)
	const projectId = PROJECT_ID.exec(vendor ? vendor.message : body)?.[0]
	const requestId =
		vendor?.requestId ?? REQUEST_ID.exec(vendor ? '' : body)?.[1] ?? REQUEST_TOKEN.exec(body)?.[0]
	const tail = [
		...(projectId ? [`Project: ${projectId}`] : []),
		...(requestId ? [`Request ID: ${requestId}`] : []),
	]
	const fields = [
		...(status ? [`Status: ${status}`] : []),
		...(said ? [`Provider said: “${said}”`] : []),
		...(vendor?.type ? [`Type: ${sanitizeDetails(vendor.type)}`] : []),
		...(vendor?.code ? [`Code: ${sanitizeDetails(vendor.code)}`] : []),
		...(vendor?.param ? [`Field: ${sanitizeDetails(vendor.param)}`] : []),
	]
	return [`${name}: ${sentence}`, ...(fields.length ? [fields.join(' · ')] : []), ...tail]
}

function withDetails(failure: Omit<FriendlyFailure, 'details'>, raw: string): FriendlyFailure {
	const details = plainProviderDetails(raw)
		.map((line) => sanitizeDetails(line))
		.filter(Boolean)
		.join('\n')
	return details ? { ...failure, details } : failure
}

/** The engine's own coded failures: the same sentence for a current and an older engine. */
const ENGINE_CODE_ACTIONS: Record<
	string,
	{ kind: FriendlyFailure['kind']; actions: FailureAction[] }
> = {
	'no-provider': { kind: 'missing-key', actions: ['settings'] },
	'connection-closed': { kind: 'lost-connection', actions: ['try-again'] },
	'folder-not-trusted': { kind: 'other', actions: [] },
	'conversation-in-other-folder': { kind: 'other', actions: [] },
	'conversation-opening': { kind: 'busy', actions: [] },
	// Nothing was recorded, so there is no turn to repeat; the message's own Send again resends it.
	'message-not-sent': { kind: 'other', actions: [] },
	'too-many-messages': { kind: 'busy', actions: [] },
	'permission-mode-needed': { kind: 'cannot-repeat', actions: ['continue'] },
}

function describeEngineCode(message: string): FriendlyFailure | undefined {
	const code =
		engineCodeFromText(message) ??
		Object.entries(ENGINE_CODE_SENTENCES).find(([, sentence]) => sentence === message)?.[0]
	const how = code ? ENGINE_CODE_ACTIONS[code] : undefined
	const text = code ? ENGINE_CODE_SENTENCES[code] : undefined
	if (!how || !text) return undefined
	return {
		kind: how.kind,
		text,
		actions: how.actions,
		...(message !== text ? { details: sanitizeDetails(message) } : {}),
	}
}

/** What the app knows about a failed reply beyond its sentence. */
export interface FailureCause {
	/** The engine's typed cause; absent from an older engine, and then the sentence is read. */
	failure?: TurnFailure
	/** When the reply stopped, so a wait the provider asked for reads as a time of day. */
	at?: number
	/** When the account's allowance starts again, as the provider's usage feed reports it. */
	resetsAt?: number
	/** How Namzu signs in to the provider that failed. */
	via?: 'sign-in' | 'key' | 'local' | 'free'
	/** The model chosen now is not the one that failed, so sending again can end differently. */
	switched?: boolean
	now?: number
}

/** "at 14:05" today, "on Mon, Dec 28 at 14:05" otherwise. */
function atTime(at: number, now: number): string {
	const date = new Date(at)
	const time = date.toLocaleTimeString('en-US', {
		hour: '2-digit',
		minute: '2-digit',
		hourCycle: 'h23',
	})
	if (date.toDateString() === new Date(now).toDateString()) return `at ${time}`
	const day = date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
	return `on ${day} at ${time}`
}

function signedOut(
	text: string,
	account: FailedAccount | undefined,
): Omit<FriendlyFailure, 'details'> {
	return {
		kind: 'signed-out',
		text,
		actions: account ? ['sign-in', 'model', 'try-again'] : ['settings', 'model', 'try-again'],
		...(account ? { account } : {}),
	}
}

function accountOf(providerId: string | undefined): FailedAccount | undefined {
	if (providerId === 'anthropic') return { provider: 'anthropic', label: 'Claude' }
	if (providerId === 'codex') return { provider: 'codex', label: 'ChatGPT' }
	return undefined
}

/**
 * The card for a cause the engine classified. `undefined` leaves the sentence to be read: a
 * connection or server failure says enough by itself.
 */
function describeCause(message: string, cause: FailureCause, providerLabel: string | undefined) {
	const failure = cause.failure
	if (!failure) return undefined
	const now = cause.now ?? Date.now()
	const name = providerName(failure.providerId, providerLabel)
	const retryAt = failure.retryAfterMs ? (cause.at ?? now) + failure.retryAfterMs : undefined
	const card = (
		kind: FriendlyFailure['kind'],
		text: string,
		actions: FailureAction[],
	): FriendlyFailure => withDetails({ kind, text, actions }, message)
	/** Sending the same thing again cannot work until another model is chosen. */
	const afterSwitching: FailureAction[] = cause.switched ? ['try-again'] : []
	if (failure.kind === 'moderation' || failure.code === 'content_filter')
		return card(
			'declined',
			`${name} declined this request on safety grounds. Change your message, or switch model.`,
			['model', ...afterSwitching],
		)
	if (failure.kind === 'no_endpoints')
		return card(
			'unserved',
			`${name} has no server that can run this model right now. Switch model, or try again later.`,
			['model', 'try-again'],
		)
	if (failure.kind === 'credits' || failure.code === 'usage_limit') {
		if (CREDITS_REQUIRED.test(message))
			return card(
				'out-of-credit',
				'This model requires usage credits. Add credits or switch model.',
				['model', 'try-again'],
			)
		if (failure.kind === 'credits' || OUT_OF_CREDIT.test(message))
			return card(
				'out-of-credit',
				`Your ${name} account is out of credit. Add credit in your ${name} billing page, then send again, or switch model.`,
				['model', 'try-again'],
			)
		const resets = retryAt ?? cause.resetsAt
		const waiting = resets !== undefined && resets > now
		const when = waiting
			? ` It resets ${atTime(resets, now)}.`
			: resets === undefined
				? ''
				: ' It should be available again now.'
		return card(
			'usage-limit',
			`You’ve used up your ${name} allowance.${when} Switch model to keep going.`,
			waiting ? ['model', ...afterSwitching] : ['model', 'try-again'],
		)
	}
	if (failure.code === 'rate_limit')
		return card(
			'rate-limit',
			retryAt !== undefined && retryAt - now > 90_000
				? `${name} asked Namzu to slow down. Try again ${atTime(retryAt, now)}.`
				: `${name} asked Namzu to slow down. Give it a minute.`,
			['try-again'],
		)
	if (failure.code === 'auth') {
		const model = MODEL_ACCESS.exec(message)
		if (
			model ||
			(failure.status === 403 && /\bmodel\b/i.test(message) && !KEY_PROBLEM.test(message))
		)
			return card(
				'model-access',
				`Your ${name} account can’t use ${model?.[1] ?? 'this model'}. Switch model.`,
				['model', ...afterSwitching],
			)
		if (failure.providerId === 'codex' || cause.via === 'sign-in')
			return withDetails(
				signedOut(
					`${name} didn’t accept your sign-in. Sign in again, then try again.`,
					accountOf(failure.providerId),
				),
				message,
			)
		// Not knowing how the request signed in, neither a key nor a sign-in is named.
		return card(
			'rejected-key',
			`${name} didn’t accept your ${cause.via === undefined ? 'sign-in or key' : 'key'}. Check it in Settings, then send again.`,
			['settings', 'try-again'],
		)
	}
	if (failure.code === 'not_found')
		return card(
			'model-missing',
			`${name} doesn’t offer that model to your account. Switch model.`,
			['model', ...afterSwitching],
		)
	if (failure.code === 'context_length_exceeded')
		return card(
			'too-long',
			'This conversation is too long for the model. Try again, or choose a model with more room.',
			['try-again', 'model'],
		)
	return undefined
}

/** The engine's own sentence, added after a provider's failure when it will not ask again. */
const NOT_ASKED_AGAIN = 'A web search may already have started, so Namzu did not ask again.'

/** One failed reply: from the engine's typed cause where there is one, else from its sentence. */
export function describeFailure(
	raw: string,
	providerLabel?: string,
	cause: FailureCause = {},
): FriendlyFailure {
	const message = raw.trim()
	// Kept beside the retry button, not filed under what the provider said.
	if (message.endsWith(NOT_ASKED_AGAIN)) {
		const failure = describeFailure(
			message.slice(0, -NOT_ASKED_AGAIN.length).trim(),
			providerLabel,
			cause,
		)
		return { ...failure, text: `${failure.text} ${NOT_ASKED_AGAIN}` }
	}
	const engine = describeEngineCode(message)
	if (engine) return engine
	const signIn = signInFailure(message)
	if (signIn) return withDetails(signedOut(signIn.text, signIn.account), message)
	const typed = describeCause(message, cause, providerLabel)
	if (typed) return typed
	const matched = PROVIDER_FAILURE.exec(message)
	if (matched) {
		const name = providerName(matched[1]?.toLowerCase(), providerLabel)
		const sentence = (matched[3] ?? '').toLowerCase()
		const status = matched[2] ? Number(matched[2]) : undefined
		const body = matched[4] ?? ''
		if (sentence.includes('could not reach')) {
			// Connected, then silent for the whole limit: nothing was unreachable or merely slow.
			if (/^(?:(?:the )?stream (?:was )?idle for \d+(?:ms|s)\b|the stream went silent)/i.test(body))
				return withDetails(
					{
						kind: 'timeout',
						text: cause.failure?.cutOff
							? `No data arrived from ${name} in time. Try again.`
							: `No data arrived from ${name} in time, so the reply did not finish. Try again.`,
						actions: ['try-again'],
					},
					message,
				)
			// Part of the reply arrived, so the service was reached: the line broke under it.
			if (cause.failure?.cutOff)
				return withDetails(
					{
						kind: 'connection',
						// That the reply stopped short is said under the reply itself.
						text: `The connection to ${name} was lost. Try again.`,
						actions: ['try-again'],
					},
					message,
				)
			if (status === 408 || /time[ds]? ?out/i.test(body))
				return withDetails(
					{
						kind: 'timeout',
						text: `${name} took too long to answer. Try again.`,
						actions: ['try-again'],
					},
					message,
				)
			return withDetails(
				{
					kind: 'connection',
					text: `Namzu couldn’t reach ${name}. Check your internet connection.`,
					actions: ['try-again'],
				},
				message,
			)
		}
		if (sentence.includes('rejected the request credentials')) {
			const model = MODEL_ACCESS.exec(body)
			if (model || (status === 403 && /\bmodel\b/i.test(body) && !KEY_PROBLEM.test(body)))
				return withDetails(
					{
						kind: 'model-access',
						text: `Your ${name} account can’t use ${model?.[1] ?? 'this model'}. Switch model.`,
						actions: ['model', ...(cause.switched ? (['try-again'] as const) : [])],
					},
					message,
				)
			return withDetails(
				{
					kind: 'rejected-key',
					text: `${name} didn’t accept your key. Check it in Settings, then send again.`,
					actions: ['settings'],
				},
				message,
			)
		}
		if (sentence.includes('rate limited')) {
			const creditsRequired = CREDITS_REQUIRED.test(body)
			if (creditsRequired || OUT_OF_CREDIT.test(body))
				return withDetails(
					{
						kind: 'out-of-credit',
						text: creditsRequired
							? 'This model requires usage credits. Add credits or choose another model.'
							: `Your ${name} account is out of credit. Add credit in your ${name} billing page, then send again.`,
						actions: ['model', 'try-again'],
					},
					message,
				)
			return withDetails(
				{
					kind: 'rate-limit',
					text: `${name} asked Namzu to slow down. Give it a minute.`,
					actions: ['try-again'],
				},
				message,
			)
		}
		if (sentence.includes('failed to complete'))
			return withDetails(
				{
					kind: 'server',
					text: `${name} had a problem on its side. Your message is saved.`,
					actions: ['try-again'],
				},
				message,
			)
		if (sentence.includes('context window'))
			return withDetails(
				{
					kind: 'too-long',
					text: 'This conversation is too long for the model. Try again, or choose a model with more room.',
					actions: ['try-again', 'model'],
				},
				message,
			)
		if (sentence.includes('rejected the request as invalid')) {
			if (status === 404)
				return withDetails(
					{
						kind: 'model-missing',
						text: `${name} doesn’t offer that model to your account. Switch model.`,
						actions: ['model', ...(cause.switched ? (['try-again'] as const) : [])],
					},
					message,
				)
			if (status === 413)
				return withDetails(
					{
						kind: 'too-large',
						text: `This message is too large for ${name}. Shorten it or remove an attachment, then send again.`,
						actions: [],
					},
					message,
				)
			return withDetails(
				{
					kind: 'rejected-request',
					text: `${name} couldn’t handle this request. Try a different model.`,
					actions: ['model', 'try-again'],
				},
				message,
			)
		}
	}
	if (/without (?:reporting )?token usage|budget reservation/i.test(message))
		return {
			kind: 'bad-reply',
			text: `${providerLabel ? providerName(undefined, providerLabel) : 'The provider'} sent a reply Namzu couldn’t read. Try again.`,
			actions: ['try-again'],
			details: UNKNOWN_USAGE_DETAIL,
		}
	if (
		/no (?:api )?(?:key|credential)|requires a credential|not configured|set it up in namzu/i.test(
			message,
		)
	)
		return withDetails(
			{
				kind: 'missing-key',
				text: `There is no API key for ${providerName(undefined, providerLabel)}. Add one in Settings, then send again.`,
				actions: ['settings'],
			},
			message,
		)
	// Namzu restarting its own engine (by itself after it stopped answering, or by Restart engine) is
	// not a failed reply: the conversation is kept and carries on.
	if (/restarting the project engine/i.test(message))
		return {
			kind: 'lost-connection',
			text: 'Namzu is restarting its engine. Your conversation is safe.',
			actions: [],
		}
	if (/renaming the project/i.test(message))
		return {
			kind: 'lost-connection',
			text: 'Namzu is renaming the project. Your conversation is safe.',
			actions: [],
		}
	if (
		/connection (?:to namzu )?closed|not connected|did not answer|stopped responding|reopen (?:this|the) project/i.test(
			message,
		)
	)
		return withDetails(
			{
				kind: 'lost-connection',
				text: 'Namzu lost its connection and is reconnecting. Your conversation is safe.',
				actions: ['try-again'],
			},
			message,
		)
	// Windows refuses a file another program holds for a moment (a scanner, an indexer, a second
	// Namzu window). That is a reason a person can act on, not "something went wrong".
	if (/\b(?:EPERM|EBUSY|EACCES)\b|operation not permitted|resource busy or locked/i.test(message))
		return withDetails(
			{
				kind: 'other',
				text: 'Another program is using this conversation’s files, so this reply stopped. Your message is saved. Try again in a moment, or close the other window that has this conversation open.',
				actions: ['try-again'],
			},
			message,
		)
	// A sentence the product wrote for a person (an engine or Desktop refusal) is shown as written.
	if (isPlainMessage(message)) return { kind: 'other', text: message, actions: ['try-again'] }
	return withDetails(
		{
			kind: 'other',
			text: 'Something went wrong and this reply could not finish. Your message is saved.',
			actions: ['try-again'],
		},
		message,
	)
}

/**
 * The runtime refuses to repeat a stopped reply when it cannot prove what it cost. Those notices
 * speak of receipts, accounting and checkpoints; the person needs to know their message is safe
 * and what to do instead.
 */
export function describeBlockedRetry(notice: string): FriendlyFailure {
	if (/wait for this conversation.s active turn to settle/i.test(notice))
		return {
			kind: 'busy',
			text: 'Namzu is still finishing the last reply. Give it a moment.',
			actions: [],
		}
	if (/scheduled run is waiting for you/i.test(notice))
		return {
			kind: 'busy',
			text: 'This scheduled run is waiting for you. Answer it on its card here or on the Scheduled page.',
			actions: [],
		}
	if (/recorded human decision|recorded decision/i.test(notice))
		return {
			kind: 'busy',
			text: 'This reply is waiting for a decision before it can go on.',
			actions: [],
		}
	// Every other refusal is about usage Namzu cannot account for; the way on is the same.
	const unknown = /unresolved token usage|actual provider usage receipt/i.test(notice)
	if (/allowance is exhausted/i.test(notice))
		return {
			kind: 'cannot-repeat',
			text: 'This reply used up everything it was allowed, so Namzu can’t repeat it. Continue without this reply to put your message back in the message box and keep working here.',
			actions: ['continue'],
		}
	if (unknown)
		return {
			kind: 'cannot-repeat',
			text: 'Namzu can’t repeat this reply, because this conversation has a limit and it can’t tell how much the provider counted before it stopped. Continue without this reply to put your message back in the message box and keep working here.',
			actions: ['continue'],
		}
	return {
		kind: 'cannot-repeat',
		text: 'Namzu can’t repeat this reply. Continue without this reply to put your message back in the message box and keep working here.',
		actions: ['continue'],
	}
}

/**
 * A failure said for a message nothing saved, or with no retry to offer: the claim that the message
 * is saved and the instruction to try again go, because nothing stands behind either. Details stay.
 */
export function withoutSavedClaim(failure: FriendlyFailure): FriendlyFailure {
	const text = failure.text
		.replace(/\s*Your message is saved\.?/i, '')
		.replace(/\s*Try again(?: in a moment)?\.?\s*$/i, '')
		.trim()
	return {
		...failure,
		text: text || 'Your message wasn’t sent. Send it again.',
		actions: failure.actions.filter((action) => action !== 'try-again'),
	}
}

/**
 * What a stopped reply shows when it has both a cause and a refusal to repeat it. They are one
 * event, so they are one message: what happened, then the one way on. The cause's own next step
 * ("Try again", "Your message is saved") is dropped because repeating is refused, and its Details
 * stay. A refusal that is only "still finishing" or "waiting" is not a second cause and stays alone.
 */
export function combineStopped(
	cause: FriendlyFailure | undefined,
	blocked: FriendlyFailure | undefined,
): FriendlyFailure[] {
	if (!cause) return blocked ? [blocked] : []
	if (!blocked) return [cause]
	if (blocked.kind !== 'cannot-repeat') return [blocked]
	const what = cause.text
		.replace(/\s*Your message is saved\.?/i, '')
		.replace(/\s*Try again\.?\s*$/i, '')
		.replace(/,?\s*then send again\.?\s*$/i, '.')
		.trim()
	const actions: FailureAction[] = cause.actions.filter((action) => action !== 'try-again')
	for (const action of blocked.actions) if (!actions.includes(action)) actions.push(action)
	return [
		{
			kind: cause.kind,
			text:
				cause.kind === 'connection' || cause.kind === 'timeout'
					? `${what} ${blocked.text}`
					: `${what} Namzu can’t repeat this reply, so continue without it to put your message back in the message box.`,
			actions,
			...(cause.account ? { account: cause.account } : {}),
			...(cause.details ? { details: cause.details } : {}),
		},
	]
}

/** Seconds left in a provider's requested wait, rounded up so it never reads 0 while time remains. */
export function waitSeconds(wait: { at: number; delayMs: number }, now: number): number {
	return Math.max(0, Math.ceil((wait.at + wait.delayMs - now) / 1000))
}

/** Which repeat this is, "retry 2 of 3", when the wait carries the count; the first call is not one. */
function retryCount(wait: { attempt?: number; maxRetries?: number }): string | undefined {
	const { attempt, maxRetries } = wait
	if (!attempt || !maxRetries || attempt < 1 || maxRetries < 1) return undefined
	return `retry ${Math.min(attempt, maxRetries)} of ${maxRetries}`
}

/**
 * The line shown while the provider makes Namzu wait, so a long pause never reads as a hang. It
 * names the provider and why, then which retry is next and when; the time changes every second, so
 * it is drawn but not announced each time (see `providerWaitAnnouncement`).
 */
export function providerWaitText(
	wait: {
		at: number
		delayMs: number
		throttled: boolean
		attempt?: number
		maxRetries?: number
		waiting?: 'connection'
	},
	now: number,
	name: string,
): string {
	// With no network there is no try to count and nothing to say about the provider.
	if (wait.waiting) return WAITING_FOR_NETWORK
	const seconds = waitSeconds(wait, now)
	const when = seconds > 0 ? `in ${seconds}s` : 'now'
	// One piece that wraps whole: the time never stands apart from the try it belongs to.
	const next = `${retryCount(wait) ?? 'retrying'} ${when}`.replaceAll(' ', '\u00a0')
	return `${wait.throttled ? `${name} is busy` : `No answer from ${name}`} · ${next}`
}

/** What a screen reader hears about the wait: it never changes with the countdown, so it is said once. */
export function providerWaitAnnouncement(
	wait: { throttled: boolean; attempt?: number; maxRetries?: number; waiting?: 'connection' },
	name: string,
): string {
	if (wait.waiting) return `${WAITING_FOR_NETWORK}.`
	const count = retryCount(wait)
	const head = wait.throttled
		? `Waiting for ${name} to accept more requests.`
		: `Couldn’t get an answer from ${name}.`
	return `${head} Retrying soon${count ? ` (${count})` : ''}.`
}

/** The one line shown when the connection to Namzu dropped, for as long as it is true. */
export function lostConnectionText(project: { reconnecting?: boolean }): string {
	return project.reconnecting
		? 'Namzu lost its connection. Reconnecting…'
		: 'Namzu couldn’t reconnect. Your conversation is safe. Choose Reconnect to try again.'
}

/**
 * An external engine that would not start, in words a person can act on. The engine's
 * own message is about a pipe or a protocol; the cause a person can fix is that it is not
 * installed, not signed in, or not working.
 */
export function describeEngineFailure(raw: string, engineName: string): string | undefined {
	if (
		/engine connection closed|engine (?:process )?(?:exited|stopped)|app-server|spawn .*ENOENT|command not found|not (?:found|installed)|did not answer|connection closed/i.test(
			raw,
		)
	)
		return `${engineName} could not start. Check that it is installed on this computer and that you are signed in to it, then choose Retry setup.`
	return undefined
}
