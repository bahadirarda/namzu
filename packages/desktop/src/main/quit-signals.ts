import { constants } from 'node:os'

/** What ends a Mac app from outside where no quit is asked for: `kill`, a closing terminal, the end of a session. */
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGQUIT', 'SIGHUP'] as const

export interface SignalHost {
	on(signal: NodeJS.Signals, listener: () => void): unknown
	off(signal: NodeJS.Signals, listener: () => void): unknown
}

/** How long after its word Squirrel has surely let go of the signals. */
export const SQUIRREL_LETS_GO_MS = 1000

/**
 * Lets these signals quit the app; the same one a second time ends it at once.
 *
 * Electron catches them itself, until an update is held ready: Squirrel ignores all four while it
 * prepares one and then sets them to the system's default, not to what was there. From then on each
 * of them ended the app where it stood, with nothing saved and no engine stopped. What this returns
 * is called at every word from Squirrel and takes the signals again.
 */
export function quitOnSignals(options: {
	host: SignalHost
	quit: () => void
	exit: (code: number) => void
}): () => void {
	const listeners = SIGNALS.map((signal) => {
		let asked = false
		return [
			signal,
			() => {
				if (asked) return options.exit(128 + constants.signals[signal])
				asked = true
				options.quit()
			},
		] as const
	})
	const take = () => {
		for (const [signal, listener] of listeners) {
			// Only the first listener of a signal claims it from the system, so the old one goes first.
			options.host.off(signal, listener)
			options.host.on(signal, listener)
		}
	}
	take()
	// The word can come before Squirrel has let go.
	return () => void setTimeout(take, SQUIRREL_LETS_GO_MS).unref()
}
