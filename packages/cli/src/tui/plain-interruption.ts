export { debugRequested } from '../debug-requested.js'
import { isImageInputRefusalMessage } from '@namzu/sdk'
import { conversationInUseSentence } from './conversation-in-use.js'
import { DECLINED_AND_NORMAL, REFUSED_NEXT } from './model-refusal.js'
import { formatSpan, localEndpoint, productName } from './person-terms.js'
import { terminalDisplayText } from './terminal-display.js'
import {
	type Interruption,
	NOT_ASKED_AGAIN,
	describeTurnInterruption,
	detailLabel,
	retryAfterMs,
} from './turn-interruption.js'

/**
 * What the terminal app tells a person when a reply fails or pauses.
 *
 * One plain sentence plus one next step, the provider by its product name,
 * and at most one line carrying the provider's own message when that adds
 * information. No catalog ids, no checkpoint ids, no HTTP status lines, no raw
 * JSON, no config-key names. `describeTurnInterruption` keeps the structured
 * form for `--json`, `exec`, scheduled runs and the ACP host; this module is
 * only for the interactive screen.
 */

export type InterruptionKind =
	| 'auth'
	| 'permission'
	| 'rate_limit'
	| 'usage_limit'
	| 'credits'
	| 'no_endpoints'
	| 'server'
	| 'network'
	| 'model_not_found'
	| 'context'
	| 'content'
	| 'bad_request'
	| 'stale_history'
	| 'unknown'

/** Which of the plain-language cases an interruption is, from facts the event carries. */
export function classifyInterruption(event: Interruption): InterruptionKind {
	const id = event.explanation?.id ?? ''
	// The three kinds OpenRouter-style routers add are read first: their codes
	// map onto older ones (spent allowance, unknown model, content filter) whose
	// words would name the wrong remedy.
	switch (event.providerError?.kind) {
		case 'credits':
			return 'credits'
		case 'no_endpoints':
			return 'no_endpoints'
		case 'moderation':
			return 'content'
	}
	if (isSpentAllowance(event)) return 'usage_limit'
	if (event.failure?.code === 'stale_cached_history') return 'stale_history'
	if (id === 'provider.permission') return 'permission'
	if (id === 'provider.auth') return 'auth'
	if (id.startsWith('provider.rate_limit')) return 'rate_limit'
	if (id === 'provider.unavailable') return 'server'
	if (id === 'provider.network') return 'network'
	if (id === 'provider.model_not_found') return 'model_not_found'
	if (id === 'provider.context_overflow') return 'context'
	if (id === 'provider.content_filter') return 'content'
	switch (event.providerError?.kind) {
		case 'auth':
			return 'auth'
		case 'throttle':
			return 'rate_limit'
		case 'server':
			return 'server'
		case 'network':
			return 'network'
		case 'context_overflow':
			return 'context'
		case 'bad_request':
			return 'bad_request'
		default:
			return 'unknown'
	}
}

/** The provider says this account has used up its allowance, not that it is busy for a moment. */
export function isSpentAllowance(event: Interruption): boolean {
	if (event.explanation?.id === 'provider.usage_limit') return true
	if (event.failure?.code === 'usage_limit') return true
	const code = event.providerError?.providerCode?.toLowerCase()
	return (
		code === 'usage_limit' ||
		code === 'insufficient_quota' ||
		code === 'usage_limit_reached' ||
		code === 'usage_limit_exceeded' ||
		code === 'billing_error'
	)
}

const ID_LIKE =
	/\b(?:req|request|resp|msg|org|proj)[_-][A-Za-z0-9]{6,}\b|\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{12,}\b/gi

/** The human sentence inside a vendor body, or nothing when there is none. */
export function cleanVendorMessage(value: string | undefined): string | undefined {
	if (!value) return undefined
	let text = terminalDisplayText(value)
	// Pull the message out of a JSON body instead of printing the body.
	const open = text.indexOf('{')
	if (open >= 0) {
		const close = text.lastIndexOf('}')
		let extracted: string | undefined
		try {
			const parsed: unknown = JSON.parse(text.slice(open, close + 1))
			extracted = jsonMessage(parsed)
		} catch {
			extracted = undefined
		}
		text = extracted ?? `${text.slice(0, open)} ${text.slice(close + 1)}`
	}
	text = text
		.replace(/<[^>]*>/g, ' ')
		.replace(ID_LIKE, '')
		.replace(/^\s*(?:\w[\w.-]*\s*)?\(?HTTP\s*\d{3}\)?\s*[—–:-]*\s*/i, '')
		.replace(/^\s*\d{3}\b\s*[—–:/-]*\s*/, '')
		.replace(/^\s*(?:[A-Za-z]*Error):\s*/, '')
		.replace(/^\s*[A-Za-z]+Provider:\s*/, '')
		.replace(/\s+/g, ' ')
		.trim()
	// A leftover that is only a status word or punctuation says nothing.
	if (text.length < 4 || !/[a-z]{3}/i.test(text)) return undefined
	return text.length > 160 ? `${text.slice(0, 159)}…` : text
}

