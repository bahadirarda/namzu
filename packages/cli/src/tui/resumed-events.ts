import {
	type ResumeOutcome,
	type ResumeSessionParams,
	type SessionEvent,
	type Turn,
	type query,
	resumeSession,
} from '@namzu/sdk'

/** How a resume ended, or what it threw, for the caller that asked for it. */
export interface ResumeEnd {
	outcome?: ResumeOutcome
	error?: unknown
}

/** What a resume is told on top of what a new turn is. */
export type ResumedTurnParams = Pick<
	ResumeSessionParams,
	'scope' | 'checkpointStore' | 'lease' | 'checkpointId' | 'pendingDecision'
> & { readonly end: ResumeEnd }

/**
 * `resumeSession` settles and tells a listener; this gives it back as the
 * stream `query` gives, so a continued turn is read, and held back between two
 * events, exactly as a new one is. No turn is returned when there was nothing
 * to resume.
 */
export async function* resumedEvents(
	params: Parameters<typeof query>[0],
	{ end, ...resume }: ResumedTurnParams,
): AsyncGenerator<SessionEvent, Turn | undefined> {
	// A reader that stops early ends the turn, as closing a new one does.
	const dropped = new AbortController()
	let offered: { readonly event: SessionEvent; readonly taken: () => void } | undefined
	let wake: (() => void) | undefined
	let closed = false
	let settled = false
	// A resumed turn is always built with its log.
	const sessionLog = params.sessionLog as NonNullable<typeof params.sessionLog>
	const outcome = resumeSession({
		...params,
		...resume,
		sessionLog,
		signal: params.signal ? AbortSignal.any([params.signal, dropped.signal]) : dropped.signal,
		listener: (event) =>
			closed
				? undefined
				: new Promise<void>((taken) => {
						offered = { event, taken }
						wake?.()
					}),
	}).finally(() => {
		settled = true
		wake?.()
	})
	// Read below, where it is awaited.
	outcome.catch(() => {})
	try {
		for (;;) {
			if (offered) {
				const { event, taken } = offered
				offered = undefined
				try {
					yield event
				} finally {
					taken()
				}
				continue
			}
			if (settled) break
			await new Promise<void>((resolve) => {
				wake = resolve
			})
		}
		end.outcome = await outcome
		return end.outcome.resumed ? end.outcome.turn : undefined
	} finally {
		if (!settled) {
			closed = true
			dropped.abort()
			offered?.taken()
			await outcome.catch(() => {})
		}
	}
}
