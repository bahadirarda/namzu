/**
 * What the chat service's answers mean, in plain sentences, and what Namzu does about each.
 *
 * Every failure here is `shouldRetry: false`: a retry can spend a counted message (the account's
 * allowance is small), and retrying a throttle extends it. The one exception is a failure before
 * the connection finished its handshake, where no message was sent (see {@link networkError}).
 * A message never carries an address, a token, a code or a response body.
 */

import { ProviderRequestError } from '@namzu/sdk'
import type { ProviderErrorKind } from '@namzu/sdk'

import type { TurnReading } from './frames.js'
import { type M365Model, M365_BASIC_MODEL, findM365Model } from './models.js'

export const M365_PROVIDER_ID = 'm365copilot'

const HOUR_MS = 60 * 60_000

export interface TurnEnd {
	readonly reading: TurnReading
	readonly result?: {
		readonly value?: string
		readonly errorCode?: string
		readonly message?: string
	}
	readonly turnState?: string
	/** The server's own count of this conversation's user messages. */
	readonly userMessages?: number
	/** The service answered the send with "Failed to invoke 'Chat'" (an unknown model). */
	readonly invokeFailed?: boolean
	readonly dailyTurnsRemaining?: number
}

/** What the driver remembers after a failure. */
export type ChatEffect =
	| { readonly kind: 'account-lull'; readonly untilMs: number }
	| { readonly kind: 'model-lull'; readonly untilMs: number }
	| { readonly kind: 'model-refused'; readonly family: string }
	| { readonly kind: 'model-hidden' }
	| { readonly kind: 'lean' }
	| { readonly kind: 'rollover' }
	| { readonly kind: 'none' }

export interface ChatFailure {
	readonly error: ProviderRequestError
	readonly effect: ChatEffect
}

function failure(
	kind: ProviderErrorKind,
	status: number,
	code: string,
	sentence: string,
	effect: ChatEffect,
): ChatFailure {
	return {
		error: new ProviderRequestError({
			kind,
			providerId: M365_PROVIDER_ID,
			providerCode: code,
			status,
			detail: sentence,
			shouldRetry: false,
		}),
		effect,
	}
}

/**
 * The models a licence refusal applies to together: all Claude models, all GPT-6 models, and
 * every other model on its own (a basic seat that is refused Claude still has the chat models).
 */
export function modelFamily(model: M365Model): string {
	if (model.id.startsWith('claude')) return 'claude'
	if (model.id.startsWith('gpt-6')) return 'gpt-6'
	return model.id
}

/** The next 00:00 UTC after `now`, in epoch milliseconds. */
export function nextMidnightUtc(now: number): number {
	const day = 24 * HOUR_MS
	return Math.floor(now / day) * day + day
}

/** The next Monday 00:00 UTC after `now`. */
function nextMondayUtc(now: number): number {
	const day = 24 * HOUR_MS
	const midnight = nextMidnightUtc(now)
	const weekday = new Date(midnight).getUTCDay()
	return midnight + ((8 - weekday) % 7) * day
}

export const THROTTLED_TEXT =
	'Microsoft is slowing this account down. Wait about an hour before sending more. Namzu will not retry on its own.'
export const DAILY_TEXT =
	'You have used today’s chat allowance on this Microsoft account. It resets at midnight UTC.'
export const NOT_SIGNED_IN_TEXT = 'You are not signed in to Microsoft 365 Copilot. Sign in first.'
export const UNREACHABLE_TEXT =
	'Could not reach Microsoft 365 Copilot. The service is not reachable from here, or it went quiet.'
export const DISENGAGED_TEXT =
	'Microsoft ended the reply without an answer. This often happens when too many tools are offered. Namzu will use fewer in a new conversation.'
export const EMPTY_TEXT =
	'Microsoft returned an empty reply. This is not retried because retries use up the account’s allowance.'
export const UNSERVED_TEXT =
	'Microsoft could not serve this model for this account. Pick another model.'
export const GONE_TEXT =
	'Microsoft does not offer this model any more. Pick another model from the list.'
export const FAILED_TEXT = 'Microsoft could not finish this reply.'
export const TOO_LONG_TEXT =
	'This conversation is too long for this model. Namzu will start a new one; compact it if this repeats.'
export const REFUSED_CONNECTION_TEXT =
	'Microsoft refused the connection. Namzu renewed the sign-in once and was refused again. Sign in again.'
export const LULL_TEXT = 'Microsoft asked Namzu to wait. Namzu is not sending anything until then.'

/** Local refusal while a lull lasts: no socket is opened. */
export function lullError(code: string, text: string): ProviderRequestError {
	const disengaged = code === 'm365_disengaged'
	const status = disengaged ? 422 : 429
	return new ProviderRequestError({
		kind: disengaged ? 'bad_request' : code === 'm365_throttled' ? 'throttle' : 'credits',
		providerId: M365_PROVIDER_ID,
		providerCode: code,
		status,
		detail: text,
		shouldRetry: false,
	})
}

