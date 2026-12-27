/**
 * The worktree of one conversation: making it, finding it again, and removing it
 * only when nothing would be lost.
 *
 * The conversation keeps the project folder for its history, its place in the
 * list and what the person has said about the project. Its tools work in the
 * copy. Which copy is one small file beside the session's log, read at every
 * open; a conversation that has one never works in the project folder instead.
 */

import { execFile } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import { type SessionId, type SessionPaths, hostGitEnv } from '@namzu/sdk'
import { LEGACY_LOCAL_CONFIG_FILE, LOCAL_SETTINGS_FILE } from '../../config/project-files.js'
import type { NamzuCliConfig } from '../../config/schema.js'
import type { WorktreeSettings } from '../../config/worktree-settings.js'
import { gitTracksIn } from '../../permissions/local-settings.js'
import { COPY_MEMORY_FILE, registerConversationCopy } from './copy-registry.js'
import { openWorktreeHookRuntime } from './hook-host.js'
import { type ManagedWorktrees, type PreparedWorktree, openManagedWorktrees } from './managed.js'
import { readWorktreeSettings } from './settings.js'

const run = promisify(execFile)

const RECORD_NAME = 'worktree.json'

export interface ConversationCheckout {
	readonly version: 1
	readonly label: string
	/** The top of the copy. */
	readonly path: string
	readonly branch: string
	/** The branch it was on when its folder was removed, when not `branch`. */
	readonly on?: string
	/** The branch it started from, when one was checked out or chosen. */
	readonly baseBranch?: string
	/** The commit it started at. */
	readonly baseCommit: string
	/** The repository's main checkout. */
	readonly repoRoot: string
	/** A `worktree_create` hook made the folder: it is never removed here. */
	readonly hook?: true
}

/** A failure whose message is the sentence the person reads. */
export class ConversationCheckoutError extends Error {
	constructor(
		message: string,
		readonly missing = false,
	) {
		super(message)
		this.name = 'ConversationCheckoutError'
	}
}

export const WORKTREE_MISSING = 'The worktree no longer exists.'

type HookConfig = Pick<
	NamzuCliConfig,
	'plugins' | 'hooks' | 'disableHooks' | 'hooksManagedOnly' | 'worktrees'
>

export interface CheckoutOptions {
	/** The project folder the conversation belongs to, canonical. */
	readonly project: string
	/** The project's configuration, for its `worktree_create` hooks. */
	readonly config: HookConfig
	readonly say: (line: string) => void
	/** An exact state root; absent, the application's own. */
	readonly stateRoot?: string
	/** Told what a worktree was given when one is made or put back. */
	readonly prepared?: (prepared: PreparedWorktree) => void
}

async function git(cwd: string, ...args: string[]): Promise<string> {
	const { stdout } = await run('git', ['-C', cwd, ...args], {
		env: hostGitEnv(),
	})
	return stdout.replace(/\r?\n$/u, '')
}

function gitReason(cause: unknown): string {
	// The kernel's backend wraps what Git said.
	const wrapped = (cause as { details?: { cause?: unknown } }).details?.cause
	if (wrapped !== undefined) return gitReason(wrapped)
	const stderr = (cause as { stderr?: unknown }).stderr
	const text = typeof stderr === 'string' && stderr.trim() ? stderr : ''
	if (text)
		return text
			.trim()
			.split(/\s*\n\s*/)
			.join(' ')
	return cause instanceof Error ? cause.message : String(cause)
}

function record(value: unknown): ConversationCheckout | undefined {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
	const found = value as Record<string, unknown>
	const text = (key: string) => typeof found[key] === 'string' && found[key] !== ''
	if (found.version !== 1) return undefined
	if (!['label', 'path', 'branch', 'baseCommit', 'repoRoot'].every(text)) return undefined
	return found as unknown as ConversationCheckout
}

/**
 * The copy a session was given, or `undefined` when it was given none. A file
 * that is there and cannot be read is a failure, not "none".
 */
export function readCheckoutRecord(sessionDir: string): ConversationCheckout | undefined {
	let text: string
	try {
		text = readFileSync(join(sessionDir, RECORD_NAME), 'utf8')
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
		throw new ConversationCheckoutError(
			`Namzu could not read which worktree this conversation works in: ${gitReason(error)}`,
		)
	}
	let parsed: unknown
	try {
		parsed = JSON.parse(text)
	} catch {
		parsed = undefined
	}
	const found = record(parsed)
	if (!found)
		throw new ConversationCheckoutError(
			`Namzu could not read which worktree this conversation works in: ${join(sessionDir, RECORD_NAME)} is damaged.`,
		)
	return found
}

