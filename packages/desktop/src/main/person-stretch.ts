import { monotonicSeconds } from './live-screen-session.js'

/** How long the person has to have left the computer alone for a stretch of use to be over. */
export const PERSON_QUIET_MS = 1_000

/** The person's keys, buttons and wheel, as the helper counts them. Pointer movement is not counted. */
export interface PersonActivity {
	/** Only grows. */
	readonly actions: number
	/** How long ago the last one was. */
	readonly ageMs: number
	/** One is under way, or was a moment ago. */
	readonly acting: boolean
}

/** When a stretch began and last saw input, in seconds of the host's monotonic clock. */
export interface PersonUse {
	readonly since: number
	readonly latest: number
}

/**
 * Turns readings of the person's input into stretches of use: it begins with their first action, goes on
 * while they act, and ends once they have left the computer alone for {@link PERSON_QUIET_MS}.
 */
export class PersonStretch {
	private last: { readonly actions: number; readonly escapes: number } | undefined
	private open: { since: number; latest: number; actions: number; escapes: number } | undefined

	constructor(
		private readonly on: {
			readonly began: () => void
			readonly continued: () => void
			/** `use` is absent where the stretch was Escape alone. */
			readonly ended: (use?: PersonUse) => void
		},
		private readonly seconds: () => number = monotonicSeconds,
	) {}

	/** `escapes`: the Escape presses counted so far, read with `person`. */
	read(person: PersonActivity, escapes: number): void {
		const last = this.last
		this.last = { actions: person.actions, escapes }
		// The first reading only sets where counting starts; a lower one is a restarted helper.
		if (!last || person.actions < last.actions) return
		const more = person.actions - last.actions
		const now = this.seconds()
		const at = now - person.ageMs / 1000
		if (!this.open) {
			if (!more) return
			this.open = { since: at, latest: at, actions: 0, escapes: 0 }
			this.on.began()
		} else if (!more && !person.acting && (now - this.open.latest) * 1000 >= PERSON_QUIET_MS) {
			const { since, latest, actions, escapes: pressed } = this.open
			this.open = undefined
			this.on.ended(actions > pressed ? { since, latest } : undefined)
			return
		} else this.on.continued()
		this.open.actions += more
		this.open.escapes += Math.max(0, escapes - last.escapes)
		if (more) this.open.latest = at
		if (person.acting) this.open.latest = now
	}
}
