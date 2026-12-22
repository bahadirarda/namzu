import { monotonicSeconds } from './live-screen-session.js'

/** The person's keys, buttons and wheel, as the helper counts them. Pointer movement is not counted. */
export interface PersonActivity {
	/** Only grows. */
	readonly actions: number
	/** How long ago the last one was. */
	readonly ageMs: number
	/** One is under way, or was a moment ago. */
	readonly acting: boolean
	/** Whether what the reading renewed is still held. Absent where nothing was renewed. */
	readonly held?: boolean
	/** The same by kind of input, with pointer movement, when the helper says. */
	readonly scopes?: Readonly<Record<PersonScope, PersonCount>>
}

/** The kinds the live session tells apart: the pointer moved, keys and modifiers, and everything with a button
 * or the wheel, which it calls `all`. */
export const PERSON_SCOPES = ['pointer', 'keyboard', 'all'] as const
export type PersonScope = (typeof PERSON_SCOPES)[number]

export interface PersonCount {
	readonly count: number
	readonly ageMs: number
}

/** When a stretch began and last saw input, in seconds of the host's monotonic clock. */
export interface PersonUse {
	readonly since: number
	readonly latest: number
	/** Each kind that saw input, when the helper tells them apart. */
	readonly scopes?: readonly {
		readonly scope: PersonScope
		readonly since: number
		readonly latest: number
	}[]
}

type ScopeUse = Partial<Record<PersonScope, { since: number; latest: number; count: number }>>

/**
 * Turns readings of the person's input into stretches of use: it begins with their first action, goes on
 * while they act, and ends at the first reading with nothing new and nothing under way. As in the live session no quiet
 * time is added: what is planned on a picture taken after that is accepted.
 *
 * Pointer movement alone begins no stretch: nothing of a session uses the person's pointer. Movement
 * during one is named with it.
 */
export class PersonStretch {
	private last:
		| {
				readonly actions: number
				readonly escapes: number
				readonly scopes: PersonActivity['scopes']
		  }
		| undefined
	private open:
		| { since: number; latest: number; actions: number; escapes: number; scopes: ScopeUse }
		| undefined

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
		this.last = { actions: person.actions, escapes, scopes: person.scopes }
		// The first reading only sets where counting starts; a lower one is a restarted helper.
		if (!last || person.actions < last.actions) return
		const more = person.actions - last.actions
		const now = this.seconds()
		const at = now - person.ageMs / 1000
		if (!this.open) {
			if (!more) return
			this.open = { since: at, latest: at, actions: 0, escapes: 0, scopes: {} }
			this.on.began()
		} else if (more || person.acting) this.on.continued()
		this.open.actions += more
		this.open.escapes += Math.max(0, escapes - last.escapes)
		if (more) this.open.latest = at
		if (person.acting) this.open.latest = now
		this.count(this.open.scopes, last.scopes, person.scopes, now)
		if (more || person.acting) return
		const { since, latest, actions, escapes: pressed, scopes } = this.open
		this.open = undefined
		if (actions <= pressed) {
			this.on.ended(undefined)
			return
		}
		const used = PERSON_SCOPES.flatMap((scope) => {
			const use = scopes[scope]
			// Escape is told to the model as the interruption it is, not as keyboard use.
			return use && (scope !== 'keyboard' || use.count > pressed)
				? [{ scope, since: use.since, latest: use.latest }]
				: []
		})
		this.on.ended({ since, latest, ...(used.length ? { scopes: used } : {}) })
	}

	/** Adds what each kind gained since the last reading. */
	private count(
		into: ScopeUse,
		before: PersonActivity['scopes'],
		after: PersonActivity['scopes'],
		now: number,
	): void {
		if (!before || !after) return
		for (const scope of PERSON_SCOPES) {
			const more = after[scope].count - before[scope].count
			if (more <= 0) continue
			const at = now - after[scope].ageMs / 1000
			const use = into[scope]
			into[scope] = {
				since: use?.since ?? at,
				latest: at,
				count: (use?.count ?? 0) + more,
			}
		}
	}
}
