/**
 * What the mini window lists: the conversations that need the person, failed, have a reply nobody
 * has read, or are working, in that order, newest first. Pure: no window, no clock of its own, no
 * Electron. Main reads each conversation's own state and this says what it is.
 */
import type { ResolvedBrand } from '@namzu/sdk/brand/text'
import { type ConversationGlyph, conversationThreadGlyph } from './conversation-status.js'
import { type ThreadState, threadPhase } from './projection.js'
import type {
	ConversationView,
	PermissionResponse,
	PermissionView,
	ProjectView,
} from './protocol.js'

export type MiniStatus = 'waiting' | 'failed' | 'ready' | 'running'

/** A conversation as main holds it, handed over for the list. */
export interface MiniSource {
	view: ConversationView
	thread: ThreadState
	/** The requests it waits on the person for, the one its card shows first. */
	waiting: readonly PermissionView[]
	/** A turn finished while no window showed it. */
	unread: boolean
	/** When its last reply ended or its request arrived, where that was seen while the app was up. */
	since?: number
	project?: ProjectView | undefined
}

export interface MiniItem {
	sessionId: string
	title: string
	status: MiniStatus
	/** The same mark and words the sidebar gives this conversation. */
	glyph: ConversationGlyph
	/** One line: what it is doing, what it said, or what went wrong. */
	subtitle?: string
	/** What Dismiss puts away: this turn, or this request. */
	key: string
	/** The request its card shows, where it waits. */
	request?: PermissionView
	/** How many it holds, for the card's "1 of n". */
	requests: number
	folder?: string
	projectName?: string
	noProject?: boolean
	/** The engine keeps a "don't ask again" for this conversation. */
	conversationAllowance: boolean
	/** A project chat with threads: its standing yes covers them. */
	threadsToo?: boolean
}

export interface MiniView {
	items: MiniItem[]
	palNames: [string, string][]
	/** Pals at work on their messages now. */
	palRunning: string[]
	/** Every conversation that still exists, listed or not. */
	known: string[]
	/** The brand pack's words and mark; null without one. */
	brand: ResolvedBrand | null
}

export interface MiniApi {
	read(): Promise<MiniView>
	onChanged(listener: () => void): () => void
	/** Throws with the words for the person where the answer did not get through. */
	respond(sessionId: string, requestId: string, response: PermissionResponse): Promise<void>
	answer(sessionId: string, requestId: string, response: unknown): Promise<void>
	send(sessionId: string, text: string): Promise<void>
	/** Brings Namzu forward on this conversation. */
	open(sessionId: string): void
	dismiss(sessionId: string, key: string): void
	/** How big the content is, so the window is no bigger. */
	resize(width: number, height: number): void
}

const HOUR = 60 * 60 * 1000
/** How long each kind stays listed after its reply ended or its request arrived. */
export const MINI_LIFETIME_MS: Readonly<Record<Exclude<MiniStatus, 'running'>, number>> = {
	waiting: 24 * HOUR,
	failed: HOUR,
	ready: 7 * 24 * HOUR,
}

const ORDER: Readonly<Record<MiniStatus, number>> = {
	waiting: 0,
	failed: 1,
	ready: 2,
	running: 3,
}

/** The window's own size limits, in points. */
export const MINI_WIDTH = 384
export const MINI_MAX_HEIGHT = 400

const SUBTITLE_MAX = 160

