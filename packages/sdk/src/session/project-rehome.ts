import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rmdir, unlink, writeFile } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import {
	type ProjectDocument,
	ProjectDocumentSchema,
	SessionLeaseDocumentSchema,
} from '../types/session/records.js'
import { hashedSlugForCwd, slugForCwd } from './paths.js'

/**
 * Re-homing a project: its folder moved, so everything Namzu keeps for it under
 * `$NAMZU_HOME/projects/<slug>/` (the session logs, memory, plans, file
 * history, the project id) must follow, because the slug is derived from the
 * folder's path and a moved folder would otherwise start from nothing.
 *
 * The steps, each undone if a later one fails:
 *
 * 1. find the project directory whose `project.json` names the old folder;
 * 2. refuse while a session in it holds a live lease, or while git worktrees
 *    live under it (their links hold absolute paths this function does not
 *    rewrite);
 * 3. pick the new slug, which must be free (an empty directory is taken);
 * 4. rename `projects/<old slug>` to `projects/<new slug>` (one atomic rename
 *    on one volume);
 * 5. rewrite `project.json` (new `cwd` and `slug`, same project id), by a
 *    temporary file and a rename;
 * 6. bring the session index up to date (best effort: the index is derived
 *    from the logs and a later open catches up on its own).
 *
 * Session logs are never rewritten: they are append-only and each record
 * carries the hash of the one before it, so `session_started.cwd` keeps
 * recording where the conversation began. Nothing is deleted except an empty
 * directory that stood in the way.
 *
 * A move that was cut short between steps 4 and 5 is finished by calling this again
 * with the same two paths.
 *
 * To undo a completed move, call this again with the two paths swapped.
 */

export interface RehomeProjectOptions {
	/** The resolved `NAMZU_HOME`. */
	readonly home: string
	/** The folder the project lived in, canonical (`realpath`) as `ensureProject` filed it. It need not exist any more. */
	readonly from: string
	/** The folder the project now lives in, canonical. */
	readonly to: string
	/** Clock for lease expiry; tests pin it. */
	readonly now?: () => Date
	/** Bring the session index up to date after the move. Defaults to opening the index and syncing it. */
	readonly syncIndex?: (home: string) => Promise<void>
	/** The directory rename; tests inject a failure here. Defaults to `fs.rename`. */
	readonly rename?: (from: string, to: string) => Promise<void>
}

export type RehomeProjectResult =
	| { readonly status: 'none' }
	| {
			readonly status: 'moved'
			readonly projectId: string
			readonly fromSlug: string
			readonly toSlug: string
			/** False when the index could not be brought up to date; it catches up on its next open. */
			readonly indexRefreshed: boolean
	  }

export type ProjectRehomeFailure = 'busy' | 'worktrees' | 'occupied' | 'invalid' | 'failed'

/** The records were left where they were (any step already taken was undone). */
export class ProjectRehomeError extends Error {
	override readonly name = 'ProjectRehomeError'
	constructor(
		readonly reason: ProjectRehomeFailure,
		message: string,
		options?: { cause?: unknown },
	) {
		super(message, options)
	}
}

function code(error: unknown): string | undefined {
	return (error as NodeJS.ErrnoException | undefined)?.code
}

async function readDocument(file: string): Promise<ProjectDocument | null> {
	let raw: string
	try {
		raw = await readFile(file, 'utf8')
	} catch (error) {
		if (code(error) === 'ENOENT') return null
		throw error
	}
	try {
		const parsed = ProjectDocumentSchema.safeParse(JSON.parse(raw))
		return parsed.success ? parsed.data : null
	} catch {
		return null
	}
}

async function entries(dir: string): Promise<string[] | null> {
	try {
		return await readdir(dir)
	} catch (error) {
		if (code(error) === 'ENOENT' || code(error) === 'ENOTDIR') return null
		throw error
	}
}

/** True when a session below `dir` (its children included) holds a lease that has not expired. */
async function holdsLiveLease(dir: string, now: Date): Promise<boolean> {
	for (const name of (await entries(dir)) ?? []) {
		const session = join(dir, name)
		let raw: string | undefined
		try {
			raw = await readFile(join(session, 'lease.json'), 'utf8')
		} catch (error) {
			if (code(error) !== 'ENOENT' && code(error) !== 'ENOTDIR') throw error
		}
		if (raw !== undefined) {
			try {
				const lease = SessionLeaseDocumentSchema.safeParse(JSON.parse(raw))
				if (lease.success && Date.parse(lease.data.expiresAt) > now.getTime()) return true
			} catch {
				// A lease that cannot be read holds nothing.
			}
		}
		if (await holdsLiveLease(join(session, 'subagents'), now)) return true
	}
	return false
}

