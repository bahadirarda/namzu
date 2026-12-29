/**
 * What a person types after pressing a project's name, until that project's chat has its box. The box
 * in front stays on screen meanwhile and takes it, apart from its own words. It goes to the chat in
 * one piece, or back to the box it was typed in when the chat does not come to this pane.
 */
import { shellAfterMove } from './shell-mode.js'

export type AheadDelivery = 'current' | 'queue'

interface Press {
	/** The box in front at the press: it shows these words and keeps its own. */
	from: string
	/** What the words are kept under meanwhile. Nothing saves it. */
	key: string
	press: number
	/** The project whose name was pressed last. */
	project: string
	/** The chat the words are for, once it is known. */
	to?: string
	/**
	 * Enter was pressed: the message goes once the chat has it, with the words it was pressed on.
	 * Without them, another project was pressed since and nothing goes.
	 */
	enter?: { delivery: AheadDelivery; words?: string }
}

export interface TypedAheadPorts {
	/** The box in front now. */
	front: () => string
	read: (owner: string) => string | undefined
	/** Reads a box's stored words into the pane. */
	load: (owner: string) => Promise<unknown>
	/** Puts words in a box and saves them. */
	write: (owner: string, words: string) => void
	/** Forgets what was kept under a key that nothing saves. */
	forget: (key: string) => void
	command: (owner: string) => boolean
	markCommand: (owner: string, on: boolean) => void
	/** Whether this pane can still save that box's words. */
	writable: (owner: string) => boolean
	/** The box on screen changed hands. */
	changed: () => void
	send: (owner: string, words: string, delivery: AheadDelivery) => void
	/** Enter was pressed and nothing went: the words are in `owner`'s box. */
	notSent: (owner: string, left: boolean) => void
}

export class TypedAhead {
	private current: Press | undefined
	private presses = 0

	constructor(private readonly ports: () => TypedAheadPorts) {}

	/** A project's name was pressed. The number says which press it was. */
	start(project: string): number {
		const front = this.ports().front()
		const press = ++this.presses
		// Pressed again from the same box: the words typed so far go on to the newer place.
		if (this.current?.from === front) {
			// Enter was given for the project pressed then, not for another.
			const { enter } = this.current
			this.current = {
				...this.current,
				press,
				project,
				to: undefined,
				enter: enter && this.current.project !== project ? { delivery: enter.delivery } : enter,
			}
		} else {
			this.giveBack(true)
			this.current = { from: front, key: `typed-ahead:${press}`, press, project }
		}
		this.ports().changed()
		return press
	}

	/** The key the box in front shows and writes meanwhile; none for any other box. */
	shownIn(front: string): string | undefined {
		return this.current?.from === front ? this.current.key : undefined
	}

	/** The chat this press is for. */
	heading(press: number, to: string): void {
		if (this.current?.press === press) this.current = { ...this.current, to }
	}

	/** Whether `id` is the chat the words are for. */
	heads(id: string): boolean {
		return this.current?.to === id
	}

	/** Enter in the box in front. True when it is kept for the chat and nothing else may take it. */
	enter(delivery: AheadDelivery): boolean {
		const held = this.current
		if (!held || held.from !== this.ports().front()) return false
		const words = this.ports().read(held.key)
		if (words?.trim()) held.enter = { delivery, words }
		return true
	}

	/** Escape takes back the Enter kept for the chat; the words stay. False when none would go. */
	takeBackEnter(): boolean {
		const held = this.current
		if (!held?.enter || held.from !== this.ports().front()) return false
		const waiting = held.enter.words === this.ports().read(held.key)
		held.enter = undefined
		return waiting
	}

	/**
	 * `id` has the box now: the words go after what it held, with nothing put between them. Its own
	 * words have to be read before this is called.
	 */
	arrive(id: string): void {
		const held = this.current
		if (held?.to !== id) return
		this.hand(held, id, (kept, typed) => {
			const { enter } = held
			if (!enter) return
			// A box that already held words would send more than was on screen at Enter, as would words
			// typed on after it, and a command named in a line goes through the box, not around it.
			if (!kept && typed === enter.words && !typed.startsWith('/'))
				this.ports().send(id, typed, enter.delivery)
			else this.ports().notSent(id, false)
		})
	}

	/** The press ended without its chat taking the box. */
	settle(press: number): void {
		if (this.current?.press === press) this.giveBack(false)
	}

	/** The person goes to `to`, or to another box altogether. */
	leave(to?: string): void {
		if (this.current && (to === undefined || this.current.to !== to)) this.giveBack(true)
	}

	private giveBack(left: boolean): void {
		const held = this.current
		if (!held) return
		const ports = this.ports()
		const owner = ports.writable(held.from) ? held.from : ports.front()
		this.hand(held, owner, () => {
			if (held.enter) this.ports().notSent(owner, left)
		})
	}

	/** Puts the held words after `owner`'s own; `then` follows where there were any. */
	private hand(held: Press, owner: string, then: (kept: string, typed: string) => void): void {
		this.current = undefined
		const ports = this.ports()
		const typed = ports.read(held.key) ?? ''
		const command = ports.command(held.key)
		ports.markCommand(held.key, false)
		ports.forget(held.key)
		ports.changed()
		if (!typed && !command) return
		const put = () => {
			const now = this.ports()
			const kept = now.read(owner) ?? ''
			now.markCommand(
				owner,
				shellAfterMove({ box: typed, shell: command }, { box: kept, shell: now.command(owner) }),
			)
			now.write(owner, kept + typed)
			then(kept, typed)
		}
		if (ports.read(owner) !== undefined) put()
		else void ports.load(owner).then(put, put)
	}
}
