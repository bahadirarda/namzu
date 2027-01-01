import type {
	ConversationView,
	DesktopEvent,
	ProjectView,
	ProviderView,
} from '../shared/protocol.js'

/** The reads that say what a conversation holds and whether it takes a message. */
export interface OpeningReads<History> {
	openConversation(projectId: string, sessionId: string): Promise<History>
	firstRead?(projectId: string, sessionId: string): Promise<History | null>
	providers(projectId: string, sessionId: string): Promise<ProviderView>
	readyConversation?(projectId: string, sessionId: string): Promise<void>
}

export interface AskedAhead<History, Box extends object> {
	history: Promise<History>
	providers: Promise<ProviderView>
	ready: Promise<void>
	/** What its message box holds: read once it is ready, or when the opening asks if that is sooner. */
	box: () => Box
	/** What main told of the conversation since it was asked for: it may be newer than the answers. */
	events: DesktopEvent[]
}

/** As many events as an opening keeps, see `OpeningOverflowError`. */
const MOST_EVENTS = 10_000

/**
 * Whether the saved tab a start brings back can be asked for already. Its project may still be
 * connecting: main holds the ask until the project is there, and refuses it when it is not
 * trusted. One nothing was ever sent in has nothing to read.
 */
export function asksAhead(
	saved: ConversationView | undefined,
	folder: ProjectView | undefined,
): saved is ConversationView {
	return Boolean(
		saved &&
			!saved.palId &&
			!saved.unsent &&
			folder &&
			!folder.missing &&
			(folder.status === 'connecting' || (folder.status === 'ready' && folder.trusted)),
	)
}

const conversationOf = (event: DesktopEvent): string | undefined =>
	event.kind === 'permission'
		? event.request.sessionId
		: 'sessionId' in event
			? event.sessionId
			: undefined

/**
 * Asks for the conversation a pane starts with before the pane may open it, once. The answers are
 * handed to that opening alone, which asks again itself for whatever is missing among them; they
 * are of no use any more once the engine they came from is gone, main let go of what it read, or the
 * pane was taken elsewhere.
 */
export class AskAhead<History, Box extends object> {
	private asked:
		| ({ projectId: string; sessionId: string; engine?: number } & AskedAhead<History, Box>)
		| undefined
	/** What was asked, also once an opening has the answers: that long its messages may be drawn. */
	private drawable: typeof this.asked
	private over = false

	/**
	 * `tell` hears the messages as soon as they are read, whoever has the answers by then: once
	 * more when the engine's first telling of them came before its answer. It hears nothing in
	 * their place once they are not what the pane is about to show, or could not be read.
	 */
	constructor(
		private readonly tell: (
			read: { projectId: string; sessionId: string; history: History } | undefined,
		) => void = () => {},
	) {}

	/** `engine` is the one that answers, where the project is connected already. */
	ask(
		api: OpeningReads<History>,
		{ projectId, id }: ConversationView,
		readBox: () => Box,
		engine?: number,
	): void {
		if (this.over) return
		this.over = true
		let read: Box | undefined
		const box = () => {
			read ??= readBox()
			return read
		}
		const asked: typeof this.asked = {
			projectId,
			sessionId: id,
			engine,
			history: api.openConversation(projectId, id),
			providers: api.providers(projectId, id),
			ready: api.readyConversation?.(projectId, id) ?? Promise.resolve(),
			box,
			events: [],
		}
		this.asked = asked
		this.drawable = asked
		// A refusal is said by the opening, which asks again; a pane that never opens it says nothing.
		let answered = false
		const tell = (history: History | null) => {
			if (this.drawable === asked)
				this.tell(history ? { projectId, sessionId: id, history } : undefined)
		}
		void asked.history.then(
			(history) => {
				answered = true
				tell(history)
			},
			() => {
				// Main waits only so long for a project: one still connecting has refused nothing.
				if (asked.engine === undefined) return
				answered = true
				tell(null)
			},
		)
		// Only an engine that is being started has something to tell before it answers.
		const early = engine === undefined ? api.firstRead?.(projectId, id) : undefined
		void early?.then(
			(history) => {
				if (history && !answered) tell(history)
			},
			() => undefined,
		)
		void asked.providers.catch(() => undefined)
		void asked.ready.then(box).catch(() => undefined)
	}
	/** Every event the pane hears, in the order main sent them. */
	heard(event: DesktopEvent): void {
		const { asked, drawable } = this
		if (!drawable) return
		if (event.kind === 'connection') {
			const { id, status, trusted, lost, connection } = event.project
			if (id !== drawable.projectId) return
			const another = drawable.engine !== undefined && connection !== drawable.engine
			if (lost || status === 'error' || another || (status === 'ready' && !trusted)) this.forget()
			else if (status === 'ready') drawable.engine = connection
		} else if (event.kind === 'providers-changed') this.asked = undefined
		else if (conversationOf(event) === drawable.sessionId) {
			if (event.kind === 'conversation-released') this.forget()
			else if (asked && asked.events.length < MOST_EVENTS) asked.events.push(event)
			else this.asked = undefined
		}
	}
	private forget(): void {
		this.asked = undefined
		if (!this.drawable) return
		this.drawable = undefined
		this.tell(undefined)
	}
	/** What the pane started with is left: whatever opens here now is asked for when it opens. */
	drop(): void {
		this.over = true
		this.forget()
	}
	/** The answers for this conversation, for one opening; nothing is asked ahead after it. */
	take({ projectId, id }: ConversationView): AskedAhead<History, Box> | undefined {
		const { asked, drawable } = this
		this.over = true
		this.asked = undefined
		if (drawable?.sessionId !== id || drawable.projectId !== projectId) this.forget()
		return asked?.sessionId === id && asked.projectId === projectId ? asked : undefined
	}
}
