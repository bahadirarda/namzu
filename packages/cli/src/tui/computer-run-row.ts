/**
 * The terminal's sign that Namzu is using the computer, on the working row for the whole run, not
 * only while one call runs: the model's thinking between two clicks keeps it. It is told by the host's
 * run scope (`onComputerRunState`): `active` and `waiting` both show it, `idle` takes it away.
 */

// The computer use package is loaded on first use, not to read one sentence at the start. The type
// is the package's own text, so a change there stops the type check here.
const RESUMED_LINE: typeof import('@namzu/computer-use').RESUMED_LINE = 'Going on.'

/** The row's words. Escape ends the turn here, and the physical Escape key stops a run on Windows. */
export const COMPUTER_RUN_LABEL = 'Using your computer · Esc to stop'

export type ComputerRunState = 'idle' | 'active' | 'waiting'

/** The pause words come from an application name read off the machine: no control character reaches a terminal. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters is the point
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g
const plain = (line: string): string => line.replace(CONTROL, ' ')

/** The label the working row shows for a run state, or none. */
export function computerRunLabel(state: ComputerRunState, pause?: string): string | undefined {
	if (state === 'idle') return undefined
	// A run held for the person's own use says why in plain words, with the stop key kept in view.
	return pause ? `${plain(pause)} · Esc to stop` : COMPUTER_RUN_LABEL
}

/**
 * The same words for a run with no screen of ours (`exec`, `-p`): one line to the error stream
 * when a run begins, one when the person's own use of the computer holds it, one when it goes on.
 * Nothing is said between two calls of one run, and nothing when `computerUse.screenSignal` is off.
 * The words are fixed; nothing the model wrote reaches them.
 */
export function plainRunLines(
	say: (line: string) => void,
	enabled: () => boolean,
): {
	readonly onComputerRunState: (sessionId: string, state: ComputerRunState) => void
	readonly onComputerPause: (sessionId: string, line: string | undefined) => void
} {
	let running = false
	let paused = false
	// With no screen of ours, Escape works only where the computer itself is watched for it for the
	// whole run. That is Windows alone: on a Mac it is read only while a step is using the screen.
	const started =
		process.platform === 'win32' ? COMPUTER_RUN_LABEL : 'Using your computer · Ctrl+C to stop'
	return {
		onComputerRunState: (_sessionId, state) => {
			if (state === 'idle') {
				running = false
				paused = false
				return
			}
			if (running || !enabled()) return
			running = true
			say(started)
		},
		onComputerPause: (_sessionId, line) => {
			if (!enabled()) return
			if (line) {
				if (paused) return
				paused = true
				say(plain(line))
				return
			}
			if (!paused) return
			paused = false
			say(RESUMED_LINE)
		},
	}
}