function jsonMessage(value: unknown): string | undefined {
	if (!value || typeof value !== 'object') return undefined
	const record = value as Record<string, unknown>
	if (typeof record.message === 'string') return record.message
	return jsonMessage(record.error) ?? undefined
}

function sameIdea(a: string, b: string): boolean {
	const norm = (s: string) =>
		s
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, ' ')
			.trim()
	const x = norm(a)
	const y = norm(b)
	return x.length === 0 || y.length === 0 || x === y || x.includes(y) || y.includes(x)
}

function providerIdOf(event: Interruption): string | undefined {
	const id = event.providerError?.providerId ?? event.failure?.details?.providerId
	return typeof id === 'string' ? id : undefined
}

function providerOf(event: Interruption): string | undefined {
	return productName(providerIdOf(event))
}

function statusOf(event: Interruption): number | undefined {
	const status = event.failure?.details?.status
	return typeof status === 'number' ? status : undefined
}

function modelOf(event: Interruption): string | undefined {
	const raw = [event.kind === 'paused' ? event.reason : event.message]
		.join(' ')
		.match(/\bmodel\b[^A-Za-z0-9]{0,4}([A-Za-z0-9][\w./:-]{1,60})/)
	return raw?.[1]
}

interface Copy {
	/** The sentence that says what happened. */
	readonly what: string
	/** What to do about it. */
	readonly next: string
}

/** The failure is a certificate that does not check out, which no number of tries mends. */
function refusedCertificate(event: Interruption): boolean {
	return /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|HOSTNAME_MISMATCH/.test(
		event.providerError?.providerCode ?? '',
	)
}

/**
 * A pause that passes by itself: the provider could not be reached or had
 * trouble on its side, and nothing about the failure says another try meets
 * the same refusal. A refused certificate is not one of these, and neither is
 * a reply the service had already run a tool in: only the person sends it again.
 */
export function isSelfMending(event: Interruption): boolean {
	if (event.providerError?.replayRisk === 'hosted_tool') return false
	const kind = classifyInterruption(event)
	return (kind === 'network' || kind === 'server') && !refusedCertificate(event)
}

/** What the reply ran under: a sign-in, a key, or the key a helper command printed. */
export type CredentialKind = 'sign-in' | 'key' | 'helper'

/** A 401, in the words of what was refused and with the one action that replaces it. */
function refusedCredential(
	name: string,
	providerId: string | undefined,
	credential: CredentialKind | undefined,
): Copy {
	// This route has no key: it only signs in.
	const kind = credential ?? (providerId === 'codex' ? 'sign-in' : 'key')
	if (kind === 'helper') {
		return {
			what: `${name} did not accept the key from your apiKeyHelper.`,
			next: 'Check what that command prints, then send again.',
		}
	}
	if (kind === 'key') {
		return {
			what: `${name} did not accept your API key.`,
			next: 'Run /model, press p, then k to enter a new one.',
		}
	}
	if (providerId === 'anthropic' || providerId === 'codex') {
		return {
			what: `${providerId === 'anthropic' ? 'Claude' : 'ChatGPT'} did not accept your sign-in.`,
			next: 'Run /login to sign in again.',
		}
	}
	return {
		what: `${name} did not accept your sign-in.`,
		next:
			providerId === 'm365copilot'
				? 'Run namzu auth login m365 in a shell to sign in again.'
				: 'Sign in again with the program that made it, or pick another provider with /model.',
	}
}

