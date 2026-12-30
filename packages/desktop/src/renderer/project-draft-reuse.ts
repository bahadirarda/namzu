import type { ConversationView } from '../shared/protocol.js'

/**
 * The draft this window last opened for a project, while it has not been sent: it exists, belongs
 * to the project, has no message and no turn running. Text typed into it, or files attached,
 * do not make it another conversation: New is where that text waits, so going back to New after
 * a visit to a past conversation returns to the same draft instead of an empty one.
 * Switching to a project then returns to that draft instead of creating another conversation
 * (a native session and a synchronous save) that nobody ever prompts.
 */
export function reusableProjectDraft({
	candidate,
	projectId,
	conversations,
	thread,
}: {
	candidate: string | undefined
	projectId: string
	conversations: readonly Pick<ConversationView, 'id' | 'projectId' | 'palId' | 'replied'>[]
	thread: { messages: readonly unknown[]; running: boolean } | undefined
}): string | undefined {
	if (!candidate) return undefined
	const view = conversations.find((item) => item.id === candidate)
	if (!view || view.projectId !== projectId || view.palId || view.replied) return undefined
	if (thread && (thread.messages.length > 0 || thread.running)) return undefined
	return candidate
}

/**
 * The conversation a pane may take for a project's draft: the one it opened last, else the newest
 * empty one. One in another pane or window (`elsewhere`) is that one's, and cannot be shown here too.
 */
export function draftCandidate(
	remembered: string | undefined,
	conversations: Parameters<typeof emptyProjectConversation>[0],
	projectId: string,
	elsewhere: ReadonlySet<string>,
): string | undefined {
	if (remembered !== undefined && !elsewhere.has(remembered)) return remembered
	return emptyProjectConversation(
		conversations.filter((item) => !elsewhere.has(item.id)),
		projectId,
	)
}

/** The title a conversation keeps until its first message names it. */
export const EMPTY_CONVERSATION_TITLE = 'New conversation'

/** The newest conversation of the project that was never written in, if one exists. */
export function emptyProjectConversation(
	conversations: readonly Pick<
		ConversationView,
		'id' | 'projectId' | 'palId' | 'title' | 'updatedAt' | 'overview'
	>[],
	projectId: string,
): string | undefined {
	let best: (typeof conversations)[number] | undefined
	for (const item of conversations) {
		// The project's own chat is never taken for a draft, whatever its project is called.
		if (item.projectId !== projectId || item.palId || item.overview) continue
		if (item.title !== EMPTY_CONVERSATION_TITLE) continue
		if (!best || item.updatedAt > best.updatedAt) best = item
	}
	return best?.id
}

/**
 * Makes a project's first conversation and hands it to `arrive`, with sending held for the whole
 * time. The composer would otherwise be usable while the conversation is made, and a message sent
 * in that gap makes its own conversation, so the landing would put the empty one in front of it
 * (and of any permission card it asks for). `hold(true)` is set before the conversation is asked
 * for and `hold(false)` after it arrived or failed; when a newer navigation took over, that
 * navigation owns the hold and nothing here touches it.
 */
export async function landWithSendHeld<T>({
	hold,
	current,
	make,
	arrive,
}: {
	hold: (held: boolean) => void
	current: () => boolean
	make: () => Promise<T>
	arrive: (made: T) => void
}): Promise<void> {
	hold(true)
	try {
		const made = await make()
		if (!current()) return
		arrive(made)
	} finally {
		if (current()) hold(false)
	}
}

/**
 * What happens when a project's first conversation arrives. `opened` is the project's chat, which
 * shows itself and says so; anything else is shown by `show`. The words and files of the box `from`
 * go to `box`.
 */
export function arriveWithBox({
	target,
	from,
	box,
	carry,
	opened,
	show,
}: {
	target: string
	from: string
	box: string
	carry: (from: string, to: string) => void
	opened: (target: string) => boolean
	show: () => void
}): void {
	// Owed first: the chat shows itself, and what was typed while the project connected moves with it.
	carry(from, box)
	if (!opened(target)) show()
}

/** The box a folder was picked from, and the navigation it still belongs to. */
export type PickedBox = { owner: string; generation: number }

/**
 * Starts a try at adding the picked folder, which is a navigation of its own. The box goes along
 * unless the person went elsewhere since, and stays with the open form, so that a try after a refused
 * one still finds it.
 */
export function startFolderTry(
	box: PickedBox | undefined,
	navigation: { current: number },
): { source: string | undefined; generation: number } {
	const kept = box?.generation === navigation.current ? box : undefined
	const generation = ++navigation.current
	if (kept) kept.generation = generation
	return { source: kept?.owner, generation }
}

/**
 * The box whose words and files go along to a chat that opens by itself. None once a message from it
 * is on its way: the files belong to that message.
 */
export function boxToTakeAlong(
	from: string | undefined,
	sending: ReadonlySet<string>,
): string | undefined {
	return from && !sending.has(from) ? from : undefined
}

/**
 * Box moves run one after the other, so that each reads what the one before left. A move asked of a
 * quiet queue starts at once: a held send asks what moved in the same commit.
 */
export function boxMoveQueue(): ((move: () => Promise<void>) => Promise<void>) & {
	/** A move is on its way. */
	busy: () => boolean
} {
	let tail: Promise<void> | undefined
	const queued = (move: () => Promise<void>) => {
		const run = tail ? tail.then(move) : move()
		const settled: Promise<void> = run
			.catch(() => undefined)
			.then(() => {
				if (tail === settled) tail = undefined
			})
		tail = settled
		return run
	}
	return Object.assign(queued, { busy: () => tail !== undefined })
}
