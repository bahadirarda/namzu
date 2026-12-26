/**
 * Notices a screen task that goes in circles.
 *
 * The repeated-call guard sees only identical arguments, and a screen task that is stuck rarely
 * repeats those: each try reads the window again, so refs, screenshot ids and points differ while
 * the screen keeps coming back to where it was. `computer_use` says, for a call that did something,
 * which screen it ended on and what kinds of act led there; this compares those.
 */

/** What a `computer_use` call that acted left behind, as its result data carries it. */
export interface ScreenLook {
	/** The same value for a screen that reads or looks the same. */
	readonly state: string
	/** The kinds of the call's acts, without refs, points or text. */
	readonly act: string
}

/** The same screen after the same kind of act this often is a circle. */
const SAME_SCREEN_TIMES = 3
/** The calls looked back over. */
const REMEMBERED = 8

const NOTE =
	'Note: your last screen actions keep bringing the window back to how it was, so this way of doing it is not working. Take another one: a different control, a menu, the keyboard, or a tool that does not use the screen. If there is none, say what is in the way.'

export function screenLookOf(data: unknown): ScreenLook | undefined {
	if (typeof data !== 'object' || data === null) return undefined
	const look = (data as { screenLook?: unknown }).screenLook
	if (typeof look !== 'object' || look === null) return undefined
	const { state, act } = look as { state?: unknown; act?: unknown }
	return typeof state === 'string' && typeof act === 'string' ? { state, act } : undefined
}

/** Turn-scoped, like the repeated-call counts it stands beside. */
export class ScreenCircleTracker {
	private looks: ScreenLook[] = []

	/** Takes one call's screen and returns the note when it closes a circle. */
	note(look: ScreenLook): string | undefined {
		this.looks = [...this.looks, look].slice(-REMEMBERED)
		const same = this.looks.filter(
			(earlier) => earlier.state === look.state && earlier.act === look.act,
		).length
		const [a, b, c, d] = this.looks.slice(-4).map((earlier) => earlier.state)
		// Two screens going back and forth: A, B, A, B.
		const backAndForth = d !== undefined && a === c && b === d && a !== b
		if (same < SAME_SCREEN_TIMES && !backAndForth) return undefined
		// Said once; a new circle has to form before it is said again.
		this.looks = []
		return NOTE
	}
}