/** Bind a session to a copy; also how a fork takes its source's. */
export async function writeCheckoutRecord(
	sessionDir: string,
	checkout: ConversationCheckout,
): Promise<void> {
	await mkdir(sessionDir, { recursive: true, mode: 0o700 })
	const path = join(sessionDir, RECORD_NAME)
	const staging = `${path}.${process.pid}.tmp`
	try {
		await writeFile(staging, `${JSON.stringify(checkout, null, 2)}\n`, {
			mode: 0o600,
		})
		await rename(staging, path)
	} finally {
		await rm(staging, { force: true })
	}
}

/**
 * What `path` is to the project's repository: a linked worktree of it, proven
 * from the repository's side, or nothing.
 */
async function verified(
	path: string,
	project: string,
): Promise<{ sourceRoot: string; gitCommonDirectory: string; folder: string } | undefined> {
	try {
		const sourceRoot = realpathSync(await git(project, 'rev-parse', '--show-toplevel'))
		const common = realpathSync(
			await git(project, 'rev-parse', '--path-format=absolute', '--git-common-dir'),
		)
		const copy = realpathSync(path)
		if (copy === sourceRoot) return undefined
		const named = /^gitdir:\s*(.+)$/m.exec(readFileSync(join(copy, '.git'), 'utf8'))?.[1]?.trim()
		if (!named) return undefined
		const admin = realpathSync(resolve(copy, named))
		if (dirname(admin) !== join(common, 'worktrees')) return undefined
		const back = readFileSync(join(admin, 'gitdir'), 'utf8').trim()
		if (realpathSync(resolve(admin, back)) !== realpathSync(join(copy, '.git'))) return undefined
		return {
			sourceRoot,
			gitCommonDirectory: common,
			folder: join(copy, relative(sourceRoot, realpathSync(project))),
		}
	} catch {
		return undefined
	}
}

function isDirectory(path: string): boolean {
	try {
		return statSync(path).isDirectory()
	} catch {
		return false
	}
}

/**
 * The folder the conversation works in, after checking that the copy is still
 * this repository's. From then on this process treats it as the project's copy.
 */
export async function openConversationCheckout(
	project: string,
	checkout: ConversationCheckout,
): Promise<string> {
	const found = await verified(checkout.path, project)
	if (!found) throw new ConversationCheckoutError(WORKTREE_MISSING, true)
	if (!isDirectory(found.folder))
		throw new ConversationCheckoutError(
			`The folder ${relative(found.sourceRoot, project)} is not in this worktree.`,
		)
	// What the copy's branch tracks, asked of the copy itself and again at every open.
	const committed = new Set(
		[LEGACY_LOCAL_CONFIG_FILE, LOCAL_SETTINGS_FILE].filter((name) =>
			gitTracksIn(found.folder, name),
		),
	)
	// A memory file the project tracks is the repository's too: a branch without it has none,
	// and nothing is written into the main checkout's tracked file.
	if (
		[found.folder, checkout.path, project, found.sourceRoot].some((folder) =>
			gitTracksIn(folder, COPY_MEMORY_FILE),
		)
	)
		committed.add(COPY_MEMORY_FILE)
	registerConversationCopy({
		copyRoot: checkout.path,
		sourceRoot: found.sourceRoot,
		gitCommonDirectory: found.gitCommonDirectory,
		committedLocal: committed,
	})
	return found.folder
}

/**
 * The copy a session works in, checked and registered, or `undefined` for a
 * session with none. A copy that is gone throws: nothing falls back to the
 * project folder.
 */
export async function conversationCopy(
	project: string,
	sessionDir: string,
): Promise<{ readonly folder: string; readonly checkout: ConversationCheckout } | undefined> {
	const checkout = readCheckoutRecord(sessionDir)
	if (!checkout) return undefined
	return {
		folder: await openConversationCheckout(project, checkout),
		checkout,
	}
}

/**
 * The settings for work on a copy that already has its place: where new copies
 * go does not matter to it, and that folder may be out of reach by now.
 */
function placedSettings(): WorktreeSettings {
	const { location: _, ...settings } = readWorktreeSettings()
	return settings
}

