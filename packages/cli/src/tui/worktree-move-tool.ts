import { type ToolContext, type ToolDefinition, defineTool, mcpJsonSchemaToZod } from '@namzu/sdk'

export const WORKTREE_MOVE_TOOL_NAME = 'continue_in_worktree'

export type WorktreeMoveOutcome =
	| { readonly kind: 'queued' }
	| { readonly kind: 'rejected'; readonly reason: string }

export type RequestWorktreeMove = (context: ToolContext) => Promise<WorktreeMoveOutcome>

/** Mounted only where the host can make the move the person can make themselves. */
export function buildWorktreeMoveTool(requestMove: RequestWorktreeMove): ToolDefinition {
	return defineTool({
		name: WORKTREE_MOVE_TOOL_NAME,
		discoveryHint:
			'Move this conversation into its own Git worktree; only when the person or project rules ask',
		description:
			"Move this conversation into a Git worktree of its own and carry on there. Use it only when the person asks for a worktree, or the project's instructions ask for one; not for an ordinary change and not to switch branches. Call it alone, before you change any file. The reply ends, the app moves the conversation (uncommitted files go along as a copy, the project folder stays as it is) and the same request goes on in the new folder without a new message. Do not make the worktree with git yourself.",
		inputSchema: mcpJsonSchemaToZod({
			type: 'object',
			properties: {},
			additionalProperties: false,
		}),
		category: 'custom',
		permissions: [],
		// Makes a folder and a branch, so plan mode refuses it; the person asked for it in words, so
		// no card stands in front of it (see `reviewExemptionFor`).
		readOnly: false,
		destructive: false,
		concurrencySafe: false,
		terminal: true,
		presentCall: () => ({ kind: 'generic', label: 'Continue in a worktree' }),
		timeoutMs: 10_000,
		async execute(_input, context) {
			context.abortSignal?.throwIfAborted()
			const outcome = await requestMove(context)
			if (outcome.kind === 'rejected') return { success: false, output: '', error: outcome.reason }
			// A terminal tool's output is the reply's last words, so it is written for the person too.
			return { success: true, output: 'Moving this conversation into its own worktree.' }
		},
	})
}
