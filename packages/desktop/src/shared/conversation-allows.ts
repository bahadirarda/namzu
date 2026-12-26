/**
 * What "don't ask again in this conversation" covers. The engine says, per call, what would cover
 * later calls like it (the same narrow allows the terminal remembers, or the mode that edits
 * without asking); this application offers exactly that, keeps what the person chose, lists it and
 * hands it back to the engine.
 */
import type { PermissionView } from './protocol.js'

export type ConversationAllow =
	/** One command, exactly as written. */
	| { kind: 'command'; tool: string; command: string }
	/** Every command that starts with these words. */
	| { kind: 'prefix'; tool: string; prefix: string }
	| { kind: 'host'; tool: string; host: string }
	/** Every use of one connected tool. */
	| { kind: 'tool'; tool: string }

/** As the engine puts it on a call: an allow to keep, or a file edit the edit mode covers. */
export type CardAllow = ConversationAllow | { kind: 'edits'; tool: string }

/** More than one answer is allowed to add. */
const MAX_OFFERED = 5

const record = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value)

const text = (value: unknown, max: number): value is string =>
	typeof value === 'string' && value.trim() !== '' && value.length <= max

/** The allows of one call as the engine sent them; anything unreadable is no offer at all. */
export function readCardAllows(value: unknown): CardAllow[] | undefined {
	if (!Array.isArray(value) || value.length === 0 || value.length > MAX_OFFERED) return undefined
	const out: CardAllow[] = []
	for (const item of value) {
		if (!record(item) || !text(item.tool, 200)) return undefined
		const tool = item.tool
		if (item.kind === 'edits' || item.kind === 'tool') out.push({ kind: item.kind, tool })
		else if (item.kind === 'command' && text(item.command, 4_000))
			out.push({ kind: 'command', tool, command: item.command })
		else if (item.kind === 'prefix' && text(item.prefix, 200))
			out.push({ kind: 'prefix', tool, prefix: item.prefix })
		else if (item.kind === 'host' && text(item.host, 300))
			out.push({ kind: 'host', tool, host: item.host })
		else return undefined
	}
	return out
}

/** The same allow twice is one entry. */
export function allowKey(allow: ConversationAllow): string {
	return JSON.stringify([
		allow.kind,
		allow.tool,
		allow.kind === 'command'
			? allow.command
			: allow.kind === 'prefix'
				? allow.prefix
				: allow.kind === 'host'
					? allow.host
					: '',
	])
}

const connectedTool = (name: string): string => name.replace(/^mcp__/u, '').replace(/__/gu, ' · ')

const short = (value: string): string => (value.length > 48 ? `${value.slice(0, 47)}…` : value)

/** What one allow covers, as a phrase that can stand in a sentence. */
export function allowWords(allow: ConversationAllow): string {
	switch (allow.kind) {
		case 'command':
			return `the exact command “${allow.command}”`
		case 'prefix':
			return `commands starting with “${allow.prefix}”`
		case 'host':
			return `web pages on ${allow.host}`
		case 'tool':
			return `every use of ${connectedTool(allow.tool)}`
	}
}

/** The button that keeps these allows: short, and naming what it covers when there is one thing. */
export function allowButtonLabel(allows: readonly ConversationAllow[]): string {
	const [only] = allows
	if (allows.length !== 1 || !only) return 'Allow these from now on'
	switch (only.kind) {
		case 'command':
			return 'Allow this exact command'
		case 'prefix':
			return `Allow commands starting with ${short(only.prefix)}`
		case 'host':
			return `Allow pages on ${short(only.host)}`
		case 'tool':
			return `Allow ${short(connectedTool(only.tool))}`
	}
}

/** The engine's own tools, by what they do to a file or a computer. */
export const FILE_TOOLS: ReadonlySet<string> = new Set(['edit', 'write', 'multiedit'])
export const DELETE_TOOLS: ReadonlySet<string> = new Set([
	'delete',
	'delete_file',
	'remove',
	'remove_file',
])
export const COMMAND_TOOLS: ReadonlySet<string> = new Set([
	'bash',
	'powershell',
	'shell',
	'run_command',
	'exec',
])

/** Commands whose effect on a person's files is hard to take back. */
const RISKY_COMMAND =
	/(^|[\s;&|])(rm\s+-[a-z]*[rf]|rmdir|del\s|rd\s|sudo\s|mkfs|dd\s+if=|shred|truncate\s|chmod\s+-R|chown\s+-R)|git\s+(reset\s+--hard|clean\s+-[a-z]*f|push\s+.*--force)|>\s*\/dev\/sd/i

/** True when a command line looks like it deletes or overwrites data. */
export function riskyCommand(command: string): boolean {
	return RISKY_COMMAND.test(command)
}

export type AllowOffer =
	/** Every call is a file edit: the yes is the conversation's "Edit automatically" mode. */
	{ kind: 'edits' } | { kind: 'held'; allows: ConversationAllow[] }

/**
 * What a request can be answered with so that it is not asked again, or nothing. Only where every
 * call of the request has such an answer: one the engine asks about every time, a question of this
 * application's own, or a command that looks like it destroys something has none.
 */
export function allowOffer(permission: PermissionView): AllowOffer | undefined {
	if (permission.appRequest || permission.question || permission.calls.length === 0)
		return undefined
	const held = new Map<string, ConversationAllow>()
	let edits = 0
	for (const call of permission.calls) {
		if (call.alwaysAsk === true || call.personOnly === true || !call.allows) return undefined
		const command = record(call.input) ? call.input.command : undefined
		if (typeof command === 'string' && riskyCommand(command)) return undefined
		for (const allow of call.allows) {
			if (allow.kind === 'edits') edits += 1
			else held.set(allowKey(allow), allow)
		}
	}
	// A thread's card covers its own request; the conversation's mode is not its to change.
	if (edits > 0)
		return held.size === 0 && !permission.asker?.detached ? { kind: 'edits' } : undefined
	return held.size > 0 && held.size <= MAX_OFFERED
		? { kind: 'held', allows: [...held.values()] }
		: undefined
}
