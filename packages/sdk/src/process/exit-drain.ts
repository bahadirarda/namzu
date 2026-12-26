/**
 * A command is over when its own process has exited, not when its output
 * pipes close: a program it started and left running (`server &`) holds them
 * open for as long as it lives.
 *
 * What the command printed before it exited is in the pipes by then. These are
 * the two halves of taking it in and then letting the left program be.
 */

/**
 * How long after the exit what is already in the output is still taken in. One
 * fixed wait: output arriving during it does not start it again, so a program
 * that keeps printing cannot hold whoever is waiting.
 */
export const EXIT_OUTPUT_DRAIN_MS = 100

/**
 * Calls `settle` once, {@link EXIT_OUTPUT_DRAIN_MS} from now and after one more
 * pass of the event loop: a loop that was busy runs the timer before it has
 * read what was already waiting in a pipe. Returns the cancel.
 */
export function afterExitDrain(settle: () => void): () => void {
	let immediate: ReturnType<typeof setImmediate> | undefined
	const timer = setTimeout(() => {
		immediate = setImmediate(settle)
	}, EXIT_OUTPUT_DRAIN_MS)
	return () => {
		clearTimeout(timer)
		if (immediate !== undefined) clearImmediate(immediate)
	}
}

/** The few members of a pipe's read end used here; a test's stand-in may have fewer. */
interface ReadEnd {
	readonly readableEnded?: boolean
	on?(event: 'error', listener: () => void): unknown
	resume?(): unknown
	unref?(): unknown
}

/** Whether something still holds one of these pipes open. */
export function holdsOutput(...pipes: readonly unknown[]): boolean {
	return pipes.some((pipe) => {
		const end = pipe as ReadEnd | null | undefined
		return end !== null && end !== undefined && end.readableEnded !== true
	})
}

/**
 * For the `error` of a child whose call has settled. The child object lives as
 * long as the program holding its pipes, so what stays on it must not be a
 * closure of the call: that would keep the call's captured output alive too.
 */
export function ignoreError(): void {}

/**
 * Keep reading a pipe a left program still holds, so it is never stopped by a
 * full one, and neither keep what arrives nor keep this process alive for it.
 * The caller takes its own `data` listeners off, or has them drop what they get.
 */
export function keepDraining(pipe: unknown): void {
	const end = pipe as ReadEnd | null | undefined
	// Nothing reads this pipe's outcome any more; an error on it must not reach the process.
	end?.on?.('error', ignoreError)
	end?.resume?.()
	end?.unref?.()
}
