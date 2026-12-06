import { dirname, join } from 'node:path'
import { sanitiseFolderName } from './new-project.js'

const SUFFIX_LIMIT = 1000

export type FolderRenamePlan =
	| { kind: 'move'; target: string }
	| { kind: 'keep'; reason: 'not-namzus' | 'same-name' | 'no-free-name' }

/**
 * What a project rename does to its folder. A folder Namzu made takes the new name (made safe
 * and unique beside it); a folder the person chose, or one that already carries that name, keeps
 * its own. Nothing is touched here: the caller moves the folder.
 */
export async function planFolderRename(input: {
	path: string
	name: string
	/** The folder is one Namzu created (see `isNamzuFolder`). */
	owned: boolean
	exists: (path: string) => Promise<boolean>
	/** Windows and macOS compare folder names without case. */
	caseInsensitive?: boolean
}): Promise<FolderRenamePlan> {
	if (!input.owned) return { kind: 'keep', reason: 'not-namzus' }
	const parent = dirname(input.path)
	const base = sanitiseFolderName(input.name)
	const fold = (value: string) => (input.caseInsensitive ? value.toLowerCase() : value)
	for (let n = 1; n <= SUFFIX_LIMIT; n++) {
		const target = join(parent, n === 1 ? base : `${base} ${n}`)
		if (target === input.path) return { kind: 'keep', reason: 'same-name' }
		// Only the letters' case differ on a folder system that ignores case: still a rename.
		if (fold(target) === fold(input.path)) return { kind: 'move', target }
		if (!(await input.exists(target))) return { kind: 'move', target }
	}
	return { kind: 'keep', reason: 'no-free-name' }
}

/** Errors that mean something is using the folder; the folder then keeps its name. */
export function folderIsHeld(error: unknown): boolean {
	const code = (error as NodeJS.ErrnoException | undefined)?.code
	return code === 'EBUSY' || code === 'EPERM' || code === 'EACCES' || code === 'ENOTEMPTY'
}

/** One step of a change that spans several stores, with the way back. */
export interface UndoableStep {
	name: string
	run(): Promise<void> | void
	undo(): Promise<void> | void
}

/**
 * Runs the steps in order. When one fails, every step that finished is undone, newest first,
 * and the failure is returned with the names of any undo that itself failed.
 */
export async function runUndoable(
	steps: readonly UndoableStep[],
): Promise<{ ok: true } | { ok: false; failed: string; error: unknown; undoFailed: string[] }> {
	const done: UndoableStep[] = []
	for (const step of steps) {
		try {
			await step.run()
			done.push(step)
		} catch (error) {
			const undoFailed: string[] = []
			for (const finished of done.reverse()) {
				try {
					await finished.undo()
				} catch {
					undoFailed.push(finished.name)
				}
			}
			return { ok: false, failed: step.name, error, undoFailed }
		}
	}
	return { ok: true }
}

/** What a project rename needs from the app to move a folder Namzu made. */
export interface ProjectFolderMover {
	/** True for a folder Namzu created (see `isNamzuFolder`); only such a folder is renamed. */
	owns(path: string): boolean
	/** The Namzu home that holds the conversation records. */
	home(): string
	/** The folder moved (or moved back): the origin record follows it. */
	moved(from: string, to: string): void
	/** Writes the saved project list again, now that a path changed. */
	saveList(): void
	/** A note kept while the folder moves, so a crash in the middle can be finished at the next start. */
	journal?: {
		begin(entry: { from: string; to: string; name: string }): void
		end(): void
	}
	/** The folder rename itself; tests make it fail here. Defaults to `fs.rename`. */
	rename?(from: string, to: string): Promise<void>
}
