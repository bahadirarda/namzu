import {
	type KEY_KINDS,
	type KEY_LISTENERS,
	KEY_SOURCES,
	type LiveHeld,
} from '../shared/control-bar-voice.js'
import { monotonicSeconds } from './live-screen-session.js'

/** The person's keys, buttons and wheel, as the helper counts them. Pointer movement is not counted. */
export interface PersonActivity {
	/** Only grows. */
	readonly actions: number
	/** How long ago the last one was. */
	readonly ageMs: number
	/** One is under way, or was a moment ago. */
	readonly acting: boolean
	/** What the lease the reading renewed still holds. Absent where nothing was renewed. */
	readonly held?: LiveHeld
	/** The same by kind of input, with pointer movement, when the helper says. */
	readonly scopes?: Readonly<Record<PersonScope, PersonCount>>
	/** The wheel alone, which `all` counts too, when the helper says. */
	readonly wheel?: PersonCount
	/** Button presses alone, which `all` counts too, when the helper says. */
	readonly press?: PersonCount
	/** What the person's keys were seen as, when the helper says. For diagnostics. */
	readonly keys?: PersonKeys
	/** The keys the session sent that this reading tells of. For diagnostics. */
	readonly sent?: readonly KeySent[]
}

/** What listens for whose a key is, and what the person's were seen as. Counts only grow. */
export type PersonKeys = Readonly<Record<(typeof KEY_SOURCES)[number], number>> & {
	readonly listener: (typeof KEY_LISTENERS)[number]
	/** How long after a key the session posted the newest of the person's came. */
	readonly sinceOwnMs?: number
}

/** What kind of key went out, never which. */
export interface KeySent {
	readonly kind: (typeof KEY_KINDS)[number]
}

/** Why the person is taken to have acted, for diagnostics: no content, only how they were seen. */
export interface PersonCause {
	readonly operation:
		| `voicePerson.${(typeof KEY_SOURCES)[number]}`
		/** Nothing listened, so whose it was is not known. */
		| 'voicePerson.unwatched'
		/** No key: a button or the wheel. */
		| 'voicePerson.button'
	readonly count?: number
	/** Since a key the session itself posted. */
	readonly elapsedMs?: number
}

/** What began a stretch, from the reading that began it and the one before. Nothing where the helper
 * does not say how it saw the person's keys. */
export function personCauses(
	before: PersonKeys | undefined,
	now: PersonKeys | undefined,
): readonly PersonCause[] {
	if (!now) return []
	if (now.listener === 'none') return [{ operation: 'voicePerson.unwatched' }]
	const causes = KEY_SOURCES.flatMap((source): PersonCause[] => {
		const count = now[source] - (before?.[source] ?? 0)
		if (count <= 0) return []
		return [
			{
				operation: `voicePerson.${source}`,
				count,
				...(now.sinceOwnMs === undefined ? {} : { elapsedMs: now.sinceOwnMs }),
			},
		]
	})
	return causes.length ? causes : [{ operation: 'voicePerson.button' }]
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

/** How far the helper's time of a press may be from this app's own reading of it. */
const OWN_PRESS_SECONDS = 0.15
/** As long as a panel may be dragged. */
const OWN_PRESS_LONGEST_SECONDS = 31
/** How long the key press of a counted Escape may take to show: the helper waits a moment before it
 * takes a key as the person's while one it posted itself is still on its way. */
const EARLY_ESCAPE_SECONDS = 0.3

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
				readonly wheel: PersonActivity['wheel']
				readonly press: PersonActivity['press']
		  }
		| undefined
	private open:
		| { since: number; latest: number; actions: number; escapes: number; scopes: ScopeUse }
		| undefined

	/** Input no newer than this begins no stretch. */
	private floor = Number.NEGATIVE_INFINITY
	/** Escape presses read before the key press each of them was, and until when that may come. */
	private early?: { readonly presses: number; readonly until: number }
	/** While the person presses a control of this app's own, and a moment either side. `presses`: those
	 * of its presses that no reading has counted yet. */
	private own?: { readonly from: number; until: number; presses: number }

	constructor(
		private readonly on: {
			readonly began: () => void
			readonly continued: () => void
			/** `use` is absent where the stretch was Escape alone. */
			readonly ended: (use?: PersonUse) => void
		},
		private readonly seconds: () => number = monotonicSeconds,
	) {}

	/** Words typed in the bar were sent. The stretch that typed them is over without being told, and
	 * their next action begins a new one. */
	restart(): void {
		this.open = undefined
		this.early = undefined
		this.floor = this.seconds()
	}

	/** The person's button went down on a control of this app's own, or came up: that press is no use
	 * of what the session acts on. A key meanwhile still is. */
	ownPress(down: boolean): void {
		const now = this.seconds()
		// A release that is never seen does not excuse what comes long after.
		if (down) {
			const uncounted = this.own && now <= this.own.until ? this.own.presses : 0
			this.own = {
				from: now - OWN_PRESS_SECONDS,
				until: now + OWN_PRESS_LONGEST_SECONDS,
				presses: uncounted + 1,
			}
		} else if (this.own) this.own.until = Math.min(this.own.until, now + OWN_PRESS_SECONDS)
	}

	/** `escapes`: the Escape presses counted so far, read with `person`. */
	read(person: PersonActivity, escapes: number): void {
		const last = this.last
		this.last = {
			actions: person.actions,
			escapes,
			scopes: person.scopes,
			wheel: person.wheel,
			press: person.press,
		}
		// The first reading only sets where counting starts; a lower one is a restarted helper.
		if (!last || person.actions < last.actions) return
		let more = person.actions - last.actions
		const now = this.seconds()
		let at = now - person.ageMs / 1000
		let before = last.scopes
		if (!this.open) {
			// More presses than this app's controls saw: one of them went elsewhere.
			const pressed = person.press && last.press ? person.press.count - last.press.count : 0
			if (this.own && at >= this.own.from && at <= this.own.until && pressed <= this.own.presses) {
				this.own.presses -= Math.max(0, pressed)
				// The press is this app's: only the keys and the wheel, which the helper counts apart, are left.
				if (!before || !person.scopes) return
				const keys = person.scopes.keyboard.count - before.keyboard.count
				const turns =
					person.wheel && last.wheel ? Math.max(0, person.wheel.count - last.wheel.count) : 0
				more = keys + turns
				const ages = [
					...(keys > 0 ? [person.scopes.keyboard.ageMs] : []),
					...(turns > 0 && person.wheel ? [person.wheel.ageMs] : []),
				]
				at = now - Math.min(...ages) / 1000
				// What `all` gained beyond the wheel was the press itself.
				before = {
					...before,
					all: { ...person.scopes.all, count: person.scopes.all.count - turns },
				}
			}
			const pressedEscape = escapes - last.escapes
			if (more <= 0 && pressedEscape > 0)
				this.early = { presses: pressedEscape, until: now + EARLY_ESCAPE_SECONDS }
			if (more <= 0 || at <= this.floor) return
			const early = this.early && now <= this.early.until ? this.early.presses : 0
			this.early = undefined
			this.open = { since: at, latest: at, actions: 0, escapes: early, scopes: {} }
			this.on.began()
		} else if (more || person.acting) this.on.continued()
		this.open.actions += more
		this.open.escapes += Math.max(0, escapes - last.escapes)
		if (more) this.open.latest = at
		if (person.acting) this.open.latest = now
		this.count(this.open.scopes, before, person.scopes, now)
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
