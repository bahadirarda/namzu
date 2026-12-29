import { conversationThreadGlyph } from '../shared/conversation-status.js'
import { PROJECT_PAUSED_ERROR } from '../shared/project-settings-protocol.js'
import type { ThreadState } from '../shared/projection.js'
import type { ConversationView, ProjectView } from '../shared/protocol.js'

/** The keys a project menu item answers to while the menu is open, as the item shows them. */
export const PROJECT_MENU_KEYS = {
	pin: 'P',
	edit: 'E',
	open: 'O',
	archive: 'A',
} as const

export type ProjectMenuKey = keyof typeof PROJECT_MENU_KEYS

/** "Open in File Explorer", "Reveal in Finder" or "Open in File Manager", by the computer it runs on. */
export function openFolderLabel(platform: string): string {
	if (/^win/i.test(platform)) return 'Open in File Explorer'
	if (/^mac/i.test(platform)) return 'Reveal in Finder'
	return 'Open in File Manager'
}

/** "1 conversation", "7 conversations", or "100+ conversations" when older ones are not listed. */
export function chatCountLabel(count: number, more = false): string {
	return more
		? `${count}+ conversations`
		: count === 1
			? '1 conversation'
			: `${count} conversations`
}

/** A long path with its middle cut out, keeping the drive or root and the last folders. */
export function middleEllipsis(path: string, limit = 44): string {
	const letters = [...path]
	if (letters.length <= limit) return path
	const tail = Math.ceil((limit - 1) * 0.6)
	const head = limit - 1 - tail
	return `${letters.slice(0, head).join('')}…${letters.slice(letters.length - tail).join('')}`
}

export interface ProjectCardModel {
	name: string
	chats: string
	path: string
	pinned: boolean
	/** What the conversations inside need from the person, in words; absent when nothing does. */
	attention?: string
}

export type ProjectAttentionKind = 'waiting' | 'error' | 'running' | 'unread'

/** What a project's conversations say together, raised to the project row. */
export interface ProjectAttention {
	kind: ProjectAttentionKind
	/** How many conversations are in that state. */
	count: number
	/** The sentence for the hover card, the mark's tooltip and screen readers. */
	label: string
}

function plural(count: number, one: string, many: string): string {
	return count === 1 ? one : `${count} ${many}`
}

/**
 * The one state a set of a project's conversations comes to. A conversation waiting for the person (an
 * approval or a question) wins over a running one, then a failed turn, then a new reply. It reads the
 * same projected state as each conversation's own mark, so the two never disagree. With the marks
 * turned off in Settings the project has none either.
 */
export function projectAttention(
	rows: readonly ConversationView[],
	threads: Readonly<Record<string, ThreadState>>,
	unread: ReadonlySet<string> | undefined,
	marksOn = true,
): ProjectAttention | undefined {
	if (!marksOn) return undefined
	const counts = { waiting: 0, running: 0, error: 0, unread: 0 }
	for (const row of rows) {
		const kind = conversationThreadGlyph(threads[row.id], unread?.has(row.id) ?? false).kind
		if (kind === 'permission' || kind === 'question') counts.waiting += 1
		else if (kind === 'running') counts.running += 1
		else if (kind === 'error') counts.error += 1
		else if (kind === 'unread') counts.unread += 1
	}
	if (counts.waiting > 0)
		return {
			kind: 'waiting',
			count: counts.waiting,
			label: plural(
				counts.waiting,
				'A conversation is waiting for you',
				'conversations are waiting for you',
			),
		}
	if (counts.running > 0)
		return {
			kind: 'running',
			count: counts.running,
			label: plural(counts.running, 'A conversation is running', 'conversations are running'),
		}
	if (counts.error > 0)
		return {
			kind: 'error',
			count: counts.error,
			label: plural(counts.error, 'A conversation needs attention', 'conversations need attention'),
		}
	if (counts.unread > 0)
		return {
			kind: 'unread',
			count: counts.unread,
			label: plural(
				counts.unread,
				'A conversation has a new reply',
				'conversations have new replies',
			),
		}
	return undefined
}

export function projectCardModel(input: {
	project: Pick<ProjectView, 'name' | 'path'>
	chatCount: number
	/** The project has older conversations than the ones counted. */
	moreChats?: boolean
	pinned: boolean
	attention?: ProjectAttention
}): ProjectCardModel {
	return {
		name: input.project.name,
		chats: chatCountLabel(input.chatCount, input.moreChats),
		path: middleEllipsis(input.project.path),
		pinned: input.pinned,
		...(input.attention ? { attention: input.attention.label } : {}),
	}
}

/** Whether something was sent in a conversation, as its row or this window knows it. */
function sentIn(item: ConversationView, written: (id: string) => boolean): boolean {
	return !item.unsent || item.replied === true || item.greeted === true || written(item.id)
}

/**
 * Conversations a project counts as its own, as its card shows them: never a Pal's. The project's
 * own chat is one of them once something is in it.
 */
export function projectChats(
	conversations: readonly ConversationView[],
	projectId: string,
	/** Whether this window holds something written in a conversation, or a reply on its way. */
	written: (id: string) => boolean = () => false,
): ConversationView[] {
	return conversations.filter(
		(item) =>
			item.projectId === projectId && !item.palId && (!item.overview || sentIn(item, written)),
	)
}

