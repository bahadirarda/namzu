/**
 * Which conversations work in a worktree of their own, and where it is.
 *
 * The engine decides this and keeps it beside the conversation's log. The app keeps a copy of the
 * answer because the Files pane, the terminal tabs and the sidebar read the folder without asking an
 * engine. It lives in a file of its own: the saved conversations file refuses a field it does not
 * know, so an older Namzu would not read it.
 */
import { mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { renameResilientSync, temporaryPathFor } from '@namzu/sdk'

export interface ConversationCheckout {
	/** The top of the worktree. */
	path: string
	/** The folder in it that stands for the project folder: the conversation works there. */
	folder: string
	/** The worktree's short name. */
	label: string
	/** The branch it was made on. */
	branch: string
	/** The branch it started from, when one was checked out or chosen. */
	baseBranch?: string
}

/** What is said for a worktree that was removed or is no longer this repository's. */
export const WORKTREE_MISSING = 'The worktree no longer exists.'

const text = (value: unknown, maximum = 4096): string | undefined =>
	typeof value === 'string' && value.length > 0 && value.length <= maximum && !value.includes('\0')
		? value
		: undefined

/** What an engine said of a conversation's worktree, or a saved entry; undefined when unreadable. */
export function readCheckout(
	value: unknown,
	/** Where the engine's answer does not name the folder, where the project stands in the copy. */
	folderIn?: (path: string) => string,
): ConversationCheckout | undefined {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
	const found = value as Record<string, unknown>
	const path = text(found.path)
	const label = text(found.label, 255)
	const branch = text(found.branch, 255)
	if (!path || !isAbsolute(path) || !label || !branch) return undefined
	const folder = text(found.folder) ?? folderIn?.(path)
	if (!folder || !within(folder, path)) return undefined
	const baseBranch = text(found.baseBranch, 255)
	return { path, folder, label, branch, ...(baseBranch ? { baseBranch } : {}) }
}

function within(folder: string, root: string): boolean {
	const rest = relative(root, folder)
	return rest === '' || (rest !== '..' && !rest.startsWith(`..${sep}`) && !isAbsolute(rest))
}

function real(path: string): string {
	try {
		return realpathSync.native(path)
	} catch {
		return resolve(path)
	}
}

/** The same place in the copy that `project` has in the work tree it is in. */
export function placeInCopy(project: string, copy: string): string {
	const folder = real(project)
	let top = folder
	for (;;) {
		try {
			statSync(join(top, '.git'))
			return join(copy, relative(top, folder))
		} catch {
			const above = dirname(top)
			if (above === top) return copy
			top = above
		}
	}
}

/**
 * Where a file named in the project folder is in the worktree, when the worktree has it. One that
 * is elsewhere, or that the worktree does not have, stays the name it was.
 */
export function pathInWorktree(path: string, project: string, folder: string): string | undefined {
	const target = real(path)
	if (within(target, real(folder)) || !within(target, real(project))) return undefined
	const moved = join(folder, relative(real(project), target))
	try {
		statSync(moved)
		return moved
	} catch {
		return undefined
	}
}

/**
 * Whether the folder is still there and still a linked worktree that its repository knows. Asked
 * before every read and write of it: a copy that is gone is said to be gone, and nothing goes to
 * the project folder instead.
 */
export function checkoutPresent(checkout: Pick<ConversationCheckout, 'path' | 'folder'>): boolean {
	try {
		if (!statSync(checkout.folder).isDirectory()) return false
		const link = join(checkout.path, '.git')
		const named = /^gitdir:\s*(.+)$/m.exec(readFileSync(link, 'utf8'))?.[1]?.trim()
		if (!named) return false
		const admin = resolve(checkout.path, named)
		const back = readFileSync(join(admin, 'gitdir'), 'utf8').trim()
		return realpathSync(resolve(admin, back)) === realpathSync(link)
	} catch {
		return false
	}
}

export class ConversationCheckoutStore {
	private readonly entries = new Map<string, ConversationCheckout>()

	constructor(
		/** Absent, nothing is kept past this run. */
		private readonly file: string | undefined,
		private readonly onError?: (error: unknown) => void,
	) {
		if (!file) return
		let saved: string
		try {
			saved = readFileSync(file, 'utf8')
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== 'ENOENT') onError?.(error)
			return
		}
		try {
			const parsed = JSON.parse(saved) as { version?: unknown; conversations?: unknown }
			if (
				parsed?.version !== 1 ||
				!parsed.conversations ||
				typeof parsed.conversations !== 'object'
			)
				throw new Error('Unreadable worktree list.')
			for (const [id, value] of Object.entries(parsed.conversations)) {
				const checkout = readCheckout(value)
				if (checkout) this.entries.set(id, checkout)
			}
		} catch (error) {
			onError?.(error)
			// Kept aside, not written over: the engine says again which conversation has a worktree.
			try {
				renameSync(file, `${file}.unread`)
			} catch (renameError) {
				onError?.(renameError)
			}
		}
	}

	get(sessionId: string): ConversationCheckout | undefined {
		return this.entries.get(sessionId)
	}

	/** Every conversation recorded in the same worktree, this one aside. */
	sharing(sessionId: string): string[] {
		const path = this.entries.get(sessionId)?.path
		if (!path) return []
		return [...this.entries]
			.filter(([id, item]) => id !== sessionId && item.path === path)
			.map(([id]) => id)
	}

	/**
	 * Throws when it cannot be written down, so the caller stops what it was doing. The entry stays
	 * for this run all the same: the engine works in the worktree already.
	 */
	set(sessionId: string, checkout: ConversationCheckout): void {
		this.entries.set(sessionId, { ...checkout })
		this.write()
	}

	/** Kept for this run even when it cannot be written down: what the engine already did. */
	note(sessionId: string, checkout: ConversationCheckout): void {
		this.entries.set(sessionId, { ...checkout })
		try {
			this.write()
		} catch (error) {
			this.onError?.(error)
		}
	}

	delete(sessionId: string): void {
		if (!this.entries.delete(sessionId)) return
		try {
			this.write()
		} catch (error) {
			this.onError?.(error)
		}
	}

	private write(): void {
		if (!this.file) return
		mkdirSync(dirname(this.file), { recursive: true })
		const temporary = temporaryPathFor(this.file)
		writeFileSync(
			temporary,
			JSON.stringify({ version: 1, conversations: Object.fromEntries(this.entries) }),
			{ mode: 0o600 },
		)
		renameResilientSync(temporary, this.file, { cleanup: true })
	}
}
