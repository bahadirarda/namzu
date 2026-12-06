/**
 * The terminal's sign that Namzu is using the computer, on the working row for the whole run, not
 * only while one call runs: the model's thinking between two clicks keeps it. It is told by the host's
 * run scope (`onComputerRunState`): `active` and `waiting` both show it, `idle` takes it away.
 */

/** The row's words. Escape ends the turn here, and the physical Escape key stops a run on Windows. */
export const COMPUTER_RUN_LABEL = 'Using your computer · Esc to stop'

export type ComputerRunState = 'idle' | 'active' | 'waiting'

/** The label the working row shows for a run state, or none. */
export function computerRunLabel(state: ComputerRunState): string | undefined {
	return state === 'idle' ? undefined : COMPUTER_RUN_LABEL
}