/** One line of plain words from what a reply or an error says. */
export function miniLine(text: string | undefined): string | undefined {
	const line = (text ?? '')
		.replace(/```[\s\S]*?(```|$)/g, ' ')
		.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
		.replace(/(\*\*|__|`|~~)/g, '')
		.replace(/\s+/g, ' ')
		.trim()
	if (!line) return undefined
	return line.length > SUBTITLE_MAX ? `${line.slice(0, SUBTITLE_MAX - 1).trimEnd()}…` : line
}

function working(thread: ThreadState): string {
	for (let index = thread.activeToolIds.length - 1; index >= 0; index -= 1) {
		const tool = thread.tools[thread.activeToolIds[index] as string]
		if (tool?.status === 'pending') {
			const title = miniLine(tool.title)
			if (title) return title
		}
	}
	if (thread.activity?.line) return miniLine(thread.activity.line) ?? 'Working'
	return threadPhase(thread) === 'thinking' ? 'Thinking' : 'Working'
}

function lastReply(thread: ThreadState): string | undefined {
	for (let index = thread.messages.length - 1; index >= 0; index -= 1) {
		const message = thread.messages[index]
		if (!message || message.hidden) continue
		if (message.role === 'user') return undefined
		const line = miniLine(message.text)
		if (line) return line
	}
	return undefined
}

function statusOf(source: MiniSource): MiniStatus | undefined {
	const { thread } = source
	if (source.waiting.length > 0) return 'waiting'
	if (thread.running && thread.stopReason === undefined) return 'running'
	if (thread.error) return 'failed'
	if (source.unread) return 'ready'
	return undefined
}

function itemOf(source: MiniSource, status: MiniStatus): MiniItem {
	const { view, thread, project } = source
	const request = status === 'waiting' ? source.waiting[0] : undefined
	const subtitle =
		status === 'running'
			? working(thread)
			: status === 'failed'
				? miniLine(thread.error)
				: status === 'ready'
					? lastReply(thread)
					: undefined
	const folder = view.worktree?.folder ?? project?.path
	return {
		sessionId: view.id,
		title: miniLine(view.title) ?? 'New conversation',
		status,
		glyph: conversationThreadGlyph(
			{
				permissions: source.waiting,
				running: status === 'running',
				...(status === 'failed' && thread.error ? { error: thread.error } : {}),
			},
			status === 'ready',
		),
		...(subtitle ? { subtitle } : {}),
		key: request ? `${thread.turn}:${request.id}` : `${thread.turn}`,
		...(request ? { request } : {}),
		requests: source.waiting.length,
		...(folder ? { folder } : {}),
		...(project && !project.isChat ? { projectName: project.name } : {}),
		...(project?.isChat ? { noProject: true } : {}),
		conversationAllowance: !view.palId && (view.harness ?? 'namzu') === 'namzu',
		...(view.overview ? { threadsToo: true } : {}),
	}
}

/**
 * What the mini window remembers beside the conversations. One that finished while the person was
 * in another application is new to them, also where Namzu had it in front and so counted it as
 * read, and stays new until they see it. A lifetime counts from the reply's end or the request's
 * arrival, which the conversation's own date does not say.
 */
export class MiniMemory {
	private readonly unseen = new Set<string>()
	private readonly endedAt = new Map<string, number>()
	private readonly askedAt = new Map<string, number>()

	/** A reply ended; `looking` says that a Namzu window is the one the person is in. */
	ended(sessionId: string, looking: boolean, now: number): void {
		this.endedAt.set(sessionId, now)
		if (!looking) this.unseen.add(sessionId)
	}

	/** These conversations are in front of the person now. */
	seen(sessionIds: ReadonlySet<string>): void {
		for (const id of sessionIds) this.unseen.delete(id)
	}

	apply(sources: readonly MiniSource[], now: number): MiniSource[] {
		return sources.map((source) => {
			const id = source.view.id
			const { thread } = source
			if (thread.running && thread.stopReason === undefined) this.unseen.delete(id)
			const request = source.waiting[0]?.id
			if (request !== undefined && !this.askedAt.has(request)) this.askedAt.set(request, now)
			const since = request === undefined ? this.endedAt.get(id) : this.askedAt.get(request)
			return {
				...source,
				...(this.unseen.has(id) ? { unread: true } : {}),
				...(since !== undefined ? { since } : {}),
			}
		})
	}
}

/**
 * The listed conversations. One started by a schedule is background work, listed only when it
 * needs the person or failed. A dismissed one stays away until the conversation moves on.
 */
export function miniItems(
	sources: Iterable<MiniSource>,
	dismissed: ReadonlyMap<string, string>,
	now: number,
): MiniItem[] {
	const listed: { item: MiniItem; at: number }[] = []
	for (const source of sources) {
		const status = statusOf(source)
		if (!status) continue
		if (source.view.scheduled && status !== 'waiting' && status !== 'failed') continue
		const at = Math.max(Date.parse(source.view.updatedAt) || 0, source.since ?? 0)
		if (status !== 'running' && at && now - at > MINI_LIFETIME_MS[status]) continue
		const item = itemOf(source, status)
		const was = dismissed.get(item.sessionId)
		// A conversation whose history was let go counts no turns; it has not moved on.
		if (was !== undefined && (was === item.key || (source.thread.turn === 0 && !item.request)))
			continue
		listed.push({ item, at })
	}
	return listed
		.sort((a, b) => ORDER[a.item.status] - ORDER[b.item.status] || b.at - a.at)
		.map(({ item }) => item)
}
