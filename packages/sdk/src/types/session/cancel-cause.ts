/**
 * Why a turn stopped, when it stopped because somebody stopped it.
 *
 * `stopReason: 'cancelled'` says the turn was cancelled and nothing more,
 * and the four cases behind it want four different responses. An operator
 * pressing cancel is not a defect. A parent abandoning its children is a
 * fact about the parent, and looking for the child's problem wastes the
 * reader's time. A budget stop is a configuration question. A hook's
 * refusal is a policy one.
 *
 * The gap was not that the information was thrown away — it was never
 * carried. `AbstractAgent.cancel()` aborted with no argument at all, and
 * `AgentManager` aborted a child with the bare string `'canceled'`, which
 * `abortReasonText` deliberately renders as no reason (it would otherwise
 * print "was cancelled: canceled"). So both paths arrived at the turn loop
 * indistinguishable.
 */
export type CancelCause = 'user' | 'parent' | 'budget' | 'hook'

/**
 * The abort reason a cancellation carries.
 *
 * An `Error` subclass rather than a bare value, because `AbortController`
 * reasons cross package boundaries and a plain object gives a reader
 * nothing in a stack trace. `name` is checked rather than `instanceof`,
 * the answer this codebase already settled on for provider errors: two
 * copies of a package defeat `instanceof` and nothing announces it.
 */
export class TurnCancelled extends Error {
	override readonly name = 'TurnCancelled'

	/**
	 * Named `cancelCause`, not `cause`. `Error.cause` already exists and
	 * means "the error this one wrapped", so reusing it would put two
	 * unrelated meanings on one property name and silently change what
	 * anything reading `err.cause` gets.
	 */
	readonly cancelCause: CancelCause

	/**
	 * The turn ends but what it was running does not: a command in the
	 * foreground moves to a background job where the host has a job registry.
	 * For a stop that is not the person's Stop, such as making way for a
	 * message of theirs that is waiting.
	 */
	readonly keepCommands?: true

	constructor(cancelCause: CancelCause, options?: { readonly keepCommands?: boolean }) {
		super(`turn cancelled by ${cancelCause}`)
		this.cancelCause = cancelCause
		if (options?.keepCommands === true) this.keepCommands = true
	}
}

/**
 * Whether an abort reason asks for running commands to carry on. Read off the
 * reason itself, so a host can put it on a reason that names no cause.
 */
export function keepsCommands(reason: unknown): boolean {
	return reason instanceof Error && (reason as { keepCommands?: unknown }).keepCommands === true
}

/**
 * Whether the person stopped the turn. A reason with the cause `user` says so,
 * and so does one marked `byPerson`: a client's stop over a protocol, which
 * names no cause because the cause also changes what becomes of a running
 * command.
 */
export function stoppedByPerson(reason: unknown): boolean {
	return (
		cancelCauseOf(reason) === 'user' ||
		(reason instanceof Error && (reason as { byPerson?: unknown }).byPerson === true)
	)
}

/**
 * The cause an abort reason carries, or `undefined` for one that carries
 * none.
 *
 * `undefined` is a real answer and not a fallback. A cancellation whose
 * origin nobody recorded is not a user cancellation, and substituting
 * `'user'` would put a confident wrong value where an honest absence
 * belongs.
 */
export function cancelCauseOf(reason: unknown): CancelCause | undefined {
	if (reason instanceof Error && reason.name === 'TurnCancelled') {
		return (reason as TurnCancelled).cancelCause
	}
	return undefined
}
