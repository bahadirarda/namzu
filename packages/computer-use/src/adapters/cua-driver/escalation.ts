import { type Observation, type ObservedVerdict, isCut, sameObservation } from './observe.js'

/**
 * What can be said of an input that could not be confirmed. Nothing is sent a
 * second time on the strength of it.
 *
 * A background input the driver cannot confirm is judged by reading the window
 * afterwards. There are three honest outcomes besides "the effect was seen":
 *
 * - no effect seen: the window read the same before and after, on every read
 *   over the wait, no window of the program opened, the control the text went
 *   to (where there is one) holds the same text, and the window was not
 *   changing by itself. An application can still take an input and show it
 *   later, so whether this one was taken is not known;
 * - unexplained: the window changed, but not in a way that shows this input
 *   did it;
 * - unknown: the window could not be read well enough to say either.
 */

/** What the control that took the text read before and after (a classic edit control), when one was read. */
export type EditStill = 'unchanged' | 'changed' | 'unknown'

export interface StillnessReads {
	readonly before: Observation
	/** A read taken just before `before`: unequal reads mean the window was changing by itself. */
	readonly earlier?: Observation
	/** Every read after the input, in order. */
	readonly afters: readonly Observation[]
	/** A new window of the same program appeared. */
	readonly opened: boolean
	readonly edit?: EditStill
}

/** The fewest reads that can show a window holding still. */
export const MIN_STILL_READS = 2

/**
 * What the reads show when no effect of the input was recognised in them: that
 * the window held still, or that it changed unexplained.
 * Undefined when the reads cannot tell (too few, nothing to read, a window that
 * changes by itself, a text control that could not be read).
 */
export function judgeStillness(reads: StillnessReads): ObservedVerdict | undefined {
	if (reads.opened || reads.afters.length < MIN_STILL_READS) return undefined
	if (reads.before.size === 0) return undefined
	if (reads.earlier !== undefined && !sameObservation(reads.earlier, reads.before)) return undefined
	if (reads.edit === 'unknown') return undefined
	// A read that left something out (a cut text, a cut walk) cannot show that nothing changed.
	if (isCut(reads.before) || reads.afters.some(isCut)) return undefined
	const moved =
		reads.edit === 'changed' || reads.afters.some((read) => !sameObservation(reads.before, read))
	if (moved)
		return {
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
			outcome: 'unexplained',
			detail:
				'The window changed after the input, but not in a way that shows this input did it, so sending it again could do it twice. Look at the window before repeating it.',
		}
	return {
		delivery: 'delivered_unverified',
		retrySafety: 'unsafe',
		outcome: 'no_effect',
		detail:
			'The window did not change while it was watched. An application can show an input late, so whether it took this one is not known: look at the window before sending it again.',
	}
}

/** Keys whose effect (where the focus or caret is, how far a view scrolled) the controls of a window do not show. */
const UNOBSERVABLE_KEYS = /^(tab|up|down|left|right|home|end|pageup|pagedown|shift|ctrl|alt|win)$/i

/** The input kinds whose absence of effect a read of the window can show. */
export function canBeJudgedByStillness(action: {
	readonly type: string
	readonly keys?: string
}): boolean {
	if (action.type === 'type_text') return true
	if (action.type !== 'key' || action.keys === undefined) return false
	const main = action.keys.trim().split('+').pop()?.trim() ?? ''
	if (UNOBSERVABLE_KEYS.test(main)) return false
	// Enter, Backspace and Delete, and the undo, redo, cut and paste chords, change text a tree read may not show.
	const chord =
		action.keys.toLowerCase().includes('ctrl') || action.keys.toLowerCase().includes('cmd')
	if (/^(enter|return|backspace|delete|del|space)$/i.test(main)) return false
	if (chord && /^(z|y|x|v)$/i.test(main)) return false
	return true
}
