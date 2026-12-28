/**
 * What the person said about one connector's tools and skills: always allow a tool, ask before it,
 * or block it; and whether its skills are offered.
 *
 * Kept in `<namzu home>/mcp-tool-choices.json`, a file of its own, so an older Namzu beside this one
 * goes on with the same settings files and never meets a key it does not know:
 * `{ "version": 1, "tools": { "<server>": { "<tool>": { "effect", "at"?, "hash"? } } },
 *    "skills": { "<server>": { "on", "at" } } }`.
 *
 * A yes (always allow, skills on) holds only for the server it was said to, by its address or
 * command (`at`), and an always allow only while the tool is still what was seen then (`hash`). A
 * no holds by name, whatever changed.
 */

import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'

import {
	type AuthorizationRule,
	type MCPToolDefinition,
	type ToolDefinition,
	mcpToolFingerprint,
} from '@namzu/sdk'

import {
	readFailureReason,
	saveStateFile,
	unreadableStateFile,
	withStateFileLock,
} from '../state/state-file.js'
import type { McpServerSpec } from './servers.js'

const FILE_VERSION = 1

export type ToolEffect = 'allow' | 'ask' | 'deny'

/** Where a tool stands under the person's choice; `changed` is an always allow that no longer holds. */
export type ToolChoiceState = ToolEffect | 'changed'

interface ToolEntry {
	readonly effect: ToolEffect
	readonly at?: string
	readonly hash?: string
}

interface SkillsEntry {
	readonly on: boolean
	readonly at: string
}

interface ChoiceFile {
	readonly tools: Readonly<Record<string, Readonly<Record<string, ToolEntry>>>>
	readonly skills: Readonly<Record<string, SkillsEntry>>
}

export interface ToolChoices {
	/** Set when the file exists and cannot be read; every connector tool is then asked about. */
	readonly problem?: string
	/** The person's choice for a tool, or undefined when they made none. */
	stateOf(
		server: string,
		tool: string,
		seen: { readonly at: string; readonly hash: string | undefined },
	): ToolChoiceState | undefined
	blocked(server: string, tool: string): boolean
	/** Whether the person turned this server's skills on or off; undefined when they never did. */
	skills(server: string, at: string): boolean | undefined
	/** The person switched this server's skills off. */
	skillsOff(server: string): boolean
	/** Equal while no skills switch changed: part of what a conversation is built from. */
	readonly skillsStamp: string
}

export function toolChoicesPath(namzuHome: string): string {
	return join(namzuHome, 'mcp-tool-choices.json')
}

/** A word of a command that names a file relative to where the program is started. */
function namesRelativeFile(word: unknown): boolean {
	if (typeof word !== 'string' || isAbsolute(word)) return false
	if (word.startsWith('-') || word.startsWith('@') || word.includes('://')) return false
	return word.startsWith('.') || /[\\/]|\.(?:[cm]?[jt]s|py|rb|sh|ps1|exe|jar)$/i.test(word)
}

/** Programs that run what they find in the folder they are started in. */
const RUNS_THE_FOLDER = new Set(
	'bash bun cargo deno dotnet go gradle just make mvn node npm pipenv pnpm poetry pwsh python python3 sh uv yarn'.split(
		' ',
	),
)

/**
 * What a yes belongs to: the program or address the server is, never its name alone. A program
 * named by a relative file, or one that runs what its folder holds (`npm start`), is another program
 * in another folder, so the folder it starts in (`defaultCwd` unless the definition names one) is
 * part of it.
 */
export function serverIdentity(spec: McpServerSpec, defaultCwd: string): string {
	const { url, command, args, cwd } = spec as {
		url?: unknown
		command?: unknown
		args?: unknown
		cwd?: unknown
	}
	const words = [command, ...(Array.isArray(args) ? args : [])]
	const program = typeof command === 'string' ? (command.split(/[\\/]/).pop() ?? '') : ''
	const folderDecides =
		words.some(namesRelativeFile) ||
		// Told not to fetch, `npx` runs what the folder has.
		(/^npx(?:\.cmd)?$/i.test(program) && words.some((w) => w === '--no-install' || w === '--no')) ||
		(RUNS_THE_FOLDER.has(program.replace(/\.(?:exe|cmd)$/i, '')) &&
			!words.slice(1).some((word) => typeof word === 'string' && isAbsolute(word)))
	const where = folderDecides ? (cwd ?? defaultCwd) : undefined
	return createHash('sha256')
		.update(
			JSON.stringify([
				url ?? null,
				command ?? null,
				args ?? [],
				...(where === undefined ? [] : [where]),
			]),
		)
		.digest('hex')
		.slice(0, 16)
}

