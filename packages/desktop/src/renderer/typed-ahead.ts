/**
 * What a person types after pressing a project's name, until that project's chat has its box, or after
 * pressing a conversation that opens only once its project is there. The box in front stays on screen
 * meanwhile and takes it, apart from its own words. It goes to the chat in one piece, or back to the
 * box it was typed in when the chat does not come to this pane.
 */
import type { DraftEdit } from './command-intent.js'
import { formatReferenceDraft, readReferenceDraft } from './line-reference.js'
import type { HeldPress } from './send-and-stay.js'
import { AHEAD_BOX, shellAfterMove } from './shell-mode.js'

export type AheadDelivery = HeldPress['delivery']

interface Press {
	/** The box in front at the press: it shows these words and keeps its own. */
	from: string
	/** What the words are kept under meanwhile. Nothing saves it. */
	key: string
	/** The way the pane is on; a newer one ends this. */
	way: number
	/** The project whose name was pressed last; none where a conversation was pressed. */
	project?: string
	/** The chat the words are for, once it is known. */
	to?: string
	/**
	 * Enter was pressed, on these words. Without them, another project was pressed since and
	 * nothing goes.
	 */
	enter?: { delivery: AheadDelivery; words?: string }
	/** Files were put in while these words waited: they do not go with them. */
	files?: boolean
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
	/** The files a box shows, as one string. */
	files: (owner: string) => string
	command: (owner: string) => boolean
	markCommand: (owner: string, on: boolean) => void
	/** A "/name" the person wrote as `words` stays theirs where it now stands in `box`. */
	moveCommand: (from: string, to: string, words: string, box: string) => void
	/** What was pasted among those words is still known where they now stand in `box`. */
	movePasted: (from: string, to: string, box: string) => void
	/** A comment being written for one box goes on in the other. */
	moveComments: (from: string, to: string) => void
	/** The person's own edit reached this box, in the words that come `after` so many of its own. */
	edited: (owner: string, box: string, edit: DraftEdit | undefined, after: number) => void
	/** Whether this pane can still save that box's words. */
	writable: (owner: string) => boolean
	/** The box on screen changed hands. */
	changed: () => void
	/** An Enter pressed on these words waits in the box they are in now; what it does is judged there. */
	wait: (press: HeldPress) => void
	/** Enter was pressed and nothing went: the words are in `owner`'s box. */
	notSent: (owner: string, left: boolean) => void
}

/** Where a press takes the pane. */
export interface Way {
	/** A project's name was pressed: what is typed from here on is for its chat. */
	project?: string
	/** The conversation pressed, and the project it is the chat of. */
	to?: string
	chatOf?: string
	/** `to` is not there yet: what is typed until then in this box, in front or coming there, is for it. */
	ahead?: string
}

/** Words that changed hands, while the box on screen may still be the one they were typed in. */
interface Landed {
	from: string
	key: string
	/** Set once the words are in that box, after what it held. */
	at?: { owner: string; kept: string }
}

export class TypedAhead {
	private current: Press | undefined
	private landed: Landed | undefined

	constructor(private readonly ports: () => TypedAheadPorts) {}

	/**
	 * The pane sets out on `way`. Words that were waiting go along where it leads to the place they
	 * are for, or where another project is pressed from the same box; otherwise they go back.
	 */
	go(way: number, { project, to, chatOf, ahead }: Way): void {
		this.landed = undefined
		const held = this.current
		const from = this.ports().front()
		if (project !== undefined && held?.from === from) {
			// Enter was given for the project pressed then, not for another.
			const enter =
				held.enter && held.project !== project ? { delivery: held.enter.delivery } : held.enter
			this.current = { ...held, way, project, to: undefined, enter }
		} else if (
			held &&
			to !== undefined &&
			(held.to === to || (held.to === undefined && chatOf === held.project))
		)
			this.current = { ...held, way, to }
		else {
			this.giveBack(true)
			if (project === undefined && ahead === undefined) return
			const key = `${AHEAD_BOX}${crypto.randomUUID()}`
			this.current = { from: ahead ?? from, key, way, project, to }
		}
		this.ports().changed()
	}

	/** The box on screen was drawn again: it shows whoever has the words now. */
	drawn(): void {
		this.landed = undefined
	}