async function writeDocument(
	file: string,
	text: string,
	move: (from: string, to: string) => Promise<void>,
): Promise<void> {
	const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`
	await writeFile(temporary, text, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
	try {
		await move(temporary, file)
	} catch (error) {
		await unlink(temporary).catch(() => undefined)
		throw error
	}
}

async function defaultSyncIndex(home: string): Promise<void> {
	const { openSessionIndex } = await import('../store/session-index/index.js')
	const index = await openSessionIndex({ home })
	try {
		await index.sync(home)
	} finally {
		index.close()
	}
}

/**
 * Move the records of the project that lived in `from` so they belong to `to`.
 * Returns `{ status: 'none' }` when Namzu has no records for `from` (nothing to
 * move) and throws {@link ProjectRehomeError} when it must not or could not.
 */
export async function rehomeProject(options: RehomeProjectOptions): Promise<RehomeProjectResult> {
	const { home } = options
	const move = options.rename ?? rename
	const now = (options.now ?? (() => new Date()))()
	if (!isAbsolute(options.from) || !isAbsolute(options.to)) {
		throw new ProjectRehomeError('invalid', 'Both folders must be absolute paths.')
	}
	const from = resolve(options.from)
	const to = resolve(options.to)
	if (from === to) throw new ProjectRehomeError('invalid', 'The folder did not move.')

	const projects = join(home, 'projects')
	let oldSlug: string | undefined
	let oldDocument: ProjectDocument | undefined
	let oldFileText = ''
	for (const slug of [slugForCwd(from), hashedSlugForCwd(from)]) {
		const found = await readDocument(join(projects, slug, 'project.json'))
		if (found !== null && found.cwd === from) {
			oldSlug = slug
			oldDocument = found
			oldFileText = await readFile(join(projects, slug, 'project.json'), 'utf8')
			break
		}
	}
	if (oldSlug === undefined || oldDocument === undefined) {
		// A move that stopped after the directory was renamed and before `project.json` was
		// rewritten (a crash, a power cut) leaves the records under the new name still naming
		// the old folder: finish that one step.
		for (const slug of [slugForCwd(to), hashedSlugForCwd(to)]) {
			const file = join(projects, slug, 'project.json')
			const half = await readDocument(file)
			if (half === null || half.cwd !== from) continue
			await writeDocument(file, `${JSON.stringify({ ...half, cwd: to, slug })}\n`, move)
			let refreshed = true
			try {
				await (options.syncIndex ?? defaultSyncIndex)(home)
			} catch {
				refreshed = false
			}
			return {
				status: 'moved',
				projectId: half.projectId,
				fromSlug: half.slug,
				toSlug: slug,
				indexRefreshed: refreshed,
			}
		}
		return { status: 'none' }
	}
	const oldDir = join(projects, oldSlug)

	if (await holdsLiveLease(oldDir, now)) {
		throw new ProjectRehomeError('busy', 'A conversation in this project is still running.')
	}
	if (((await entries(join(oldDir, 'worktrees'))) ?? []).length > 0) {
		throw new ProjectRehomeError(
			'worktrees',
			'This project has git worktrees under Namzu, which hold the old folder path.',
		)
	}

	let newSlug: string | undefined
	for (const slug of [slugForCwd(to), hashedSlugForCwd(to)]) {
		const dir = join(projects, slug)
		const present = await entries(dir)
		if (present === null) {
			newSlug = slug
			break
		}
		if (present.length === 0) {
			await rmdir(dir)
			newSlug = slug
			break
		}
		const other = await readDocument(join(dir, 'project.json'))
		if (other !== null && other.cwd === to) {
			throw new ProjectRehomeError('occupied', 'Namzu already has records for the new folder.')
		}
	}
	if (newSlug === undefined) {
		throw new ProjectRehomeError('occupied', 'No record name is free for the new folder.')
	}
	const newDir = join(projects, newSlug)

	await mkdir(projects, { recursive: true })
	const undo: Array<() => Promise<void>> = []
	try {
		await move(oldDir, newDir)
		undo.push(() => rename(newDir, oldDir))
		const next: ProjectDocument = { ...oldDocument, cwd: to, slug: newSlug }
		const file = join(newDir, 'project.json')
		await writeDocument(file, `${JSON.stringify(next)}\n`, move)
		undo.push(() => writeDocument(file, oldFileText, rename))
	} catch (error) {
		for (const step of undo.reverse()) await step().catch(() => undefined)
		throw new ProjectRehomeError('failed', 'The records could not be moved.', { cause: error })
	}

	let indexRefreshed = true
	try {
		await (options.syncIndex ?? defaultSyncIndex)(home)
	} catch {
		indexRefreshed = false
	}
	return {
		status: 'moved',
		projectId: oldDocument.projectId,
		fromSlug: oldSlug,
		toSlug: newSlug,
		indexRefreshed,
	}
}
