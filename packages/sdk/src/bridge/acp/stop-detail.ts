import type { AcpStopDetail } from '../../types/acp/index.js'
import type { PlatformError } from '../../types/common/index.js'
import { isNamzuError, toPlatformError } from '../../types/errors/index.js'
import type { ProviderErrorInfo } from '../../types/provider/error.js'
import type { SessionEvent } from '../../types/session/events.js'
import { toAcpStopReason } from './update.js'

/**
 * Why a reply ended with a failure, as code words a client can keep in a log.
 *
 * Every value here comes from a classification the runtime already made. No
 * message, provider detail, URL or other free text is read or carried.
 */

/** Kinds the portable provider code folds into a coarser one. */
const OWN_KINDS: ReadonlySet<string> = new Set(['credits', 'moderation', 'no_endpoints'])

const CODE_WORD = /^[a-z][a-z0-9_]{0,39}$/

interface FailureSource {
	readonly failure?: PlatformError
	readonly providerError?: ProviderErrorInfo
}

function detailOf(source: FailureSource, otherwise = 'unknown'): Omit<AcpStopDetail, 'retries'> {
	const { failure, providerError } = source
	const details = failure?.code === 'provider_error' ? failure.details : undefined
	const kind = providerError?.kind
	const portable = details?.providerCode
	const code = [
		kind && OWN_KINDS.has(kind) ? kind : undefined,
		portable === 'unknown' ? undefined : portable,
		kind,
		failure?.code === 'unknown' || failure?.code === 'provider_error' ? undefined : failure?.code,
	].find((word): word is string => typeof word === 'string' && CODE_WORD.test(word))
	const status = providerError?.status ?? details?.status
	return {
		code: code ?? otherwise,
		...(typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599
			? { status }
			: {}),
	}
}

/**
 * The detail a terminal event carries: a failed turn, a pause that a failure
 * caused, or a completed turn whose stop reason counts as an error.
 * `undefined` for every other event, including a pause that waits on a person.
 */
export function stopDetailOfEvent(event: SessionEvent): Omit<AcpStopDetail, 'retries'> | undefined {
	switch (event.type) {
		case 'turn_failed':
			return detailOf(event)
		case 'turn_paused':
			return event.failure || event.providerError ? detailOf(event) : undefined
		case 'turn_completed':
			return event.stopReason !== undefined && toAcpStopReason(event.stopReason) === 'error'
				? detailOf({}, CODE_WORD.test(event.stopReason) ? event.stopReason : 'unknown')
				: undefined
		default:
			return undefined
	}
}

/**
 * The detail of a thrown failure that no terminal event described. Only an
 * error that already carries a classification has one.
 */
export function stopDetailOfError(error: unknown): Omit<AcpStopDetail, 'retries'> | undefined {
	if (!error || typeof error !== 'object') return undefined
	const carried = error as FailureSource
	if (carried.failure || carried.providerError) return detailOf(carried)
	if (isNamzuError(error) || (error as Error).name === 'ProviderRequestError')
		return detailOf({ failure: toPlatformError(error) })
	return undefined
}
