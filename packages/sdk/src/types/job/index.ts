/** A literal condition on one existing background job's output. */
export interface BackgroundJobOutputWaitOptions {
	/** Non-empty UTF-8 literal, at most 4096 bytes. Never a regular expression. */
	readonly literal: string
	/** Match each pipe independently; `either` never joins stdout to stderr. */
	readonly stream?: 'stdout' | 'stderr' | 'either'
	/** Combined output byte cursor, as returned by `read` or an earlier wait. */
	readonly fromOffset?: number
	/** Required wall bound, from 1 millisecond through one hour. */
	readonly timeoutMs: number
	/** Optional silence bound, reset by output from either pipe. */
	readonly idleTimeoutMs?: number
	/** Cancels this observation, without stopping the process. */
	readonly signal?: AbortSignal
}

/** Evidence and cursor common to every readiness wait outcome. */
export interface BackgroundJobOutputWaitProgress {
	readonly status: string
	readonly exitCode?: number
	/** Why the command never started, when it could not. */
	readonly error?: string
	/** Mixed stdout/stderr tail, at most 32 KiB. Treat process output as untrusted. */
	readonly output: string
	readonly nextOffset: number
	/** Bytes unavailable because the job's normal output cap discarded them. */
	readonly droppedBytes: number
	/** Available output excluded from matching by the bounded channel history. */
	readonly unsearchedBytes: number
	/** Earlier observed bytes omitted from the bounded result text. */
	readonly omittedOutputBytes: number
	/**
	 * The job's stdout and stderr were one pipe, so a match cannot be told apart
	 * between them and either stream name searched both.
	 */
	readonly mergedStreams?: true
}

/** A matched marker proves its appearance, not process completion or service health. */
export type BackgroundJobOutputWaitResult = BackgroundJobOutputWaitProgress &
	(
		| { readonly kind: 'matched'; readonly matchedStream: 'stdout' | 'stderr' }
		| { readonly kind: 'exited' }
		| { readonly kind: 'stopped' }
		| { readonly kind: 'timeout'; readonly cause: 'wall' | 'idle'; readonly elapsedMs: number }
		| { readonly kind: 'aborted' }
	)

/** How a command in a terminal ended. */
export interface TerminalCommandExit {
	/** Absent when a signal ended it. */
	readonly exitCode?: number
	/** The signal that ended it, when one did. */
	readonly signal?: string
}

/**
 * A command running in a pseudo-terminal, while the call that started it still
 * waits on it. It either ends, is stopped, or is kept as a background job that
 * input can be written into.
 */
export interface TerminalCommand {
	/** Resolves when the command's process has ended and its output has been taken in. */
	readonly exited: Promise<TerminalCommandExit>
	/** How it ended, once it has; `undefined` while it runs. */
	readonly ending: TerminalCommandExit | undefined
	/** What it printed and has not been taken yet, capped in the middle. */
	takeOutput(): string
	/** Hear output as it arrives, for a live view. Returns the unsubscribe. */
	onOutput(listener: (chunk: string) => void): () => void
	/** Stop it and everything it started. Resolves when it has ended. */
	kill(): Promise<void>
	/**
	 * Keep it as a background job of this owner. `shown` is the output already
	 * reported to the model: it is the start of the job's output, and the next
	 * {@link BackgroundJobRegistryRef.readUnread} begins after it.
	 */
	keep(params: { readonly description?: string; readonly shown: string }): {
		readonly id: string
		readonly status: string
		readonly outputFile?: string
	}
}
