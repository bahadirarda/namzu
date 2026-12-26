/**
 * What a folder's own files start by themselves, entry by entry, and whether the person said yes.
 *
 * Trusting a folder is not reading every later version of it: a pull can add a hook or a tool
 * server command to the folder's settings, its skills or its agent files. So each entry runs only
 * once approved, and the approval is for what the entry said then. A changed entry waits again.
 * The approval covers the declaration, not the contents of a script it calls.
 *
 * What was already there when this check began is not asked about: in a folder trusted by then,
 * an entry whose file has not changed since is taken as approved, once, and recorded.
 */

import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

import type { ShellHookEvent } from '@namzu/sdk'

import { isGuardHookEvent } from '../../config/hook-common-shape.js'
import { hookIdentity } from '../../config/hook-layers.js'
import type { HookEntry, HooksConfig } from '../../config/schema.js'
import {
	answerSettingsEntries,
	answeredAs,
	fingerprintMcpServer,
	settingsAnswers,
	settingsBaseline,
} from '../mcp/project-approval.js'
import { projectFolderOf } from '../worktrees/copy-registry.js'
import { readTrustedDirsAtStateRoot, trustedByDirectories } from './store.js'

/** The event name a folder's `worktrees.setupCommand` is approved under. */
export const WORKTREE_SETUP_EVENT = 'worktree_setup'

/** `settings` for the folder's config files; a skill or an agent file is a unit of its own. */
export type ProjectEntryUnit = 'settings' | `skill ${string}` | `agent ${string}`

export interface ProjectEntry {
	/** `hook:<fingerprint>` or `server:<name>`. */
	readonly key: string
	/** What an approval is bound to. */
	readonly fingerprint: string
	readonly unit: ProjectEntryUnit
	readonly kind: 'hook' | 'server'
	/** A hook's event, in the kernel's spelling. */
	readonly event?: string
	/** A tool server's name. */
	readonly name?: string
	/** The whole of what it runs or reaches, on one line. Never an environment value or a header. */
	readonly runs: string
	/** The file that declares it. */
	readonly file: string
}

/** `waiting`: new or changed, and not yet answered. `off`: the person turned it off. */
export type ProjectEntryState = 'approved' | 'waiting' | 'off'

export interface JudgedProjectEntry extends ProjectEntry {
	readonly state: ProjectEntryState
}

