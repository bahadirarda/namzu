import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import { ENGINE_CLOSED } from '../shared/plain-error.js'

/** In-process cancellation from an explicit owned transport close, never a wire failure. */
export class ExpectedRuntimeCloseError extends Error {
	override readonly name = 'ExpectedRuntimeCloseError'
	constructor() {
		super(ENGINE_CLOSED)
	}
}

/**
 * A request that was still in flight when the app began to quit is refused by the runtime layer
 * (its transport is closed, or the operator says it is closing). Nobody is left to read the refusal.
 */
export function isQuitRefusal(error: unknown): boolean {
	return (
		error instanceof ExpectedRuntimeCloseError ||
		(error instanceof Error && error.message === 'Namzu is closing.')
	)
}

/**
 * What the handler of a request refused that way, or cut off by a connection the app closed itself
 * (a restart, a pause), throws. An expected condition, so Electron prints no handler error. Never a
 * value in its place: the window reads an answer as the result it asked for, and a list it asked
 * for would be no list at all.
 */
export function refusalAnswer(quitting: boolean, error: unknown): unknown {
	if (quitting && isQuitRefusal(error)) return new ExpectedHostAnswer('Namzu is closing.')
	if (error instanceof ExpectedRuntimeCloseError) return new ExpectedHostAnswer(error.message)
	return error
}
