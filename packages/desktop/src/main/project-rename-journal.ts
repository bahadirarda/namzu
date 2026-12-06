import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export interface PendingProjectRename {
	from: string
	to: string
	/** The name the person gave the project. */
	name: string
}

/**
 * A note kept while a project's folder is being moved, so that a crash or a power cut between
 * the folder's rename and the move of its records can be finished (or noticed) at the next
 * start. It exists only for the length of one rename. A missing or damaged file reads as none.
 */
export class ProjectRenameJournal {
	constructor(private readonly file: string) {}
	begin(entry: PendingProjectRename): void {
		mkdirSync(dirname(this.file), { recursive: true })
		const temporary = `${this.file}.${process.pid}.${randomUUID()}.tmp`
		writeFileSync(temporary, JSON.stringify(entry), { mode: 0o600 })
		renameSync(temporary, this.file)
	}
	end(): void {
		rmSync(this.file, { force: true })
	}
	pending(): PendingProjectRename | null {
		try {
			const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<PendingProjectRename>
			return typeof parsed.from === 'string' &&
				typeof parsed.to === 'string' &&
				typeof parsed.name === 'string'
				? { from: parsed.from, to: parsed.to, name: parsed.name }
				: null
		} catch {
			return null
		}
	}
}

export interface RenameRecoveryDeps {
	journal: Pick<ProjectRenameJournal, 'pending' | 'end'>
	exists(path: string): Promise<boolean>
	/** Moves the conversation records of the project in `from` so they belong to `to`; resolves when nothing is left to do. */
	rehome(from: string, to: string): Promise<void>
	/** Brings the name, the origin record and the saved project list along with the folder. */
	followFolder(from: string, to: string, name: string): void
	failed(error: unknown): void
}

/**
 * Finishes a rename that was cut short. The folder either moved (then the records and the
 * stores follow it) or did not (then any records that moved ahead are put back). Anything
 * unexpected leaves the note in place for the next start.
 */
export async function recoverProjectRename(
	deps: RenameRecoveryDeps,
): Promise<'none' | 'forward' | 'back' | 'cleared'> {
	const pending = deps.journal.pending()
	if (!pending) return 'none'
	try {
		const [fromThere, toThere] = await Promise.all([
			deps.exists(pending.from),
			deps.exists(pending.to),
		])
		let outcome: 'forward' | 'back' | 'cleared' = 'cleared'
		if (!fromThere && toThere) {
			await deps.rehome(pending.from, pending.to)
			deps.followFolder(pending.from, pending.to, pending.name)
			outcome = 'forward'
		} else if (fromThere && !toThere) {
			await deps.rehome(pending.to, pending.from)
			outcome = 'back'
		}
		deps.journal.end()
		return outcome
	} catch (error) {
		deps.failed(error)
		return 'none'
	}
}