/** The manager the project's worktrees go through, with its hooks; closed with `close`. */
async function manager(
	options: CheckoutOptions,
	settings?: WorktreeSettings,
): Promise<{ managed: ManagedWorktrees; close(): Promise<void> }> {
	const runtime = await openWorktreeHookRuntime(options.config, options.project, options.say)
	try {
		const managed = await openManagedWorktrees(options.project, {
			...(options.stateRoot === undefined ? {} : { stateRoot: options.stateRoot }),
			...(settings === undefined ? {} : { settings }),
			...(runtime.hooks ? { hooks: runtime.hooks.host } : {}),
			onNotice: options.say,
		})
		return { managed, close: () => runtime.close().catch(() => undefined) }
	} catch (cause) {
		await runtime.close().catch(() => undefined)
		throw cause
	}
}

/**
 * Whether a conversation that works in `project` has a worktree to move into: a Git checkout with a
 * commit that is not itself a linked worktree.
 */
export async function canMoveIntoWorktree(project: string): Promise<boolean> {
	try {
		const [own, common] = await Promise.all([
			git(project, 'rev-parse', '--absolute-git-dir'),
			git(project, 'rev-parse', '--path-format=absolute', '--git-common-dir'),
			git(project, 'rev-parse', '-q', '--verify', 'HEAD^{commit}'),
			// The move needs a folder of files, which Git's own folder is not.
			git(project, 'rev-parse', '--show-toplevel'),
		])
		return resolve(project, own) === resolve(project, common)
	} catch {
		return false
	}
}

/**
 * Make a copy for a conversation and record it in its session directory. It
 * starts at the tip of `baseBranch`, at HEAD with `fromHead`, or where the
 * worktree settings say. Nothing is left behind when it fails.
 */
export async function createConversationCheckout(
	options: CheckoutOptions & {
		readonly sessionDir: string
		readonly baseBranch?: string
		readonly fromHead?: boolean
	},
): Promise<ConversationCheckout> {
	const { project, baseBranch, fromHead } = options
	try {
		await git(project, 'rev-parse', '--show-toplevel')
	} catch (cause) {
		throw new ConversationCheckoutError(gitReason(cause))
	}
	await git(project, 'rev-parse', '-q', '--verify', 'HEAD^{commit}').catch(() => {
		throw new ConversationCheckoutError('The current branch has no commits yet.')
	})
	const current = await git(project, 'symbolic-ref', '-q', '--short', 'HEAD').catch(() => '')
	const { managed, close } = await manager(options)
	try {
		const made = await managed.create(undefined, {
			...(baseBranch === undefined ? {} : { baseBranch }),
			...(fromHead ? { fromHead } : {}),
		})
		const hook = made.madeByHook === true
		// A hook's folder is taken only when it is a worktree of this repository.
		const found = await verified(made.path, project)
		if (!found || !isDirectory(found.folder)) {
			const why = !found
				? `${made.path} is not a worktree of this repository.`
				: `The folder ${relative(found.sourceRoot, project)} is not in the chosen branch.`
			if (hook) throw new ConversationCheckoutError(`${why} It was left in place.`)
			const branch = made.branch
			const baseCommit = made.baseCommit
			const kept = baseCommit
				? await managed.removeIfSafe({ path: made.path, branch, baseCommit })
				: 'Its starting commit is unknown.'
			throw new ConversationCheckoutError(
				kept === undefined ? why : `${why} The worktree was kept at ${made.path}.`,
			)
		}
		// The remote's default branch was the start when the settings ask for it: not this one.
		const based =
			baseBranch ??
			(!fromHead && options.config.worktrees?.baseRef === 'default' ? undefined : current)
		const checkout: ConversationCheckout = {
			version: 1,
			label: made.label,
			path: realpathSync(made.path),
			branch: hook
				? await git(made.path, 'symbolic-ref', '-q', '--short', 'HEAD').catch(() => made.label)
				: made.branch,
			...(based ? { baseBranch: based } : {}),
			baseCommit: made.baseCommit ?? (await git(made.path, 'rev-parse', 'HEAD')),
			repoRoot: managed.repoRoot,
			...(hook ? { hook: true as const } : {}),
		}
		try {
			await writeCheckoutRecord(options.sessionDir, checkout)
		} catch (cause) {
			if (!hook) await managed.removeIfSafe(checkout)
			throw cause
		}
		if (made.files)
			options.prepared?.({
				files: made.files,
				notes: made.notes ?? [],
				...(made.setup ? { setup: made.setup } : {}),
			})
		return checkout
	} catch (cause) {
		if (cause instanceof ConversationCheckoutError) throw cause
		throw new ConversationCheckoutError(gitReason(cause))
	} finally {
		await close()
	}
}

