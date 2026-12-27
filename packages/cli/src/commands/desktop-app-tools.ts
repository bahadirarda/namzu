/**
 * The desktop application's conversation list, and what it can open beside a conversation, asked
 * for in words: the same actions its menus have, done by the application.
 *
 * The application names the capability below at `initialize` and answers one request,
 * `namzu/app/act` `{ sessionId, action, ... }`, with the action's result or `{ error }`. Nothing
 * here deletes: a conversation can be renamed, pinned, archived and brought back.
 *
 * Which calls the person is asked about follows from what they change: listing, opening beside,
 * pinning the conversation itself and replacing a title nobody chose, in this conversation or in
 * another, are not asked; replacing a title the person chose, pinning or unpinning another
 * conversation, archiving and bringing one back are.
 */
import { type ToolDefinition, defineTool, mcpJsonSchemaToZod } from '@namzu/sdk'
import { UNASKED_CHANGES } from '../context/unasked-changes.js'

/** What the application names in `initialize` when it can do these. */
export const APP_ACTIONS_CAPABILITY = 'namzu/app-actions'
export const APP_ACT_METHOD = 'namzu/app/act'

export const APP_TOOL_NAMES = [
	'list_conversations',
	'rename_conversation',
	'pin_conversation',
	'archive_conversation',
	'unarchive_conversation',
	'open_beside',
] as const

export type AskApp = (
	sessionId: string,
	request: Record<string, unknown>,
	signal: AbortSignal | undefined,
) => Promise<unknown>

/** What the last listing said about a conversation: enough to name it and to know who titled it. */
interface Listed {
	readonly title: string
	readonly current: boolean
	readonly named: boolean
}

const UNREADABLE = 'The app could not do that.'

function reply(value: unknown): Record<string, unknown> {
	if (typeof value !== 'object' || value === null || Array.isArray(value))
		throw new Error(UNREADABLE)
	return value as Record<string, unknown>
}

const ID = {
	type: 'string',
	minLength: 1,
	maxLength: 400,
	description:
		'A conversation_id from list_conversations, or "self" for the conversation you are in.',
}

const object = (properties: Record<string, unknown>, required: string[] = []) =>
	mcpJsonSchemaToZod({ type: 'object', properties, required, additionalProperties: false })

