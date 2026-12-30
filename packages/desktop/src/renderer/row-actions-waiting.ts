import type { ConversationView, ProjectView } from '../shared/protocol.js'
import type { ListOutcome } from './sidebar-catalogue.js'

/** What this window knows of the conversations and of the projects they belong to. */
export interface Listed {
	conversations: readonly ConversationView[]
	lists: ReadonlyMap<string, ListOutcome>
	projects: readonly ProjectView[]
}

/**
 * What a remembered row has become: the conversation its project lists, still on its way while that
 * project has not answered, or gone when the project has not got it or cannot answer.
 */
export function rowNow(
	view: Pick<ConversationView, 'id' | 'projectId'>,
	{ conversations, lists, projects }: Listed,
): ConversationView | 'waiting' | 'gone' {
	const live = conversations.find((item) => item.id === view.id)
	if (live) return live
	const owner = projects.find((item) => item.id === view.projectId)
	return lists.has(view.projectId) ||
		!owner ||
		owner.missing ||
		owner.status === 'error' ||
		(owner.status === 'ready' && !owner.trusted)
		? 'gone'
		: 'waiting'
}

interface Waiting {
	/** The rows one press was for: one, or several selected. */
	rows: ConversationView[]
	kind: string
	run: (live: ConversationView[]) => void
}

/** What asks the person something more, in a dialog or in the row: one at a time. */
const ASKING: ReadonlySet<string> = new Set(['rename', 'move-project', 'move-worktree', 'delete'])

const sameRows = (a: Waiting, b: Waiting) =>
	a.rows.length === b.rows.length && a.rows.every((row, index) => row.id === b.rows[index]?.id)

/**
 * What a person did to rows whose project has not listed them yet. Each is carried out on its own
 * rows once those are listed, whatever was pressed after it; only the same action on the same rows
 * takes the place of the one before.
 */
export class RowActionsWaiting {
	private items: Waiting[] = []

	add(action: Waiting): void {
		this.items = this.items.filter((item) => item.kind !== action.kind || !sameRows(item, action))
		this.items.push(action)
	}

	/**
	 * Takes out what can go now, in the order it was asked for, and what never can. `asking` says that
	 * the person is being asked something: what would ask as well stays for later.
	 */
	take(listed: Listed, asking = false): { ready: (() => void)[]; gone: ConversationView[] } {
		const ready: (() => void)[] = []
		const gone: ConversationView[] = []
		let asked = asking
		this.items = this.items.filter(({ rows, kind, run }) => {
			const now = rows.map((view) => rowNow(view, listed))
			if (now.includes('waiting')) return true
			const live = now.filter((item): item is ConversationView => typeof item !== 'string')
			if (live.length && ASKING.has(kind)) {
				if (asked) return true
				asked = true
			}
			gone.push(...rows.filter((_view, index) => now[index] === 'gone'))
			if (live.length) ready.push(() => run(live))
			return false
		})
		return { ready, gone }
	}
}
