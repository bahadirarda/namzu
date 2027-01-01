/**
 * The way a pane is on, and everything that hangs on it: which press is the last one, what a project
 * that still connects is owed, a press that waits for its list, and the draft a project goes back to.
 * One press leads at a time. Whatever an older one was still bringing finds here that it is over.
 */
import type { ConversationView, ProjectView } from '../shared/protocol.js'
import type { ConversationCollection } from './sidebar.js'

/**
 * A conversation made for a page, with words put in its box. `projectId` is its project, or `null` for
 * an ordinary conversation outside projects; without it the project in front takes it.
 */
export interface NewFill {
	projectId?: string | null
	seed?: string
	staged?: { description?: string }
}

/**
 * What a pane is owed by a project that is still connecting, or waits for the person's say: its chat,
 * or its draft where projects have none. It is there on that way (`generation`) alone.
 */
export interface OwedPlace {
	id: string
	generation: number
	/** The box whose words and files wait for that folder to take files. */
	held?: string
	/** Only that box moves: the pane shows the place's home, and its first message makes a conversation. */
	home?: boolean
	/** "New conversation" was pressed there: that is done then, instead of opening its chat. */
	asNew?: { fill?: NewFill }
	/** A terminal was chosen after it, and holds it back while it is in front. */
	behind?: boolean
	/** The project is there and this is being done. */
	opening?: boolean
}

/** A conversation its project has not listed yet, opened once it is. */
export interface WaitingConversation {
	view: ConversationView
	collection: ConversationCollection
	navigation: number
	/** What is done where the conversation turns out not to be there; said on screen otherwise. */
	gone?: () => void
}

/** A Pal pressed before the Pals are read, or a scheduled run main is asked for. */
export interface AwaitedPress {
	navigation: number
	pal?: string
}

export class PaneWay {
	owed: OwedPlace | undefined
	waiting: WaitingConversation | undefined
	pressed: AwaitedPress | undefined
	/** The project whose own page the pane stood on when a way began: its chat was still owed. */
	private stood: OwedPlace | undefined
	private making = -1
	private readonly drafts = new Map<string, { draft: string; generation: number }>()

	/** `count` is the number of the way the pane is on. */
	constructor(private readonly count: { current: number }) {}

	/** A press takes the pane somewhere: every older way is over. */
	begin(): number {
		// Also while that place opens: a way that fails comes back to the page it began on.
		this.stood = this.leadsTo ?? this.stood
		return this.step()
	}

	/** Every older way is over, by the pane's own doing. */
	step(): number {
		this.count.current += 1
		return this.count.current
	}

	/** Nothing waits for a list any more. True when something did. */
	forget(): boolean {
		const waited = Boolean(this.waiting || this.pressed)
		this.waiting = undefined
		this.pressed = undefined
		return waited
	}

	/** What is owed on the way the pane is on. */
	get leadsTo(): OwedPlace | undefined {
		return this.owed?.generation === this.count.current ? this.owed : undefined
	}

	/** The pane is on its way to a place that is not there to be opened yet. */
	get pending(): boolean {
		return Boolean(this.leadsTo || this.waiting || this.pressed)
	}

	/** This project, in front, still opens something here: its own conversation or a new one. */
	arrivesIn(projectId: string): boolean {
		const owed = this.leadsTo
		return owed?.id === projectId && !owed.home
	}

	/** What it opens here is its own conversation. */
	opensIn(projectId: string): boolean {
		return this.arrivesIn(projectId) && !this.leadsTo?.asNew
	}

	/** "New conversation" pressed on the page of a project that is owed its chat: it opens on that. */
	opensNew(): void {
		const owed = this.leadsTo
		if (owed && !owed.home) owed.asNew ??= {}
	}

	/** What the pane shows now: gone from that page, or staying where it is, no way leads back to it. */
	shows(projectId: string, sessionId: string): void {
		if (sessionId || this.stood?.id !== projectId) this.stood = undefined
	}

	/** That way failed on the page it began on, whose project is owed its opening again. */
	back(generation: number, projectId: string): boolean {
		if (this.stood?.id !== projectId) return false
		this.owed = { ...this.stood, generation, opening: undefined }
		return true
	}

	/**
	 * The project that is owed its opening and can have it now, once: what it cannot do here is not
	 * asked again and again. A conversation pressed since comes first, and so does a terminal chosen
	 * since while it is in front.
	 */
	due(
		projects: readonly ProjectView[],
		terminalInFront: boolean,
	): { owed: OwedPlace; item: ProjectView } | undefined {
		const { owed } = this
		if (!owed || owed.opening || this.waiting || this.pressed) return undefined
		const item = projects.find((candidate) => candidate.id === owed.id)
		if (!item || owed !== this.leadsTo) {
			this.owed = undefined
			return undefined
		}
		// Kept while the engine starts, fails and is asked again, or the folder waits for access.
		// A failed start leaves what waited for it where it is.
		if (item.status === 'error') owed.held = undefined
		if (item.status !== 'ready' || !item.trusted) return undefined
		if (owed.behind && terminalInFront) return undefined
		owed.opening = true
		this.stood = undefined
		return { owed, item }
	}

	/** Its opening is over, whatever came of it. */
	opened(owed: OwedPlace): void {
		if (this.owed === owed) this.owed = undefined
	}

	/** "New conversation" is on this way, until it is there: pressed again, it is the same one. */
	makes(generation: number): void {
		this.making = generation
	}
	made(generation: number): void {
		if (this.making === generation) this.making = -1
	}
	get makingNew(): boolean {
		return this.making === this.count.current
	}

	/** The untouched draft this pane last opened for a project, which New and its name go back to. */
	draftOf(projectId: string): string | undefined {
		return this.drafts.get(projectId)?.draft
	}

	/** A draft made on an older way, and there only now, does not replace one chosen since. */
	choose(projectId: string, draft: string, generation: number): void {
		const last = this.drafts.get(projectId)
		if (!last || last.generation <= generation) this.drafts.set(projectId, { draft, generation })
	}
}