/** The one failure the kernel may retry: nothing was sent. */
export function networkError(retryable = true, opened = true): ProviderRequestError {
	return new ProviderRequestError({
		kind: 'network',
		providerId: M365_PROVIDER_ID,
		providerCode: 'm365_unreachable',
		detail: UNREACHABLE_TEXT,
		// Once the message went out, a retry would send it again and spend a counted message.
		shouldRetry: retryable,
		// With no connection ever opened, nothing left this computer.
		...(retryable && !opened ? { neverSent: true } : {}),
	})
}

export function connectionRefusedError(): ProviderRequestError {
	return new ProviderRequestError({
		kind: 'auth',
		providerId: M365_PROVIDER_ID,
		providerCode: 'm365_connection_refused',
		status: 401,
		detail: REFUSED_CONNECTION_TEXT,
		shouldRetry: false,
	})
}

/** A sentence for a licence code, or undefined when the code is not one. */
function licenceFailure(code: string, model: M365Model): ChatFailure | undefined {
	const refused: ChatEffect = { kind: 'model-refused', family: modelFamily(model) }
	switch (code) {
		case 'InvalidCopilotLicense':
			return failure(
				'auth',
				403,
				'm365_no_licence',
				'This model needs a premium Microsoft 365 Copilot licence, which this account does not have.',
				refused,
			)
		case 'ClaudeUnavailableForLicense':
			return failure(
				'auth',
				403,
				'm365_no_claude',
				`Claude is not available with this account’s licence. Choose another model, such as ${findM365Model(M365_BASIC_MODEL)?.name ?? 'GPT-5.5 Quick'}.`,
				refused,
			)
		case 'PremiumModelUnavailableForLicense':
			return failure(
				'auth',
				403,
				'm365_premium_only',
				'This model requires a Premium Microsoft 365 Copilot licence.',
				refused,
			)
		default:
			return undefined
	}
}

/**
 * The failure a finished turn amounts to, or `undefined` when it was a real answer. Order matters:
 * the service's own named refusals come before the generic empty-reply case.
 */
export function classifyTurn(end: TurnEnd, model: M365Model, now: number): ChatFailure | undefined {
	if (end.invokeFailed)
		return failure('bad_request', 400, 'm365_model_gone', GONE_TEXT, { kind: 'model-hidden' })
	const value = end.result?.value ?? ''
	const code = end.result?.errorCode ?? ''
	const text = end.reading.text.trim()

	if (value === 'Throttled' || code === 'PerUserThrottled')
		return failure('throttle', 429, 'm365_throttled', THROTTLED_TEXT, {
			kind: 'account-lull',
			untilMs: now + HOUR_MS,
		})
	if (
		value === 'OutOfCredits' ||
		code === 'OutOfCredits' ||
		code === 'TotalTurnDailyQuotaExhausted'
	) {
		if (code === 'TotalTurnDailyQuotaExhausted')
			return failure('credits', 429, 'm365_daily_limit', DAILY_TEXT, {
				kind: 'account-lull',
				untilMs: nextMidnightUtc(now),
			})
		const message = (end.result?.message ?? '').toLowerCase()
		const weekly = message.includes('week')
		return failure(
			'credits',
			429,
			'm365_model_limit',
			weekly
				? 'The weekly allowance for this model is used up. It resets on Monday at midnight UTC. Pick another model until then.'
				: 'The daily allowance for this model is used up. It resets at midnight UTC. Pick another model until then.',
			{ kind: 'model-lull', untilMs: weekly ? nextMondayUtc(now) : nextMidnightUtc(now) },
		)
	}
	if (value === 'ForbiddenRequest' || Object.hasOwn(LICENCE_CODES, code)) {
		const found = licenceFailure(code, model)
		if (found) return found
		return failure(
			'auth',
			403,
			'm365_forbidden',
			'Microsoft refused this request for this account.',
			{ kind: 'none' },
		)
	}
	if (value === 'InvalidRequest' || code === 'InputTokenLimitExceeded')
		return failure('context_overflow', 400, 'm365_too_long', TOO_LONG_TEXT, { kind: 'rollover' })
	if (end.reading.disengaged && text === '')
		return failure('bad_request', 422, 'm365_disengaged', DISENGAGED_TEXT, { kind: 'lean' })
	if (end.reading.botConnection && text === '')
		return failure('server', 502, 'm365_not_served', UNSERVED_TEXT, { kind: 'model-hidden' })
	if (value === 'InternalError' && text === '')
		return failure('server', 502, 'm365_not_served', UNSERVED_TEXT, { kind: 'model-hidden' })
	if (end.turnState === 'Failed')
		return failure('server', 502, 'm365_turn_failed', FAILED_TEXT, { kind: 'none' })
	if (text === '') return failure('server', 502, 'm365_empty', EMPTY_TEXT, { kind: 'none' })
	return undefined
}

const LICENCE_CODES: Readonly<Record<string, true>> = {
	InvalidCopilotLicense: true,
	ClaudeUnavailableForLicense: true,
	PremiumModelUnavailableForLicense: true,
}

/** Whether a failure left the person able to carry on with a different model. */
export function isModelProblem(effect: ChatEffect): boolean {
	return (
		effect.kind === 'model-refused' ||
		effect.kind === 'model-lull' ||
		effect.kind === 'model-hidden'
	)
}
