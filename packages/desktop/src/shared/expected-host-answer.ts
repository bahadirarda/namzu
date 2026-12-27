/**
 * An expected condition the person is told in words: a conversation that moved or changed, a tab
 * that is not open here, a project that is not trusted yet, a window that is closing. It is not a
 * fault, so it must not reach Electron's handler-error log.
 *
 * The main process throws `ExpectedHostAnswer`; the handler wrapper returns it as an envelope
 * instead of rejecting; the preload turns the envelope back into an ordinary `Error` with the same
 * message, so the renderer code and the person's words do not change. Real faults still reject.
 */
const MARK = '__namzuExpectedHostAnswer'

/** A removal of an archived conversation found it restored; a list of removals names those. */
export const NOT_ARCHIVED_ANSWER = 'This conversation is no longer archived.'

export class ExpectedHostAnswer extends Error {
	override readonly name = 'ExpectedHostAnswer'
}

/** A lasting choice that could not be written down: the question it answered still waits. */
export class ChoiceNotSaved extends ExpectedHostAnswer {}

/** Why this app sent nothing: the person is typing in the bar, the shared screen is another one now,
 * Full access ended, or the engine refused it before sending. */
export type LiveNotSentReason = 'typing' | 'screen' | 'grant' | 'unavailable'

/**
 * A live input the host refused before it asked the engine for anything: nothing was written, so
 * nothing can have gone out. Only the checks that run before the request is written throw it. Any
 * other failure of a live input, a lost connection among them, may come after the input went out.
 */
export class LiveInputNotSent extends ExpectedHostAnswer {
	constructor(
		message: string,
		readonly reason: LiveNotSentReason = 'unavailable',
	) {
		super(message)
	}
}

export interface ExpectedHostEnvelope {
	readonly [MARK]: true
	readonly message: string
}

/** The envelope a handler returns in place of rejecting with an expected condition. */
export function toExpectedEnvelope(error: ExpectedHostAnswer): ExpectedHostEnvelope {
	return { [MARK]: true, message: error.message }
}

export function isExpectedEnvelope(value: unknown): value is ExpectedHostEnvelope {
	return (
		typeof value === 'object' &&
		value !== null &&
		(value as Record<string, unknown>)[MARK] === true &&
		typeof (value as Record<string, unknown>).message === 'string'
	)
}

/** The renderer side: the same Error a rejected handler would have given. */
export function fromExpectedEnvelope(envelope: ExpectedHostEnvelope): Error {
	return new Error(envelope.message)
}

/**
 * Settles a handler's outcome for the wire: an expected condition becomes the envelope, so Electron
 * logs no handler error; anything else rejects as before and is logged as the fault it is.
 */
export function answerExpected<T>(outcome: Promise<T>): Promise<T | ExpectedHostEnvelope> {
	return outcome.catch((error: unknown) => {
		if (error instanceof ExpectedHostAnswer) return toExpectedEnvelope(error)
		throw error
	})
}