function copyFor(
	kind: InterruptionKind,
	name: string,
	event: Interruption,
	modelId: string | undefined,
	localAt?: string,
	credential?: CredentialKind,
): Copy {
	// The same name where it does not open the sentence.
	const service = name === 'The provider' ? 'the provider' : name
	switch (kind) {
		case 'auth':
			return refusedCredential(name, providerIdOf(event), credential)
		case 'permission':
			return {
				what: `${name} does not allow this account to use that model.`,
				next: 'Pick another model with /model.',
			}
		case 'rate_limit': {
			const wait = retryAfterMs(event)
			return {
				what: `${name} is limiting requests right now.`,
				next:
					wait === undefined
						? 'Wait a moment, then send again.'
						: `Try again in about ${formatSpan(wait)}.`,
			}
		}
		case 'usage_limit':
			return {
				what: `${name} has used up this account's allowance.`,
				next: 'Switch to another account with /auth, or pick another model with /model.',
			}
		case 'credits':
			return {
				what: `${name} says this account has no credit left.`,
				next: 'Add credit on the provider site, then send again, or pick another model with /model.',
			}
		case 'no_endpoints':
			return {
				what: `${name} has no host that can serve ${modelId ?? 'that model'} right now.`,
				next: 'Pick another model with /model, or try again later.',
			}
		case 'server':
			return {
				what: `${name} is having problems on its side.`,
				next: 'Try again in a minute.',
			}
		case 'network':
			// Connected, then silent too long: nothing was unreachable.
			if (event.providerError?.providerCode === 'stream_stalled') {
				return {
					what: `No data arrived from ${service} in time, so the reply did not finish.`,
					next: localAt
						? 'Check that it is still running, then try again.'
						: 'Check your internet connection, then try again.',
				}
			}
			// The server answered, but its certificate does not check out: the
			// connection is fine, and trying again meets the same refusal.
			if (refusedCertificate(event)) {
				return {
					what: `Namzu could not verify the security certificate of ${service}.`,
					next: 'Check the date on this computer and any proxy or custom certificate settings, then try again.',
				}
			}
			// Part of the reply arrived, so the service was reached: the line broke under it.
			if (event.providerError?.textShown || event.providerError?.replayRisk === 'shown_text') {
				return {
					what: `The connection to ${service} was lost, so the reply did not finish.`,
					next: localAt
						? 'Check that it is still running, then try again.'
						: 'Check your internet connection, then try again.',
				}
			}
			return localAt
				? {
						what: `Namzu could not reach ${service} at ${localAt}.`,
						next: 'Start it, then try again.',
					}
				: {
						what: `Namzu could not reach ${service}.`,
						next: 'Check your internet connection, then try again.',
					}
		case 'model_not_found':
			return {
				what: modelId
					? `${name} has no model called ${modelId}.`
					: `${name} does not know that model.`,
				next: 'Run /model to pick another.',
			}
		case 'context':
			return {
				what: 'This conversation is too long for the model, and Namzu could not shorten it enough.',
				next: 'Try again, or pick a model with more room with /model.',
			}
		case 'content':
			return {
				what: `${modelId ?? name} ${DECLINED_AND_NORMAL}`,
				next: REFUSED_NEXT,
			}
		case 'bad_request':
			// Resending the same request fails the same way, and the conversation is
			// kept, so the next step is something that changes the request.
			return isImageInputRefusalMessage(event.providerError?.detail)
				? {
						what: `${name} could not read an image in this conversation.`,
						next: 'Pick a model that can read images with /model.',
					}
				: {
						what: `${name} could not process this message.`,
						next: 'Change the message and send it again, or pick another model with /model.',
					}
		case 'stale_history':
			return {
				what: 'This screen was out of step with the saved conversation.',
				next: 'Send your message again.',
			}
		case 'unknown':
			return {
				what: 'This reply stopped because of a problem.',
				next: 'Send your message again, or run with --debug to see details.',
			}
	}
}

/** What every pause ends with: one way on, one way out. */
export const PAUSE_ACTIONS = 'Press Enter to continue, or Esc to stop.'

/** What a pause that mends itself ends with: Enter does not wait for the next try. */
export const AUTO_PAUSE_ACTIONS = 'Press Enter to try now, or Esc to stop.'

/**
 * The one wording of a pause: `Paused. <what you need to do>. Press Enter to
 * continue, or Esc to stop.` `what` may be a sentence or a clause; its closing
 * punctuation is normalised.
 */
export function pauseSentence(what: string): string {
	const body = what.trim().replace(/[.:;,\s]+$/u, '')
	return body.length === 0 ? `Paused. ${PAUSE_ACTIONS}` : `Paused. ${body}. ${PAUSE_ACTIONS}`
}

/**
 * The pause for a connection that would not hold: what happened, that Namzu
 * keeps trying by itself, and the two things a person can do.
 */
function selfMendingPause(what: string): string {
	const body = what.trim().replace(/[.:;,\s]+$/u, '')
	return `Paused. ${body}. Namzu tries again on its own. ${AUTO_PAUSE_ACTIONS}`
}

const SAYS_IT_ALL: ReadonlySet<InterruptionKind> = new Set([
	'auth',
	'model_not_found',
	'server',
	'network',
])