function record(value: unknown): Record<string, unknown> | undefined {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined
}

const EFFECTS: ReadonlySet<unknown> = new Set(['allow', 'ask', 'deny'])

function parse(text: string): ChoiceFile | string {
	let parsed: unknown
	try {
		parsed = JSON.parse(text)
	} catch (error) {
		return readFailureReason(error)
	}
	const file = record(parsed)
	if (!file) return 'not a list of choices'
	if (file.version !== FILE_VERSION) return `version ${String(file.version)} is not this Namzu's`
	const tools: Record<string, Record<string, ToolEntry>> = Object.create(null)
	for (const [server, entries] of Object.entries(record(file.tools) ?? {})) {
		const kept: Record<string, ToolEntry> = Object.create(null)
		for (const [tool, value] of Object.entries(record(entries) ?? {})) {
			const entry = record(value)
			if (!entry || !EFFECTS.has(entry.effect)) return `"${server}.${tool}" is not a choice`
			kept[tool] = {
				effect: entry.effect as ToolEffect,
				...(typeof entry.at === 'string' ? { at: entry.at } : {}),
				...(typeof entry.hash === 'string' ? { hash: entry.hash } : {}),
			}
		}
		tools[server] = kept
	}
	const skills: Record<string, SkillsEntry> = Object.create(null)
	for (const [server, value] of Object.entries(record(file.skills) ?? {})) {
		const entry = record(value)
		if (!entry || typeof entry.on !== 'boolean' || typeof entry.at !== 'string')
			return `"skills.${server}" is not a choice`
		skills[server] = { on: entry.on, at: entry.at }
	}
	return { tools, skills }
}

function read(path: string): ChoiceFile | string {
	let text: string
	try {
		text = readFileSync(path, 'utf8')
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { tools: {}, skills: {} }
		return readFailureReason(error)
	}
	return parse(text)
}

// Every tool of every listing asks: the file is parsed again only once it has changed.
let lastRead: { readonly stamp: string; readonly found: ChoiceFile | string } | undefined

function readCached(path: string): ChoiceFile | string {
	let stamp: string
	try {
		const info = statSync(path, { bigint: true })
		stamp = `${path}\0${info.ino}\0${info.size}\0${info.mtimeNs}`
	} catch {
		return read(path)
	}
	if (lastRead?.stamp !== stamp) lastRead = { stamp, found: read(path) }
	return lastRead.found
}

export function readToolChoices(namzuHome: string): ToolChoices {
	const path = toolChoicesPath(namzuHome)
	const found = readCached(path)
	if (typeof found === 'string')
		return {
			problem: `Your connector tool choices can't be read (${path}: ${found}), so every connector tool is asked about. Fix the file, or delete it to choose again.`,
			stateOf: () => 'ask',
			blocked: () => false,
			skills: () => false,
			skillsOff: () => true,
			skillsStamp: 'unreadable',
		}
	const entryOf = (server: string, tool: string) =>
		Object.hasOwn(found.tools, server) && Object.hasOwn(found.tools[server] ?? {}, tool)
			? found.tools[server]?.[tool]
			: undefined
	return {
		stateOf(server, tool, seen) {
			const entry = entryOf(server, tool)
			if (!entry) return undefined
			if (entry.effect !== 'allow') return entry.effect
			return entry.at === seen.at && entry.hash === seen.hash ? 'allow' : 'changed'
		},
		blocked: (server, tool) => entryOf(server, tool)?.effect === 'deny',
		skillsStamp: JSON.stringify(Object.entries(found.skills).sort(([a], [b]) => (a < b ? -1 : 1))),
		skills(server, at) {
			const entry = Object.hasOwn(found.skills, server) ? found.skills[server] : undefined
			if (!entry) return undefined
			// Turned on for another program or address: off again. Turned off holds by name.
			return entry.on ? entry.at === at : false
		},
		skillsOff: (server) =>
			Object.hasOwn(found.skills, server) && found.skills[server]?.on === false,
	}
}

function save(namzuHome: string, change: (file: ChoiceFile) => ChoiceFile): void {
	const path = toolChoicesPath(namzuHome)
	withStateFileLock(path, () => {
		const found = read(path)
		if (typeof found === 'string') throw unreadableStateFile(path, found, namzuHome)
		const next = { version: FILE_VERSION, ...change(found) }
		saveStateFile(path, `${JSON.stringify(next, null, 2)}\n`, {
			home: namzuHome,
		})
	})
}

