/**
 * Which `/` commands and skills the person used last, so the menu lists the
 * ones they use first: `<home>/command-usage.json`.
 *
 * The record is the last {@link COMMAND_USAGE_KEEP} uses, names only, newest
 * last; how often a name appears in it is its rank. A window and not a total,
 * so a habit that changed stops holding the top of the menu.
 *
 * Two terminals write it: a use is added under the file's lock to what is on
 * disk then, and the file is replaced whole through a temporary name. Nothing
 * here is allowed to break a command: a file that is missing, too large or not
 * what this code writes reads as empty, and a use that cannot be saved is
 * dropped.
 */

import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { lockPathFor, withFileLockSync } from '@namzu/sdk'

import { namzuHomePath } from '../integrations/state/home.js'

/** Uses remembered; older ones are forgotten. */
export const COMMAND_USAGE_KEEP = 50
/** A larger file is not one this code wrote. */
const MAX_FILE_BYTES = 1024 * 1024
const LOCK_ATTEMPTS = 10
const LOCK_WAIT_MS = 10

/** What the terminal reads at its start and writes at each use. */
export interface CommandUsageStore {
	/** The remembered uses, oldest first. */
	read(): readonly string[]
	record(name: string): void
}

export function commandUsagePath(home?: string): string {
	return join(namzuHomePath(home), 'command-usage.json')
}

export function readCommandUsage(path: string): readonly string[] {
	try {
		const stat = statSync(path)
		// Only an ordinary file is read: opening a pipe left at the path would never return.
		if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return []
		const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
		if (typeof parsed !== 'object' || parsed === null) return []
		const { v, recent } = parsed as { v?: unknown; recent?: unknown }
		if (v !== 1 || !Array.isArray(recent)) return []
		// A record with an entry that is not a name is damaged as a whole.
		if (!recent.every((name) => typeof name === 'string' && name.length > 0)) return []
		return (recent as string[]).slice(-COMMAND_USAGE_KEEP)
	} catch {
		return []
	}
}

/** `recent` with one more use of `name`, still bounded. */
export function withCommandUse(recent: readonly string[], name: string): readonly string[] {
	return [...recent, name].slice(-COMMAND_USAGE_KEEP)
}

/** How often each name appears among the remembered uses. */
export function commandUseCounts(recent: readonly string[]): ReadonlyMap<string, number> {
	const counts = new Map<string, number>()
	for (const name of recent) counts.set(name, (counts.get(name) ?? 0) + 1)
	return counts
}

function pause(): void {
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, LOCK_WAIT_MS)
}

export function recordCommandUse(path: string, name: string): void {
	try {
		mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
		withFileLockSync(
			lockPathFor(path),
			() => {
				const next = { v: 1, recent: withCommandUse(readCommandUsage(path), name) }
				const temp = `${path}.${randomUUID()}.tmp`
				try {
					writeFileSync(temp, `${JSON.stringify(next)}\n`, { mode: 0o600 })
					renameSync(temp, path)
				} catch (error) {
					rmSync(temp, { force: true })
					throw error
				}
			},
			{ attempts: LOCK_ATTEMPTS, wait: pause },
		)
	} catch {
		// Not worth interrupting a command for: the menu keeps the order it had.
	}
}

/**
 * The file-backed store. Where `persist` says no (the person keeps no prompt
 * history, or a session started this process) the file is neither read nor
 * written, and the order follows this run's uses only. It is asked once.
 */
export function fileCommandUsage(options: {
	readonly persist: () => boolean
	readonly path?: string
}): CommandUsageStore {
	const path = options.path ?? commandUsagePath()
	let answer: boolean | undefined
	const persist = (): boolean => {
		answer ??= options.persist()
		return answer
	}
	return {
		read: () => (persist() ? readCommandUsage(path) : []),
		record: (name) => {
			if (persist()) recordCommandUse(path, name)
		},
	}
}