	/** A change made under `key` after its words left it goes where they went. False before that. */
	late(key: string, words: string, edit?: DraftEdit): boolean {
		const at = this.landed?.key === key ? this.landed.at : undefined
		if (!at) return false
		const ports = this.ports()
		const { text } = readReferenceDraft(at.kept)
		const alone = !text
		if (ports.command(key)) {
			ports.markCommand(key, false)
			if (alone) ports.markCommand(at.owner, true)
		}
		const box = joined(at.kept, words)
		ports.edited(at.owner, box, alone ? edit : undefined, text.length)
		ports.write(at.owner, box)
		return true
	}

	/** The key the box in front shows and writes meanwhile; none for any other box. */
	shownIn(front: string): string | undefined {
		return this.current?.from === front ? this.current.key : undefined
	}

	/** The conversation whose box holds these words; none for a home's box. */
	get restoredFrom(): string {
		const from = this.current?.from
		return from && !from.startsWith('project:') ? from : ''
	}

	/** Files were dropped, added or taken out while words are held. */
	dropped(): void {
		if (this.current?.from === this.ports().front()) this.current.files = true
	}

	/** The chat this way leads to. */
	heading(way: number, to: string): void {
		if (this.current?.way === way) this.current = { ...this.current, to }
	}

	/** Whether `id` is the chat the words are for. */
	heads(id: string): boolean {
		return this.current?.to === id
	}

	/** Enter in the box in front. True when it is kept for the chat and nothing else may take it. */
	enter(delivery: AheadDelivery): boolean {
		const held = this.current
		const ports = this.ports()
		const front = ports.front()
		// Still drawn as the box the words were typed in: its own words are not what was on screen.
		if (!held && this.landed?.from === front) {
			const { at } = this.landed
			if (at && ports.read(at.owner)) ports.notSent(at.owner, false)
			return true
		}
		if (!held || held.from !== front) return false
		const words = ports.read(held.key)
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
	 * `id` has the box now: the words go after what it held, with nothing put between them, and an
	 * Enter goes on waiting there. Its own words have to be read before this is called.
	 */
	arrive(id: string): void {
		const held = this.current
		if (held?.to !== id) return
		// What the box showed beside the words does not go with them.
		const files = held.files ? 'beside' : this.ports().files(held.from)
		this.hand(held, id, ({ delivery, words }) => {
			if (words === undefined) this.ports().notSent(id, false)
			else this.ports().wait({ owner: id, words, files, delivery, reading: true })
		})
	}

	/** That way is over, and the chat did not take the box. */
	settle(way: number): void {
		if (this.current?.way === way) this.giveBack(false)
	}

	private giveBack(left: boolean): void {
		const held = this.current
		if (!held) return
		const ports = this.ports()
		const owner = ports.writable(held.from) ? held.from : ports.front()
		this.hand(held, owner, () => this.ports().notSent(owner, left))
	}

	/** Puts the held words after `owner`'s own; `entered` follows where Enter was pressed on them. */
	private hand(
		held: Press,
		owner: string,
		entered: (enter: NonNullable<Press['enter']>) => void,
	): void {
		this.current = undefined
		const landed: Landed = { from: held.from, key: held.key }
		this.landed = landed
		this.ports().changed()
		const put = () => {
			const ports = this.ports()
			const typed = ports.read(held.key) ?? ''
			const shell = ports.command(held.key)
			const kept = ports.read(owner) ?? ''
			landed.at = { owner, kept }
			if (typed || shell) {
				const box = joined(kept, typed)
				// Words alone take along whose command they are, also ahead of what the box quotes.
				if (!readReferenceDraft(kept).text) ports.moveCommand(held.key, owner, typed, box)
				ports.markCommand(
					owner,
					shellAfterMove({ box: typed, shell }, { box: kept, shell: ports.command(owner) }),
				)
				ports.movePasted(held.key, owner, box)
				ports.write(owner, box)
				if (held.enter) entered(held.enter)
			}
			ports.markCommand(held.key, false)
			ports.moveComments(held.key, owner)
			ports.forget(held.key)
		}
		if (this.ports().read(owner) !== undefined) put()
		else void this.ports().load(owner).then(put, put)
	}
}

/** What was typed goes after the words the box held; what is named after those stays behind them. */
function joined(kept: string, typed: string): string {
	const before = readReferenceDraft(kept)
	const after = readReferenceDraft(typed)
	return formatReferenceDraft(before.text + after.text, [...before.references, ...after.references])
}