export function buildAppActionTools(options: {
	readonly sessionId: string
	readonly ask: AskApp
}): ToolDefinition[] {
	const listed = new Map<string, Listed>()
	const known = (id: unknown): Listed | undefined =>
		id === 'self'
			? [...listed.values()].find((item) => item.current)
			: typeof id === 'string'
				? listed.get(id)
				: undefined
	const isSelf = (id: unknown): boolean => id === 'self' || known(id)?.current === true
	const named = (verb: string, id: unknown): string => {
		const title = known(id)?.title
		return isSelf(id)
			? `${verb} this conversation`
			: title
				? `${verb} “${title}”`
				: `${verb} a conversation`
	}

	const act = async (
		request: Record<string, unknown>,
		signal: AbortSignal | undefined,
		done: (answer: Record<string, unknown>) => string,
	) => {
		try {
			const answer = reply(await options.ask(options.sessionId, request, signal))
			if (typeof answer.error === 'string')
				return { success: false, output: '', error: answer.error }
			return { success: true, output: done(answer), data: answer }
		} catch (error) {
			return {
				success: false,
				output: '',
				error: error instanceof Error ? error.message : UNREADABLE,
			}
		}
	}

	const common = {
		category: 'custom' as const,
		permissions: [],
		destructive: false,
		concurrencySafe: false,
	}

	const tools = [
		defineTool({
			...common,
			name: 'list_conversations',
			description:
				'List the conversations of the desktop app across its projects: id, title, project, pinned, running, last used, and which one you are in. Call it before changing one; the ids come from it. With include_archived it also lists archived ones, which can be brought back.',
			inputSchema: object({ include_archived: { type: 'boolean' } }),
			readOnly: true,
			presentCall: () => ({ kind: 'generic', label: 'List conversations' }),
			async execute(raw, context) {
				const { include_archived: archived } = raw as { include_archived?: boolean }
				return act(
					{ action: 'list', ...(archived ? { archived: true } : {}) },
					context.abortSignal,
					(answer) => {
						const rows = Array.isArray(answer.conversations) ? answer.conversations : []
						listed.clear()
						for (const row of rows as Record<string, unknown>[])
							if (typeof row.id === 'string' && typeof row.title === 'string')
								listed.set(row.id, {
									title: row.title,
									current: row.current === true,
									// An archived row does not say who titled it, so it counts as the person's.
									named: row.named === true || row.archived === true,
								})
						return JSON.stringify(answer)
					},
				)
			},
		}),
		defineTool({
			...common,
			name: 'rename_conversation',
			description: 'Give a conversation a new title, as the person asked.',
			inputSchema: object(
				{ conversation_id: ID, title: { type: 'string', minLength: 1, maxLength: 200 } },
				['conversation_id', 'title'],
			),
			readOnly: false,
			presentCall: (raw) => ({
				kind: 'generic',
				label: named('Rename', (raw as { conversation_id?: unknown }).conversation_id),
			}),
			async execute(raw, context) {
				const { conversation_id: id, title } = raw as { conversation_id: string; title: string }
				return act(
					// The title it was listed with: one changed since is not replaced on an old reading.
					{ action: 'rename', conversationId: id, title, was: known(id)?.title },
					context.abortSignal,
					() => `Renamed to “${title}”.`,
				)
			},
		}),
		defineTool({
			...common,
			name: 'pin_conversation',
			description: 'Pin a conversation to the top of the list, or unpin it (pinned: false).',
			inputSchema: object({ conversation_id: ID, pinned: { type: 'boolean' } }, [
				'conversation_id',
				'pinned',
			]),
			readOnly: false,
			presentCall: (raw) => {
				const input = raw as { conversation_id?: unknown; pinned?: unknown }
				return {
					kind: 'generic',
					label: named(input.pinned === false ? 'Unpin' : 'Pin', input.conversation_id),
				}
			},
			async execute(raw, context) {
				const { conversation_id: id, pinned } = raw as {
					conversation_id: string
					pinned: boolean
				}
				return act({ action: 'pin', conversationId: id, pinned }, context.abortSignal, () =>
					pinned ? 'Pinned.' : 'Unpinned.',
				)
			},
		}),
		defineTool({
			...common,
			name: 'archive_conversation',
			description:
				'Archive a conversation: it leaves the list and can be brought back with unarchive_conversation. Nothing is deleted. A conversation that is running cannot be archived; "self" is archived when your reply ends.',
			inputSchema: object({ conversation_id: ID }, ['conversation_id']),
			readOnly: false,
			presentCall: (raw) => ({
				kind: 'generic',
				label: named('Archive', (raw as { conversation_id?: unknown }).conversation_id),
			}),
			async execute(raw, context) {
				const { conversation_id: id } = raw as { conversation_id: string }
				return act({ action: 'archive', conversationId: id }, context.abortSignal, (answer) =>
					answer.deferred === true
						? 'This conversation is archived when your reply ends.'
						: 'Archived.',
				)
			},
		}),
		defineTool({
			...common,
			name: 'unarchive_conversation',
			description:
				'Bring an archived conversation back to the list. Find it with list_conversations and include_archived.',
			inputSchema: object({ conversation_id: ID }, ['conversation_id']),
			readOnly: false,
			presentCall: (raw) => ({
				kind: 'generic',
				label: named('Unarchive', (raw as { conversation_id?: unknown }).conversation_id),
			}),
			async execute(raw, context) {
				const { conversation_id: id } = raw as { conversation_id: string }
				return act(
					{ action: 'unarchive', conversationId: id },
					context.abortSignal,
					() => 'Back in the list.',
				)
			},
		}),
		defineTool({
			...common,
			name: 'open_beside',
			description:
				'Open something in a pane beside this conversation in the desktop app: a file (with a line if it matters), the changes, or a terminal. Give exactly one of file, changes and terminal. It only shows it to the person.',
			inputSchema: object({
				file: { type: 'string', minLength: 1, maxLength: 4096 },
				line: { type: 'integer', minimum: 1 },
				changes: { type: 'boolean' },
				terminal: { type: 'boolean' },
			}),
			readOnly: true,
			presentCall: (raw) => {
				const input = raw as { file?: unknown; changes?: unknown }
				return {
					kind: 'generic',
					label: input.file ? 'Open file' : input.changes ? 'Open changes' : 'Open terminal',
				}
			},
			async execute(raw, context) {
				const { file, line, changes, terminal } = raw as {
					file?: string
					line?: number
					changes?: boolean
					terminal?: boolean
				}
				if ([Boolean(file), changes === true, terminal === true].filter(Boolean).length !== 1)
					return {
						success: false,
						output: '',
						error: 'Give exactly one of file, changes and terminal.',
					}
				return act(
					{
						action: 'open',
						...(file ? { file, ...(line ? { line } : {}) } : {}),
						...(changes ? { changes: true } : {}),
						...(terminal ? { terminal: true } : {}),
					},
					context.abortSignal,
					() =>
						'Opened beside this conversation; where the person is looking elsewhere, it opens when they return.',
				)
			},
		}),
	]
	const about = (raw: unknown) => (raw as { conversation_id?: unknown }).conversation_id
	for (const tool of tools) {
		// A title the person chose is theirs, so replacing it is asked about. One nobody chose is not,
		// whichever conversation carries it. Another conversation's place in the list is asked about.
		if (tool.name === 'rename_conversation')
			UNASKED_CHANGES.set(tool, (raw) => known(about(raw))?.named === false)
		if (tool.name === 'pin_conversation') UNASKED_CHANGES.set(tool, (raw) => isSelf(about(raw)))
	}
	return tools
}