/** Put a missing copy back on the branch it was on, or at the commit it started from. */
export async function restoreConversationCheckout(
	options: CheckoutOptions,
	checkout: ConversationCheckout,
): Promise<void> {
	if (await verified(checkout.path, options.project)) return
	if (checkout.hook)
		throw new ConversationCheckoutError(
			`${checkout.path} was made by a worktree_create hook; Namzu cannot make it again.`,
		)
	const { managed, close } = await manager(options, placedSettings())
	try {
		// Restored whether or not anyone asks what it was given.
		const prepared = await managed.restore(checkout)
		options.prepared?.(prepared)
	} catch (cause) {
		throw new ConversationCheckoutError(gitReason(cause))
	} finally {
		await close()
	}
}

/**
 * The other sessions of the project recorded in the same copy: a fork works in
 * its source's.
 */
export function sessionsSharingCheckout(
	projectDir: string,
	path: string,
	except: string,
): string[] {
	if (!existsSync(projectDir)) return []
	const found: string[] = []
	for (const entry of readdirSync(projectDir, { withFileTypes: true })) {
		if (!entry.isDirectory() || entry.name === except) continue
		try {
			if (readCheckoutRecord(join(projectDir, entry.name))?.path === path) found.push(entry.name)
		} catch {
			// A record nobody can read may name this copy: count it.
			found.push(basename(entry.name))
		}
	}
	return found
}

/** The branch the folder at `path` is on; none while detached. */
export async function branchOn(path: string): Promise<string | undefined> {
	return git(path, 'symbolic-ref', '-q', '--short', 'HEAD').catch(() => undefined)
}

/**
 * Remove a copy and its untouched branch. Answers why it was kept, or
 * `undefined` once it is gone. A copy a hook made stays where it is. The
 * branch it was on is noted in the records of `sessionDirs` that name it, so
 * that a restore goes back there.
 */
export async function removeConversationCheckout(
	options: CheckoutOptions,
	checkout: ConversationCheckout,
	sessionDirs: readonly string[],
): Promise<string | undefined> {
	if (checkout.hook) return 'A worktree_create hook made it.'
	const exists = existsSync(checkout.path)
	// Something else at that path is not this conversation's to remove.
	if (exists && !(await verified(checkout.path, options.project)))
		return 'It is not this repository’s worktree any more.'
	const on = exists ? await branchOn(checkout.path) : undefined
	const { managed, close } = await manager(options, placedSettings())
	try {
		const kept = await managed.removeIfSafe(checkout)
		if (kept === undefined && on !== undefined) await noteBranch(sessionDirs, checkout, on)
		return kept
	} catch (cause) {
		return gitReason(cause)
	} finally {
		await close()
	}
}

/** Writes the branch a removed worktree was on into the records that name it. */
export async function noteBranch(
	sessionDirs: readonly string[],
	checkout: ConversationCheckout,
	on: string,
): Promise<void> {
	for (const dir of sessionDirs) {
		try {
			const found = readCheckoutRecord(dir)
			if (found?.path !== checkout.path) continue
			const { on: _, ...rest } = found
			await writeCheckoutRecord(dir, on === found.branch ? rest : { ...rest, on })
		} catch {
			// A record that cannot be rewritten restores to the copy's own branch.
		}
	}
}

/**
 * Publish that a session works in the copy, so nothing removes it meanwhile.
 * Answers the release.
 */
export async function holdConversationCheckout(
	project: string,
	checkout: ConversationCheckout,
	holder: string,
	folder: string,
	stateRoot?: string,
): Promise<() => Promise<void>> {
	const managed = await openManagedWorktrees(project, {
		...(stateRoot === undefined ? {} : { stateRoot }),
		settings: placedSettings(),
	})
	return managed.holdPath(checkout.path, holder, folder)
}

/**
 * A terminal works in the folder it was started in, so it does not take up a
 * conversation that works in a worktree of its own.
 */
export function refuseConversationWithCheckout(
	sessions: { readonly paths?: Pick<SessionPaths, 'sessionDir'> },
	sessionId: SessionId,
): void {
	let sessionDir: string | undefined
	try {
		sessionDir = sessions.paths?.sessionDir({ sessionId })
	} catch {
		// Not an id a folder is kept under.
		return
	}
	const checkout = sessionDir === undefined ? undefined : readCheckoutRecord(sessionDir)
	if (checkout)
		throw new ConversationCheckoutError(
			`This conversation works in its own worktree at ${checkout.path}. Open it in the desktop app.`,
		)
}
