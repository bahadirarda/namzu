/**
 * The person's switch for a tool server: off keeps everything about it and starts nothing.
 *
 * Kept in `<namzu home>/mcp-switches.json`, a file of its own, so an older Namzu beside this one
 * goes on with the same settings files and never meets a key it does not know:
 * `{ "version": 1, "off": { "<where the server is defined>": ["<name>", ...] } }`.
 *
 * A switch belongs to where the server is defined, never to its name alone: `your-config`,
 * `this-project:<folder>`, `project-file:<folder>` or `plugin:<plugin id>`. Switching off one
 * project's `files` leaves every other `files` as it was.
 *
 * A list that exists and does not read starts nothing that could be on it: a server the person
 * turned off must not come back because a file is damaged.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
	readFailureReason,
	saveStateFile,
	unreadableStateFile,
	withStateFileLock,
} from '../state/state-file.js'
import { approvalFolderKey } from './project-approval.js'

const FILE_VERSION = 1

export type McpSwitchScope =
	| { readonly origin: 'your-config' }
	| { readonly origin: 'this-project' | 'project-file'; readonly folder: string }
	| { readonly origin: 'plugin'; readonly pluginId: string }

export interface McpSwitches {
	/** Set when the list exists and cannot be read; every server then reads as off. */
	readonly problem?: string
	isOff(scope: McpSwitchScope, name: string): boolean
	/** Equal while no plugin server's switch changed: part of what a conversation is built from. */
	readonly pluginStamp: string
}

export function mcpSwitchesPath(namzuHome: string): string {
	return join(namzuHome, 'mcp-switches.json')
}

function scopeKey(scope: McpSwitchScope): string {
	if (scope.origin === 'your-config') return scope.origin
	if (scope.origin === 'plugin') return `plugin:${scope.pluginId}`
	return `${scope.origin}:${approvalFolderKey(scope.folder)}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

type Read =
	| { readonly state: 'ok'; readonly raw: Record<string, unknown>; readonly off: Table }
	| { readonly state: 'unreadable'; readonly reason: string }

type Table = Readonly<Record<string, readonly string[]>>

function read(path: string): Read {
	let text: string
	try {
		text = readFileSync(path, 'utf8')
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { state: 'ok', raw: {}, off: {} }
		return { state: 'unreadable', reason: readFailureReason(error) }
	}
	// A write cut short before its first byte: nothing in it to keep.
	if (text.trim() === '') return { state: 'ok', raw: {}, off: {} }
	let parsed: unknown
	try {
		parsed = JSON.parse(text)
	} catch (error) {
		return { state: 'unreadable', reason: readFailureReason(error) }
	}
	if (!isRecord(parsed)) return { state: 'unreadable', reason: 'not a list of switches' }
	const { version, off } = parsed
	if (version !== undefined && (typeof version !== 'number' || version > FILE_VERSION))
		return { state: 'unreadable', reason: `version ${String(version)} is newer than this Namzu` }
	if (off !== undefined && !isRecord(off))
		return { state: 'unreadable', reason: 'its "off" entry is not a mapping' }
	const table: Record<string, readonly string[]> = Object.create(null)
	for (const [key, names] of Object.entries(off ?? {})) {
		if (Array.isArray(names))
			table[key] = names.filter((name): name is string => typeof name === 'string')
	}
	return { state: 'ok', raw: parsed, off: table }
}

export function readMcpSwitches(namzuHome: string): McpSwitches {
	const path = mcpSwitchesPath(namzuHome)
	const found = read(path)
	if (found.state === 'unreadable')
		return {
			problem: `The list of tool servers you turned off can't be read (${path}: ${found.reason}), so none starts. Fix the file, or delete it to turn them all on again.`,
			isOff: () => true,
			pluginStamp: 'unreadable',
		}
	return {
		isOff: (scope, name) => found.off[scopeKey(scope)]?.includes(name) === true,
		pluginStamp: JSON.stringify(
			Object.entries(found.off)
				.filter(([key]) => key.startsWith('plugin:'))
				.map(([key, names]) => [key, [...names].sort()])
				.sort(),
		),
	}
}

/** Turns one server on or off. Writes the list and nothing else: nothing is started or contacted. */
export function setMcpServerSwitch(
	namzuHome: string,
	scope: McpSwitchScope,
	name: string,
	on: boolean,
): void {
	const path = mcpSwitchesPath(namzuHome)
	const key = scopeKey(scope)
	withStateFileLock(path, () => {
		const found = read(path)
		if (found.state === 'unreadable') throw unreadableStateFile(path, found.reason, namzuHome)
		const before = found.off[key] ?? []
		if (before.includes(name) === !on) return
		const names = on ? before.filter((entry) => entry !== name) : [...before, name]
		const off: Record<string, readonly string[]> = { ...found.off }
		if (names.length > 0) off[key] = names
		else delete off[key]
		const next = { ...found.raw, version: FILE_VERSION, off }
		saveStateFile(path, `${JSON.stringify(next, null, 2)}\n`, { home: namzuHome })
	})
}

/**
 * For a server that was added or removed: a new entry under an old name starts on. A list that
 * does not read is left as it is, and says so wherever the servers are listed.
 */
export function forgetMcpServerSwitch(
	namzuHome: string,
	scope: McpSwitchScope,
	name: string,
): void {
	try {
		setMcpServerSwitch(namzuHome, scope, name, true)
	} catch {}
}