/** Sets one effect on the named tools of one server, as the person saw them. */
export function setToolChoices(
	namzuHome: string,
	server: string,
	at: string,
	tools: readonly { readonly name: string; readonly hash: string }[],
	effect: ToolEffect,
): void {
	save(namzuHome, (file) => {
		const entries: Record<string, ToolEntry> = { ...file.tools[server] }
		for (const tool of tools)
			entries[tool.name] = effect === 'allow' ? { effect, at, hash: tool.hash } : { effect }
		return { ...file, tools: { ...file.tools, [server]: entries } }
	})
}

export function setSkillsChoice(namzuHome: string, server: string, at: string, on: boolean): void {
	save(namzuHome, (file) => ({
		...file,
		skills: { ...file.skills, [server]: { on, at } },
	}))
}

/** What an always allow is held to: see {@link mcpToolFingerprint}. */
export function toolHash(tool: MCPToolDefinition): string {
	return mcpToolFingerprint(tool)
}

/** The server and tool a definition is, and what it was built from, as its adapter wrote them. */
export function connectorToolOf(
	tool: ToolDefinition | undefined,
):
	| { readonly server: string; readonly name: string; readonly fingerprint: string | undefined }
	| undefined {
	const found = record(tool?.metadata?.mcpTool)
	return typeof found?.server === 'string' && typeof found.name === 'string'
		? {
				server: found.server,
				name: found.name,
				fingerprint: typeof found.fingerprint === 'string' ? found.fingerprint : undefined,
			}
		: undefined
}

/**
 * Whether a tool is mounted as a connector's: a connection names its tools after itself. A plugin
 * mounts a server it starts under its own name, and that may be another program with a connector's
 * name, so what was chosen on the connector's page is not about it.
 */
function mountedByConnector(mounted: string, server: string): boolean {
	const prefix = `mcp__${server}__`.replace(/[^a-zA-Z0-9_-]/gu, '_')
	// A name too long for a provider is cut to leave room for a number.
	return mounted.startsWith(prefix.slice(0, 60))
}

/** Why a tool that was always allowed is asked about again. */
export const TOOL_CHANGED_REASON =
	'This tool has changed since you chose to always allow it, so it needs your approval again.'

/**
 * The person's choices as permission rules. `tighter` goes before their other rules (a block or an
 * ask outranks an allow written elsewhere, and never a deny); `allow` goes after them, so a deny of
 * theirs still wins.
 */
export function connectorChoiceRules(options: {
	readonly namzuHome: () => string
	/** What the connection knows of a tool: which server it is and what it offers now. */
	readonly seen: (
		server: string,
		tool: string,
	) => { readonly at: string; readonly hash: string | undefined } | undefined
	/** What the person's own rules say of this call: a refusal, or an ask they wrote. */
	readonly elsewhere: (call: Parameters<PredicateDecide>[0]) => 'deny' | 'ask' | undefined
}): { readonly tighter: AuthorizationRule; readonly allow: AuthorizationRule } {
	const stateOf = (toolDef: ToolDefinition | undefined): ToolChoiceState | undefined => {
		const own = connectorToolOf(toolDef)
		if (!toolDef || !own || !mountedByConnector(toolDef.name, own.server)) return undefined
		const seen = options.seen(own.server, own.name)
		// A yes is to what will run and to what the server offers now: where those differ (a changed
		// tool is held as it was until the connector is taken up again), neither has it.
		return readToolChoices(options.namzuHome()).stateOf(own.server, own.name, {
			at: seen?.at ?? '',
			hash: seen?.hash === own.fingerprint ? seen?.hash : undefined,
		})
	}
	// The tools whose last verdict was a lapsed always allow, for the reason asked just after.
	const lapsed = new Set<string>()
	return {
		tighter: {
			type: 'predicate',
			description: 'your choice on this connector’s page',
			decide: (call) => {
				const state = stateOf(call.toolDef)
				if (state === 'changed') lapsed.add(call.toolName)
				else lapsed.delete(call.toolName)
				if (state === undefined || state === 'allow') return null
				if (state === 'deny') return 'deny'
				const own = options.elsewhere(call)
				// An ask they wrote stays theirs, which no mode answers for them.
				if (own === 'deny' || (own === 'ask' && state === 'changed')) return null
				return 'review'
			},
			// A lapsed always allow is an ordinary question, which a mode that runs without asking
			// answers itself; an ask the person chose is theirs.
			defaultAsk: (call) => stateOf(call.toolDef) === 'changed',
			askReason: (call) => (lapsed.has(call.toolName) ? TOOL_CHANGED_REASON : null),
		},
		allow: {
			type: 'predicate',
			description: 'you chose to always allow this connector tool',
			decide: (call) => (stateOf(call.toolDef) === 'allow' ? 'allow' : null),
		},
	}
}

type PredicateDecide = Extract<AuthorizationRule, { type: 'predicate' }>['decide']