const GUIDANCE =
	/\b(select|use|run|check|try|set|pick|choose|remove|enable|press|wait|add|switch)\b/i

function capitalise(text: string): string {
	return text.charAt(0).toUpperCase() + text.slice(1)
}

/** The same sentence without its closing period, so a prefix can join it. */
function stem(sentence: string): string {
	return sentence.replace(/\.$/, '')
}

export interface PlainInterruptionOptions {
	/** Append the structured detail too (`NAMZU_DEBUG=1`, `--debug`). */
	readonly debug?: boolean
	/** The model the person chose, for "no model called ..." (the event does not name it reliably). */
	readonly model?: string
	/** The provider's configured base URL, so a local server is named as one. */
	readonly baseUrl?: string
	/** What the conversation's own provider authenticates with; another provider's is not known. */
	readonly credential?: { readonly providerId: string; readonly kind: CredentialKind }
	/**
	 * Where the person answers a paused reply: `keys` (default) is the
	 * terminal, where Enter continues and a typed message answers it;
	 * `command` is a surface without those keys (plain output, a scheduled
	 * run), which points to `/resume`.
	 */
	readonly answer?: 'keys' | 'command'
	/** A paused reply goes on by itself at this time, as the screen writes it. */
	readonly continuesAt?: string
	/** A usage limit came back again and again, so the reply no longer goes on by itself. */
	readonly stoppedContinuing?: boolean
}

/**
 * Person-facing text for a failed or paused reply.
 *
 * A failure is `<what happened> <next step>` plus, when the provider said
 * something that adds information, one `<Provider> said: ...` line. A pause reads
 * `Paused. <what happened>. Press Enter to continue, or Esc to stop.`
 */
