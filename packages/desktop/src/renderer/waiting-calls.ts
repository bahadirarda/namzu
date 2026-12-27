import type { ToolCallView } from '@namzu/sdk'
import { connectorInput } from '../shared/connector-call.js'
import {
	type ProjectedToolCall,
	type ThreadState,
	type TimelineEntry,
	outlivesTurn,
} from '../shared/projection.js'
import type { PermissionView } from '../shared/protocol.js'
import { isDecisionTool } from './decision-model.js'
import { COMMAND_TOOLS } from './tool-transcript-presentation.js'

type Call = PermissionView['calls'][number]

const text = (value: unknown): string | undefined =>
	typeof value === 'string' && value.trim() ? value : undefined

/** Calls whose row words itself from an address or from nothing, never from the tool's id. */
const PLAIN_WAITING: ReadonlySet<string> = new Set([
	'browser',
	'browser_act',
	'computer_use',
	'web_fetch',
	'open_url',
])

/** The row of a call that has not started: what it asks to do, from the request itself. */
function waitingRow(call: Call): ProjectedToolCall {
	const input = (call.input && typeof call.input === 'object' ? call.input : {}) as {
		command?: unknown
		description?: unknown
		path?: unknown
		file_path?: unknown
		query?: unknown
		url?: unknown
	}
	const command = text(input.command)
	const description = text(input.description)
	const path = text(input.path) ?? text(input.file_path)
	const name = call.name.replace(/[_-]+/g, ' ')
	const connector = connectorInput(call.name, call.input)
	const view: ToolCallView = call.preview
		? {
				kind: 'diff',
				path: call.preview.path,
				before: call.preview.before ?? '',
				after: call.preview.after,
			}
		: command && COMMAND_TOOLS.has(call.name.toLowerCase())
			? {
					kind: 'generic',
					label: call.name,
					facts: { kind: 'command', command, ...(description ? { description } : {}) },
				}
			: path && call.name === 'read'
				? { kind: 'generic', label: call.name, facts: { kind: 'read', path } }
				: // Typing into a running command is named as its own row will be, never by the tool.
					call.name === 'write_stdin'
					? { kind: 'generic', presentation: 'activity', label: 'Send terminal input' }
					: // A search's row reads its caption as what was searched for, as the engine writes it.
						call.name === 'web_search' || call.name === 'search_memory'
						? { kind: 'generic', label: text(input.query) ?? '' }
						: // A page is named by its address; a step with no words here gets its plain ones.
							PLAIN_WAITING.has(call.name)
							? { kind: 'generic', label: text(input.url) ?? '' }
							: { kind: 'generic', label: `Use ${name}` }
	return {
		kind: 'tool_call',
		toolCallId: call.id,
		title: call.name,
		status: 'pending',
		view,
		callView: view,
		...(connector ? { input: connector } : {}),
	}
}

/**
 * The engine draws a call once it starts, and one that asks for permission has not: it gets its row
 * here, so what is waiting is marked where it will run. The row is for the screen only; it goes
 * when the answer lands and the call itself takes its place, or never runs.
 */
export function withWaitingCalls(thread: ThreadState): ThreadState {
	if (!thread.running || thread.stopReason !== undefined) return thread
	const asked = thread.permissions
		.filter((request) => !outlivesTurn(request) && !request.question)
		.flatMap((request) => request.calls)
		.filter((call) => !thread.tools[`${thread.turn}:${call.id}`])
	const tools: Record<string, ProjectedToolCall> = {}
	const entries: TimelineEntry[] = []
	for (const call of asked) {
		const row = waitingRow(call)
		if (isDecisionTool(row)) continue
		const id = `${thread.turn}:${call.id}`
		tools[id] = row
		entries.push({ kind: 'tool', id, turn: thread.turn })
	}
	if (!entries.length) return thread
	return {
		...thread,
		tools: { ...thread.tools, ...tools },
		timeline: [...thread.timeline, ...entries],
		activeToolIds: [...thread.activeToolIds, ...Object.keys(tools)],
	}
}
