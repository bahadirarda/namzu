/**
 * The signal for a computer-use run where no Desktop app draws one: a macOS or Linux terminal, or
 * a Windows one without the native helper's glow.
 *
 * It says three things and nothing else:
 *
 * - when a run starts: one desktop notification ("Namzu is using your computer: press Esc in the
 *   terminal to stop"), and the terminal title says so for as long as the run lasts;
 * - when the run is held because the person is using the computer: one notification and a bell,
 *   so a person who looked away learns that Namzu is waiting, not stuck;
 * - when the run ends: the title goes back. Nothing is said.
 *
 * The state words are the host's run scope (`idle`, `active`, `waiting`); the pause comes from the
 * yield rule. Neither is read from the model, and the text is fixed: nothing the model wrote
 * reaches a notification. A host that draws its own signal on the screen says so
 * (`screenSignalShown`) and then gets the title only, no second notice.
 */

import {
	selectDesktopBackend,
	sendDesktopNotification,
} from '../integrations/notifications/desktop.js'

export type ComputerRunSignalState = 'idle' | 'active' | 'waiting'

export const RUN_START_TITLE = 'Namzu is using your computer'
export const RUN_START_BODY = 'Press Esc in the terminal to stop.'
export const RUN_PAUSE_TITLE = 'Namzu is waiting'
export const RUN_PAUSE_BODY = 'You are using the computer. Namzu goes on when you stop.'

/** A pause notice at most this often, so a person typing in short bursts is not buzzed. */
export const PAUSE_NOTICE_GAP_MS = 30_000

export interface ComputerRunSignalOptions {
	/** The setting: false makes the whole signal silent. Read at every event. */
	readonly enabled: () => boolean
	/** Show one desktop notification. Never throws. */
	readonly notify: (title: string, body: string) => void
	/** Ring the terminal bell. */
	readonly bell: () => void
	/** The title should be redrawn: `using` changed. */
	readonly onChange?: (using: boolean) => void
	/** The host already draws a signal on the screen (the native helper's glow): no notification. */
	readonly screenSignalShown?: () => boolean
	/** The clock, for tests. */
	readonly now?: () => number
}

export interface ComputerRunSignal {
	/** Feed the host's run state. */
	state(next: ComputerRunSignalState): void
	/** The run is held for the person's own input. */
	paused(): void
	/** Whether a run is going on now (the title says so). */
	readonly using: boolean
}

export function createComputerRunSignal(options: ComputerRunSignalOptions): ComputerRunSignal {
	const now = options.now ?? Date.now
	let using = false
	let lastPauseAt: number | undefined

	const set = (next: boolean): void => {
		if (next === using) return
		using = next
		options.onChange?.(next)
	}

	return {
		get using() {
			return using
		},
		state(next) {
			if (!options.enabled()) {
				set(false)
				return
			}
			if (next === 'idle') {
				set(false)
				lastPauseAt = undefined
				return
			}
			if (using) return
			set(true)
			if (!options.screenSignalShown?.()) options.notify(RUN_START_TITLE, RUN_START_BODY)
		},
		paused() {
			if (!options.enabled() || !using) return
			const at = now()
			if (lastPauseAt !== undefined && at - lastPauseAt < PAUSE_NOTICE_GAP_MS) return
			lastPauseAt = at
			options.bell()
			if (!options.screenSignalShown?.()) options.notify(RUN_PAUSE_TITLE, RUN_PAUSE_BODY)
		},
	}
}

/**
 * The notifier a terminal host passes as `notify`: the operating system's own (a toast, `osascript`,
 * `notify-send`), picked once. A machine with none is silent; the title and the bell remain.
 */
export function osRunNotifier(
	env: NodeJS.ProcessEnv = process.env,
): (title: string, body: string) => void {
	let backend: ReturnType<typeof selectDesktopBackend> | undefined
	return (title, body) => {
		backend ??= selectDesktopBackend({ env })
		void sendDesktopNotification(backend, { title, body }, { env })
	}
}
