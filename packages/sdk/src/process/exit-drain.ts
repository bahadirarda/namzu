/**
 * A command is over when its own process has exited, not when its output
 * pipes close: a program it started and left running (`server &`) holds them
 * open for as long as it lives.
 *
 * What the command printed before it exited is in the pipes by then. These are
 * the two halves of taking it in and then letting the left program be.
 */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import type { Stream } from 'node:stream'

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

/** Reads what it is given and keeps none of it; it ends when the pipe's last writer does. */
const DRAIN_PROGRAM = '/bin/cat'

/**
 * Keep reading a pipe a left program still holds, so it is never stopped by a
 * full one, and neither keep what arrives nor keep this process alive for it.
 * The caller takes its own `data` listeners off, or has them drop what they get.
 *
 * Off Windows the reading is handed to a process of its own, so the left program
 * can go on writing after this one has ended: a pipe whose only reader is gone
 * ends the writer at its next line. Where that process cannot be started, and on
 * Windows, this process reads it for as long as it lives.
 */
export function keepDraining(pipe: unknown): void {
	const end = pipe as ReadEnd | null | undefined
	// Nothing reads this pipe's outcome any more; an error on it must not reach the process.
	end?.on?.('error', ignoreError)
	end?.resume?.()
	end?.unref?.()
	if (end) handToDrain(end)
}

/** A real pipe's read end that somebody may still write to; a stand-in has no handle. */
function handToDrain(end: ReadEnd): void {
	const real = end as ReadEnd & {
		readonly _handle?: unknown
		readonly destroyed?: boolean
		destroy?(): unknown
	}
	if (process.platform === 'win32' || !real._handle || real.destroyed || real.readableEnded) return
	if (!existsSync(DRAIN_PROGRAM)) return
	try {
		const drain = spawn(DRAIN_PROGRAM, [], {
			stdio: [end as unknown as Stream, 'ignore', 'ignore'],
			// A group of its own: a signal sent to this process's group does not end it.
			detached: true,
			env: {},
			cwd: '/',
		})
		drain.on('error', ignoreError)
		// The new process has its own copy of the descriptor; ours is no longer read.
		drain.once('spawn', () => real.destroy?.())
		drain.unref()
	} catch {
		// Read here instead, as above.
	}
}