/** The address without credentials or a query, which can carry a token. */
function plainAddress(url: string): string {
	try {
		const parsed = new URL(url)
		return `${parsed.protocol}//${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname}`
	} catch {
		return url.split(/[?#]/)[0] ?? url
	}
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** What an entry runs depends on the variables it starts with: their names are shown, never values. */
function setting(runs: string, env: unknown): string {
	if (env === null || typeof env !== 'object' || Array.isArray(env)) return runs
	const names = Object.keys(env)
	return names.length > 0 ? `${runs} (sets ${names.join(', ')})` : runs
}

function describeHook(entry: HookEntry): string {
	if (entry.type === 'http') return oneLine(`POST ${plainAddress(entry.url)}`)
	if (entry.type === 'prompt') return oneLine(`asks the model: ${entry.prompt}`)
	if (entry.type === 'mcp_tool')
		return oneLine(`calls the tool ${entry.tool} on the server ${entry.server}`)
	return setting(oneLine([entry.command, ...(entry.args ?? [])].join(' ')), entry.env)
}

function describeServer(spec: unknown): string {
	if (spec === null || typeof spec !== 'object') return 'unknown'
	const { command, args, url, env } = spec as {
		command?: unknown
		args?: unknown
		url?: unknown
		env?: unknown
	}
	if (typeof command === 'string' && command.length > 0) {
		const rest = Array.isArray(args) ? args.filter((arg) => typeof arg === 'string') : []
		return setting(oneLine([command, ...rest].join(' ')), env)
	}
	return typeof url === 'string' && url.length > 0 ? plainAddress(url) : 'unknown'
}

export function projectHookEntry(
	unit: ProjectEntryUnit,
	file: string,
	event: string,
	entry: HookEntry,
): ProjectEntry {
	const fingerprint = createHash('sha256')
		.update(JSON.stringify([unit, hookIdentity(event, entry)]))
		.digest('hex')
	return {
		key: `hook:${fingerprint}`,
		fingerprint,
		unit,
		kind: 'hook',
		event,
		// A setup command is shell lines: each break is marked, so two never read as one.
		runs:
			event === WORKTREE_SETUP_EVENT && entry.type === 'command'
				? entry.command.trim().replace(/\r?\n/g, ' ⏎ ')
				: describeHook(entry),
		file,
	}
}

export function projectServerEntry(file: string, name: string, spec: unknown): ProjectEntry {
	return {
		key: `server:${name}`,
		fingerprint: fingerprintMcpServer(spec),
		unit: 'settings',
		kind: 'server',
		name,
		runs: describeServer(spec),
		file,
	}
}

/** Neither the file nor a link to it was written, moved or created after `since`. */
function unchangedSince(file: string, since: number): boolean {
	try {
		const target = statSync(file)
		const link = lstatSync(file)
		return (
			Math.max(target.mtimeMs, target.ctimeMs, target.birthtimeMs, link.mtimeMs, link.ctimeMs) <=
			since
		)
	} catch {
		return false
	}
}

/**
 * The main checkout of a git worktree, so a worktree does not ask again about what was answered
 * there. Proven from the main checkout's side: its own `.git/worktrees` has to name `cwd`.
 */
function mainCheckoutOf(cwd: string): string | undefined {
	try {
		const link = readFileSync(join(cwd, '.git'), 'utf8')
		const gitdir = /^gitdir:\s*(.+)$/m.exec(link)?.[1]?.trim()
		if (!gitdir) return undefined
		const dir = resolve(cwd, gitdir)
		const back = readFileSync(join(dir, 'gitdir'), 'utf8').trim()
		if (realpathSync(resolve(dir, back)) !== realpathSync(join(cwd, '.git'))) return undefined
		const common = resolve(dir, readFileSync(join(dir, 'commondir'), 'utf8').trim())
		if (basename(common) !== '.git' || dirname(dir) !== join(common, 'worktrees')) return undefined
		return dirname(common)
	} catch {
		// A normal checkout's `.git` is a directory; no `.git` at all is no worktree.
		return undefined
	}
}

/** The entries of the hooks a skill or an agent file carries. */
export function carriedHookEntries(
	unit: ProjectEntryUnit,
	file: string,
	hooks: HooksConfig,
): readonly ProjectEntry[] {
	return Object.entries(hooks).flatMap(([event, entries]) =>
		((entries ?? []) as readonly HookEntry[]).map((entry) =>
			projectHookEntry(unit, file, event, entry),
		),
	)
}

/** What the person's answers leave of the hooks a project's skill or agent file carries. */
export interface CarriedHooksAnswer {
	/** The hooks approved as they read now. */
	readonly hooks: HooksConfig
	/** How many are held back: new, changed or turned off. */
	readonly held: number
	/**
	 * The guarding events that have a hook held back. A skill or an agent does not run without
	 * its guard; any other hook held back costs only that hook.
	 */
	readonly guards: readonly string[]
}

export function judgeCarriedHooks(
	namzuHome: string,
	cwd: string,
	unit: ProjectEntryUnit,
	file: string,
	hooks: HooksConfig,
): CarriedHooksAnswer {
	const approved = new Set(
		judgeProjectEntries(namzuHome, cwd, unit, carriedHookEntries(unit, file, hooks))
			.filter((entry) => entry.state === 'approved')
			.map((entry) => entry.key),
	)
	const kept: Record<string, HookEntry[]> = {}
	const guards: string[] = []
	let held = 0
	for (const [event, list] of Object.entries(hooks)) {
		const entries = (list ?? []) as readonly HookEntry[]
		const passed = entries.filter((entry) =>
			approved.has(projectHookEntry(unit, file, event, entry).key),
		)
		if (passed.length > 0) kept[event] = passed
		if (passed.length === entries.length) continue
		held += entries.length - passed.length
		if (isGuardHookEvent(event as ShellHookEvent)) guards.push(event)
	}
	return { hooks: kept as HooksConfig, held, guards }
}

/**
 * Each entry of one unit with the person's answer for it in `cwd`. `unused` are entries the
 * folder declares that are not in use now (a profile nobody selected): what was already there
 * when this check began covers them too, so selecting one later asks nothing about it.
 */
export function judgeProjectEntries(
	namzuHome: string,
	cwd: string,
	unit: ProjectEntryUnit,
	entries: readonly ProjectEntry[],
	unused: readonly ProjectEntry[] = [],
): readonly JudgedProjectEntry[] {
	if (entries.length === 0) return []
	const baseline = settingsBaseline(namzuHome, () => readTrustedDirsAtStateRoot(namzuHome))
	let { approved, off } = settingsAnswers(namzuHome, cwd)
	const seen = `baseline:${unit}`
	if (baseline && !approved[seen] && trustedByDirectories(cwd, baseline.trusted)) {
		// What is in use comes last: one answer is kept per key, and it is for what runs now.
		const already = [...unused, ...entries].filter(
			(entry) =>
				// A setup command is new: nobody could have seen one before this check.
				entry.event !== WORKTREE_SETUP_EVENT &&
				!off[entry.key] &&
				!answeredAs(off, entry) &&
				unchangedSince(entry.file, baseline.since),
		)
		try {
			answerSettingsEntries(namzuHome, cwd, 'run', [...already, { key: seen, fingerprint: 'seen' }])
			;({ approved, off } = settingsAnswers(namzuHome, cwd))
		} catch {
			// Not recorded: what was there still runs, and is looked at again next time.
			approved = {
				...approved,
				...Object.fromEntries(already.map((entry) => [entry.key, entry.fingerprint])),
			}
		}
	}
	// A worktree asks nothing its main checkout answered; a conversation copy also
	// nothing its project folder did. An entry that reads differently there asks.
	const project = projectFolderOf(cwd)
	const elsewhere = [mainCheckoutOf(cwd), project === cwd ? undefined : project]
		.filter((folder): folder is string => folder !== undefined)
		.map((folder) => settingsAnswers(namzuHome, folder))
	return entries.map((entry) => {
		const state: ProjectEntryState = answeredAs(off, entry)
			? 'off'
			: answeredAs(approved, entry)
				? 'approved'
				: elsewhere.some((there) => answeredAs(there.off, entry))
					? 'off'
					: elsewhere.some((there) => answeredAs(there.approved, entry))
						? 'approved'
						: 'waiting'
		return { ...entry, state }
	})
}
