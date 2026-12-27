/**
 * Single hooks a person turned off from `/hooks`: their own, and the entries
 * plugins ship. Kept in `~/.namzu/hooks-off.json` by what the entry says and who
 * declares it, so the same entry stays off after a restart and a changed one is
 * a new hook again. The managed file's hooks are never in it: nothing here turns
 * those off. A folder's own entries are answered in the approvals record instead
 * (`folder-entries.ts`); the open session holds those off itself.
 */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { pluginIdentity } from '../integrations/plugins/settings.js'
import { resolveNamzuHome } from '../integrations/state/home.js'
import {
	readFailureReason,
	saveStateFile,
	unreadableStateFile,
	withStateFileLock,
} from '../integrations/state/state-file.js'
import { hookIdentity } from './hook-layers.js'
import type { HookEntry } from './schema.js'

/**
 * Who declares an entry: a config file, a skill's or an agent's file (`carried:`
 * with `skill <name>` or `agent <name>`), or a plugin by its installation.
 */
export type HookOwner = 'config' | `carried:${string}` | `plugin:${string}`

/** The owner of a plugin's entries: this installation, however its folder was reached. */
export function pluginHookOwner(
	plugin: Parameters<typeof pluginIdentity>[0] & { readonly projectPath?: string | undefined },
): HookOwner {
	const project = plugin.projectPath === undefined ? '' : `@${plugin.projectPath}`
	let rootDir = plugin.rootDir
	try {
		if (rootDir !== undefined) rootDir = realpathSync(rootDir)
	} catch {
		// A folder that is gone keeps the name it was reached by.
	}
	const identity = pluginIdentity({ ...plugin, ...(rootDir !== undefined ? { rootDir } : {}) })
	return `plugin:${identity}${project}`
}

export function hookOffKey(owner: HookOwner, event: string, entry: HookEntry): string {
	return createHash('sha256')
		.update(JSON.stringify([owner, hookIdentity(event, entry)]))
		.digest('hex')
}

/** `root` is the Namzu home itself, where one is not the default. */
export function hooksOffPath(root = resolveNamzuHome()): string {
	return join(root, 'hooks-off.json')
}

function parseOff(text: string): Set<string> {
	const off = (JSON.parse(text) as { off?: unknown } | null)?.off
	if (!Array.isArray(off) || off.some((key) => typeof key !== 'string'))
		throw new Error('it has no "off" list')
	return new Set(off as string[])
}

let read: { path: string; stamp: string; off: ReadonlySet<string> } | undefined

/** Why the record cannot be read; undefined when it can, or there is none. */
export function hooksOffProblem(root?: string): string | undefined {
	const path = hooksOffPath(root)
	if (!existsSync(path)) return undefined
	try {
		parseOff(readFileSync(path, 'utf8'))
		return undefined
	} catch (error) {
		return `The hooks you turned off could not be read from ${path} (${readFailureReason(error)}), so they run.`
	}
}

/**
 * The entries turned off. Asked at every hook event, so the file is read again
 * only when it changed. One that stops reading keeps what it last said; one
 * never read turns nothing off, and {@link hooksOffProblem} says so.
 */
export function readHooksOff(root?: string): ReadonlySet<string> {
	const path = hooksOffPath(root)
	try {
		const stat = statSync(path)
		const stamp = `${stat.mtimeMs}:${stat.size}`
		if (read?.path !== path || read.stamp !== stamp)
			read = { path, stamp, off: parseOff(readFileSync(path, 'utf8')) }
		return read.off
	} catch {
		// No file at all is nothing turned off.
		return read?.path === path && existsSync(path) ? read.off : new Set()
	}
}

export function isHookOff(key: string, root?: string): boolean {
	return readHooksOff(root).has(key)
}

/** Turn one entry off or on for good. Throws when the record cannot be read or written. */
export function setHookOff(key: string, off: boolean, root = resolveNamzuHome()): void {
	const path = hooksOffPath(root)
	withStateFileLock(path, () => {
		let keys = new Set<string>()
		if (existsSync(path)) {
			try {
				keys = parseOff(readFileSync(path, 'utf8'))
			} catch (error) {
				throw unreadableStateFile(path, readFailureReason(error), root)
			}
		}
		if (off) keys.add(key)
		else keys.delete(key)
		saveStateFile(path, `${JSON.stringify({ off: [...keys].sort() }, null, 2)}\n`, { home: root })
	})
	read = undefined
}