export function describePlainInterruption(
	event: Interruption,
	options: PlainInterruptionOptions = {},
): string {
	if (event.kind === 'paused' && event.handoff) {
		const one = (text: string, max: number): string => {
			const flat = terminalDisplayText(text).replace(/\s+/g, ' ').trim()
			return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`
		}
		const rows = [pauseSentence(one(event.handoff.reason, 480))]
		for (const [key, value] of Object.entries(event.handoff.detail ?? {})) {
			rows.push(`${detailLabel(one(key, 60))}: ${one(value, 240)}`)
		}
		return rows.join('\n')
	}
	if (event.kind === 'error' && event.turnInProgress) {
		// The conversation still holds an open turn. In words, never its id.
		switch (event.turnInProgress.state) {
			case 'running':
				// A reply of another window cannot be stopped from here; say whose it is
				// and when the conversation is free again.
				if (event.turnInProgress.freeInMinutes !== undefined) {
					return conversationInUseSentence(event.turnInProgress.freeInMinutes)
				}
				return 'A reply is still running in this conversation. Wait for it to finish, or press Esc to stop it.'
			case 'paused':
				return options.answer === 'command'
					? 'The last reply is paused and waiting for you. Run /resume to continue it, or /abandon to close it and send your message.'
					: 'The last reply is paused and waiting for you. Press Enter to continue it, type a message to answer it, or run /abandon to close it.'
			case 'interrupted':
				return 'The last reply was cut off when Namzu closed. Run /resume to continue it, or /abandon to close it.'
		}
	}
	const kind = classifyInterruption(event)
	const name = providerOf(event) ?? 'The provider'
	const copy = copyFor(
		kind,
		name,
		event,
		kind === 'model_not_found' ? (options.model ?? modelOf(event)) : undefined,
		kind === 'network' ? localEndpoint(providerIdOf(event), options.baseUrl) : undefined,
		options.credential?.providerId === providerIdOf(event) ? options.credential?.kind : undefined,
	)
	const rawReason = event.kind === 'paused' ? event.reason : event.message
	// The provider's own sentence: its detail field, or a message inside a JSON
	// body in the raw reason. A raw reason with no body is only our own wrapper.
	const vendor =
		cleanVendorMessage(event.providerError?.detail) ??
		(rawReason.includes('{') || kind === 'unknown' ? cleanVendorMessage(rawReason) : undefined)
	const informative =
		vendor !== undefined &&
		!sameIdea(vendor, copy.what) &&
		!sameIdea(vendor, copy.next) &&
		// Unknown failures have no sentence of their own: the cleaned message is the sentence.
		kind !== 'unknown' &&
		// For these the headline already says all there is; the vendor text is its echo.
		!SAYS_IT_ALL.has(kind)
	const rows: string[] = []
	if (event.kind === 'paused') {
		const what = kind === 'unknown' && vendor ? `${capitalise(stem(vendor))}.` : copy.what
		const wait = kind === 'rate_limit' ? retryAfterMs(event) : undefined
		rows.push(
			options.continuesAt !== undefined
				? `Paused. ${stem(what)}. Namzu continues at ${options.continuesAt}. ${AUTO_PAUSE_ACTIONS}`
				: options.stoppedContinuing
					? pauseSentence(
							`${stem(what)}. The limit came back again and again, so Namzu no longer continues on its own`,
						)
					: isSelfMending(event)
						? selfMendingPause(what)
						: pauseSentence(
								[
									wait === undefined ? stem(what) : `${stem(what)}. Wait about ${formatSpan(wait)}`,
									...(event.providerError?.replayRisk === 'hosted_tool' ? [NOT_ASKED_AGAIN] : []),
								].join('. '),
							),
		)
	} else if (kind === 'unknown' && vendor) {
		// The failure's own sentence. It already says what to do when it names an
		// action (for example "Select 'x' instead"); otherwise add the generic step.
		const sentence = `${capitalise(stem(vendor))}.`
		rows.push(GUIDANCE.test(vendor) ? sentence : `${sentence} ${copy.next}`)
	} else {
		rows.push(`${copy.what} ${copy.next}`)
	}
	if (informative && vendor) rows.push(`${name} said: ${vendor}`)
	if (options.debug) rows.push('', describeTurnInterruption(event))
	return rows.join('\n')
}

/**
 * What the working row says while the kernel waits to ask the provider again:
 * the sentence for the failure, and the clock it counts down to.
 *
 * The first two failures of a plain server fault read only "The request
 * failed"; the specific sentence appears from the third try on, or at once
 * when the cause is already plain (no connection, or a limit).
 */
export interface ProviderWaitNotice {
	readonly what: string
	/**
	 * Wall-clock time the next try starts. The three retry fields are absent on a
	 * notice that is not a retry (a hook's own status line): it has no clock.
	 */
	readonly retryAt?: number
	readonly attempt?: number
	readonly maxRetries?: number
	/** There is no connection: the row is in the waiting colour and counts no attempts. */
	readonly offline?: true
	/** With {@link offline}: what the row says once the next try has begun. */
	readonly trying?: string
}

export function describeProviderWait(
	event: {
		readonly delayMs: number
		readonly attempt: number
		readonly maxRetries: number
		readonly code: string
		readonly status?: number
		/** The attempt was ended because the service stopped sending data. */
		readonly stalled?: boolean
		/** Nothing left this computer; the turn waits for a connection. */
		readonly waiting?: 'connection'
	},
	providerId?: string,
	baseUrl?: string,
	now: number = Date.now(),
): ProviderWaitNotice {
	const name = productName(providerId) ?? 'The provider'
	// The same name where it does not open the sentence.
	const service = productName(providerId) ?? 'the provider'
	const localAt = localEndpoint(providerId, baseUrl)
	if (event.waiting) {
		return {
			what: `Cannot reach ${service}${localAt ? ` at ${localAt}` : ''}`,
			retryAt: now + event.delayMs,
			offline: true,
			// A try under way may have reached the service already, which only its answer
			// would say: the row no longer claims that it cannot be reached.
			trying: `Trying ${service} again`,
		}
	}
	const limited = event.code === 'rate_limit' || event.status === 429
	const offline = event.code === 'network' || event.code === 'timeout'
	const plain = limited || offline || event.attempt >= Math.min(3, event.maxRetries)
	const what = event.stalled
		? `No data arrived from ${service} in time.`
		: !plain
			? 'The request failed.'
			: limited
				? `${name} is limiting requests.`
				: offline
					? `Namzu could not reach ${service}${localAt ? ` at ${localAt}` : ''}.`
					: `${name} is having problems on its side.`
	return {
		what,
		retryAt: now + event.delayMs,
		attempt: event.attempt,
		maxRetries: event.maxRetries,
	}
}

/**
 * The dim half of the row, recomputed against the clock: `Retrying in 5s ·
 * attempt 2/10`, and `Trying again · attempt 2/10` once the wait is over.
 */
export function describeProviderWaitClock(notice: ProviderWaitNotice, now: number): string {
	if (notice.retryAt === undefined) return ''
	const left = Math.max(0, Math.ceil((notice.retryAt - now) / 1000)) * 1000
	if (notice.offline) {
		return left === 0 ? 'esc to stop' : `next try in ${formatSpan(left)} · esc to stop`
	}
	const attempt = `attempt ${notice.attempt}/${notice.maxRetries}`
	return left === 0 ? `Trying again · ${attempt}` : `Retrying in ${formatSpan(left)} · ${attempt}`
}