/**
 * Of those, the ones a project's "Archive conversations" would put in the archive: the ones
 * something was sent in. One never sent in has no log, so nothing of it goes to the archive:
 * counting it would ask about one conversation more than the answer then names. The host leaves
 * such a one in place while its box holds something.
 */
export function archivableChats(
	conversations: readonly ConversationView[],
	projectId: string,
	written: (id: string) => boolean = () => false,
): ConversationView[] {
	return projectChats(conversations, projectId, written).filter((item) => sentIn(item, written))
}

/** Pinned projects first, each group in the order it came in. */
export function pinnedFirst<T extends { path: string }>(
	items: readonly T[],
	pinnedFolders: ReadonlySet<string>,
): T[] {
	const pinned = items.filter((item) => pinnedFolders.has(item.path))
	return [...pinned, ...items.filter((item) => !pinnedFolders.has(item.path))]
}

/** The menu key a keystroke stands for, or none: no modifier, one letter, matching an item. */
export function projectMenuKeyFor(event: {
	key: string
	ctrlKey: boolean
	metaKey: boolean
	altKey: boolean
	shiftKey: boolean
}): ProjectMenuKey | undefined {
	if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return undefined
	const letter = event.key.toUpperCase()
	return (Object.keys(PROJECT_MENU_KEYS) as ProjectMenuKey[]).find(
		(name) => PROJECT_MENU_KEYS[name] === letter,
	)
}

export interface ProjectMenuEntry {
	id:
		| 'pin'
		| 'move-up'
		| 'move-down'
		| 'reset-order'
		| 'edit'
		| 'editor'
		| 'open'
		| 'terminal'
		| 'archive'
		| 'archived'
		| 'restart'
		| 'remove'
	label: string
	/** The key that picks it while the menu is open; absent for an item without one. */
	key?: string
	disabled?: boolean
	destructive?: boolean
	/** A rule is drawn above the item. */
	separated?: boolean
}

/**
 * Whether the project's engine failed to start or was lost, which is when restarting it helps. A
 * paused project was stopped on purpose, and a folder that is gone has to be located first.
 */
export function failedToStart(
	project: Pick<ProjectView, 'status' | 'error' | 'missing' | 'reconnecting'>,
): boolean {
	// One being renamed or reconnected by itself is on its way back already.
	if (project.reconnecting) return false
	return project.status === 'error' && !project.missing && project.error !== PROJECT_PAUSED_ERROR
}

/**
 * Whether the project's folder may be opened outside the app: main refuses one that is not trusted,
 * and there is nothing to open for one that is not up or is gone.
 */
export function canOpenProjectFolder(
	project: Pick<ProjectView, 'trusted' | 'status' | 'missing'>,
): boolean {
	return project.trusted && project.status === 'ready' && !project.missing
}

/** The menu's items in the order they are shown, from what the row can do. */
export function projectMenuEntries(can: {
	onPin?: unknown
	pinned?: boolean
	onMoveUp?: unknown
	onMoveDown?: unknown
	onResetOrder?: unknown
	onEdit?: unknown
	onOpenEditor?: unknown
	editorLabel?: string
	onOpenTerminal?: unknown
	onOpenFolder?: unknown
	openFolderLabel?: string
	onArchiveChats?: unknown
	archiveChatsDisabled?: boolean
	onArchived?: unknown
	onRestart?: unknown
}): ProjectMenuEntry[] {
	const entries: ProjectMenuEntry[] = []
	if (can.onPin)
		entries.push({ id: 'pin', label: can.pinned ? 'Unpin' : 'Pin', key: PROJECT_MENU_KEYS.pin })
	if (can.onMoveUp) entries.push({ id: 'move-up', label: 'Move up' })
	if (can.onMoveDown) entries.push({ id: 'move-down', label: 'Move down' })
	if (can.onResetOrder) entries.push({ id: 'reset-order', label: 'Reset order' })
	if (can.onEdit) entries.push({ id: 'edit', label: 'Edit', key: PROJECT_MENU_KEYS.edit })
	if (can.onOpenEditor)
		entries.push({ id: 'editor', label: `Open in ${can.editorLabel ?? 'editor'}` })
	if (can.onOpenFolder)
		entries.push({
			id: 'open',
			label: can.openFolderLabel ?? 'Open in File Manager',
			key: PROJECT_MENU_KEYS.open,
		})
	if (can.onOpenTerminal) entries.push({ id: 'terminal', label: 'Open terminal here' })
	if (can.onArchiveChats)
		entries.push({
			id: 'archive',
			label: 'Archive conversations',
			key: PROJECT_MENU_KEYS.archive,
			...(can.archiveChatsDisabled ? { disabled: true } : {}),
		})
	if (can.onArchived) entries.push({ id: 'archived', label: 'Archived conversations' })
	if (can.onRestart) entries.push({ id: 'restart', label: 'Restart engine' })
	entries.push({
		id: 'remove',
		label: 'Remove project…',
		destructive: true,
		separated: entries.length > 0,
	})
	return entries
}
