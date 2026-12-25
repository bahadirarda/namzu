/**
 * The words said about the person's own use of the computer during a run.
 * One source: the model reads the first, the person reads the second (Desktop's
 * working pill, the terminal's status row, an exec log line), so no host
 * writes its own wording.
 */

/** Why Namzu stopped acting for the moment. */
export type PauseReason =
	/** The person is typing or clicking in the window a background action was meant for. */
	| 'using_window'
	/** The person used the keyboard or mouse while a burst on the screen was running. */
	| 'input_during_burst'
	/** The person kept using the screen past the wait, so the burst was not started. */
	| 'screen_busy'

/** What the model reads when an action was held back because the person is working. Nothing was sent. */
export function notSentText(app: string, canResumeByWords: boolean): string {
	const resume = canResumeByWords
		? 'It will go on when they stop, or when they tell you to go on.'
		: 'It will go on when they stop.'
	return `Not sent: the user is using ${app}, so nothing was done there. ${resume} Look at the window again (ui_snapshot or a screenshot) before trying again, and do not repeat the action blind.`
}

/** The line shown to the person while Namzu waits. */
export function pausedLine(app: string): string {
	return `Paused: you are using ${app}. Going on when you stop.`
}

/** What the person is told after the pause ended. */
export const RESUMED_LINE = 'Going on.'

/** An input held back because the person used the computer after the last look. It is never sent again. */
export const PERSON_USED_TEXT =
	'Not delivered: the person used the computer. Look at the screen again before the next step.'

/** Text that stopped partway because the person used the computer while it went out. */
export const PERSON_CUT_TEXT =
	'The person used the computer, so only part of the text may have gone out. Look at the field before the next step.'

/** Text that was stopped before any of it went out. */
export const TYPING_STOPPED_TEXT = 'Not typed: it was stopped before any of the text went out.'

/** Text that was stopped partway. */
export const TYPING_CUT_TEXT =
	'Typing was stopped, so only part of the text went out. Look at the field before the next step; do not send all of it again.'

/** Text that did not start because another window or field had the keyboard by then. */
export const TARGET_CHANGED_TEXT =
	'Not typed: another window or field took the keyboard. Look at the window again before the next step.'

/** Text that stopped partway because another window or field took the keyboard. */
export const TARGET_CUT_TEXT =
	'Another window or field took the keyboard, so typing stopped partway. Look at the window before the next step; do not send all of it again.'

/** Said where Namzu cannot see the person's keyboard and mouse, so it cannot yield to them. */
export const CANNOT_SEE_INPUT_LINE =
	'Cannot see your keyboard and mouse here, so Namzu cannot tell when you are working in a window.'
