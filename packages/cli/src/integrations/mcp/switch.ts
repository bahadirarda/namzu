/**
 * The person's switch for a tool server: off keeps everything about it and starts nothing.
 *
 * Kept in `<namzu home>/mcp-switches.json`, a file of its own, so an older Namzu beside this one
 * goes on with the same settings files and never meets a key it does not know:
 * `{ "version": 1, "off": { "<where the server is defined>": ["<name>", ...] } }`.
 *
 * A switch belongs to where the server is defined, never to its name alone: `your-config` (or
 * `profile:<name>` for one of your profiles), `private:<folder>` (yours, for that folder only),
 * `this-project:<folder>#<settings file>` (with `#profile:<name>` for a profile of that file; `local`
 * stands for the folder's local file, under either of its names), `project-file:<folder>`,
 * `plugin:<plugin id>` for a plugin installed for you, or `plugin:<plugin id>@<folder>#<record>` for
 * one installed for a folder (`project` or `local`). Switching off one project's `files` leaves every
 * other `files` as it was. A plugin's server is listed under the name the
 * plugin declares, not the name shown, which can change when another plugin comes or goes.
 *
 * A list that exists and does not read starts nothing that could be on it: a server the person
 * turned off must not come back because a file is damaged.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { AgentSession } from '../../tui/agent.js'
import {
	readFailureReason,
	saveStateFile,
	unreadableStateFile,
	withStateFileLock,
} from '../state/state-file.js'
import { projectFolderOf } from '../worktrees/copy-registry.js'
import { approvalFolderKey } from './project-approval.js'
import type { McpServerSpec } from './servers.js'

const FILE_VERSION = 1

/** What the terminal says of a server that is off, and where its switch is. */
export const TURNED_OFF_WORDS =
	'turned off. Turn it on with /mcp enable, namzu mcp enable or in the desktop app under Plugins.'

export type McpSwitchScope =
	| { readonly origin: 'your-config'; readonly profile?: string }
	| { readonly origin: 'private' | 'project-file'; readonly folder: string }
	| {
			readonly origin: 'this-project'
			readonly folder: string
			/** The settings file that defines it, and the profile of that file when one does. */
			readonly file?: string
			readonly profile?: string
	  }
	| {
			readonly origin: 'plugin'
			readonly pluginId: string
			/** The folder it is installed for; absent for one installed for the person. */
			readonly folder?: string
			/** Which of the folder's installation records applies. */
			readonly record?: 'project' | 'local'
	  }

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

/** Where one plugin's server is switched, and under which name. */
export function pluginSwitchOf(server: {
	readonly pluginId: string
	readonly server: string
	readonly folder?: string
	readonly record?: 'project' | 'local'
}): readonly [McpSwitchScope, string] {
	const { pluginId, folder, record } = server
	return [
		{ origin: 'plugin', pluginId, ...(folder ? { folder } : {}), ...(record ? { record } : {}) },
		server.server,
	]
}

/** A switch is the person's: a conversation copy uses the one of its project folder. */
function switchFolderKey(folder: string): string {
	return approvalFolderKey(projectFolderOf(folder))
}

function scopeKey(scope: McpSwitchScope): string {
	if (scope.origin === 'your-config')
		return scope.profile === undefined ? scope.origin : `profile:${scope.profile}`
	if (scope.origin === 'plugin')
		return scope.folder === undefined
			? `plugin:${scope.pluginId}`
			: `plugin:${scope.pluginId}@${switchFolderKey(scope.folder)}${scope.record ? `#${scope.record}` : ''}`
	const folder = `${scope.origin}:${switchFolderKey(scope.folder)}`
	if (scope.origin !== 'this-project') return folder
	const file = scope.file ? `#${scope.file}` : ''
	return `${folder}${file}${scope.profile === undefined ? '' : `#profile:${scope.profile}`}`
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
	// Saved whole or not at all, so an empty file is one that was damaged.
	if (text.trim() === '') return { state: 'unreadable', reason: 'the file is empty' }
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
		if (!Array.isArray(names) || !names.every((name) => typeof name === 'string'))
			return { state: 'unreadable', reason: `"off.${key}" is not a list of names` }
		table[key] = names
	}
	return { state: 'ok', raw: parsed, off: table }
}

export function readMcpSwitches(namzuHome: string): McpSwitches {
	const path = mcpSwitchesPath(namzuHome)
	const found = read(path)
	if (found.state === 'unreadable')
		return {
			problem: `The list of connectors you turned off can't be read (${path}: ${found.reason}), so none you can turn off starts. Fix the file, or delete it to turn them all on again.`,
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

/**
 * For a conversation that is already open and about to work again: it stops using the servers it
 * holds that are not in `now`, the servers this run would start today (one turned off or removed
 * is not). Nothing is started for a name in `now`, and a server it keeps keeps its definition.
 */
export function closeToolServersTurnedOff(
	session: Partial<Pick<AgentSession, 'toolServerDefinitions' | 'applyToolServerSwitches'>>,
	now: Readonly<Record<string, McpServerSpec>> | undefined,
): void {
	const held = session.toolServerDefinitions?.()
	if (!held) return
	session.applyToolServerSwitches?.({
		servers: Object.fromEntries(
			Object.entries(held).filter(([name]) => Object.hasOwn(now ?? {}, name)),
		),
	})
}
