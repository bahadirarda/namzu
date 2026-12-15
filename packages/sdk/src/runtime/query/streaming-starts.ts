import { isTrustedReadOnly } from '../../tools/trusted-read-only.js'
import type { ToolSourceRef } from '../../toolsets/types.js'
import type { ToolDefinition } from '../../types/tool/index.js'

/**
 * A tool call whose block the provider has closed while the reply is still
 * streaming. `index` is the call's place in the reply.
 */
export interface StreamingCall {
	readonly index: number
	readonly id: string
	readonly name: string
	/** The argument text exactly as the model wrote it. */
	readonly arguments: string
}

/**
 * The handle the stream loop holds for one reply.
 *
 * `offer` never blocks the stream and never throws. `discard` drops what the
 * reply started when the reply turns out not to be the one the model gets.
 */
export interface StreamingStarts {
	offer(call: StreamingCall): void
	discard(reason: StreamingDiscardReason): void
}

export type StreamingDiscardReason = 'restart' | 'stream_error' | 'response_dropped'

/**
 * Whether the call needs no question in the current mode, decided by the
 * same rules the review uses. Supplied by the loop, which owns them.
 */
export type StreamingAdmit = (call: {
	readonly id: string
	readonly name: string
	readonly input: unknown
}) => boolean | Promise<boolean>

/**
 * Tools that start something, wait for something or hand work to another
 * party. Their calls stay in the batch even when the tool says it is safe to
 * run beside others: "safe beside others" is not "safe to start before the
 * reply ends".
 */
const NEVER_EARLY: ReadonlySet<string> = new Set([
	'wait_for_job',
	'wait_for_task',
	'ask_user_question',
	'agent',
	'create_task',
	'update_task',
	'skill',
	'monitor',
	'computer_use',
	'computer_task',
	'browser',
	// Tools that read what the session has recorded. The reply that asks for
	// them is recorded (its usage, its message) only when it ends, so a read
	// that began earlier would answer without it.
	'session_cost',
	'search_conversation',
	'search_past_conversations',
	'read_conversation',
	'list_sessions',
	'list_threads',
	'read_thread',
])

/** A shell line that changes what a later line means. */
const CHANGES_SHELL_STATE =
	/(^|[;&|(\s])(cd|pushd|popd|export|unset|set|source|alias|unalias|eval|exec|\.)(\s|$)|^\s*[A-Za-z_][A-Za-z0-9_]*=/

/**
 * The facts about a call that let it start before the reply ends, read from
 * the tool and the parsed input only. Everything here must hold; the loop's
 * own policy is asked after it.
 */
export function startsBeforeReplyEnds(
	name: string,
	tool: ToolDefinition | undefined,
	input: unknown,
	source: ToolSourceRef | undefined,
): boolean {
	if (!tool || NEVER_EARLY.has(name)) return false
	try {
		if (tool.executionBarrier === true) return false
		if (tool.category === 'network') return false
		if (tool.isConcurrencySafe?.(input) !== true) return false
		if (!isTrustedReadOnly(tool, input, source)) return false
		if (tool.requiresApproval?.(input) === true) return false
		if (tool.isDestructive?.(input) === true) return false
		if (tool.capturesScreen?.(input) === true) return false
		if (name === 'bash') {
			const command = (input as { command?: unknown } | null)?.command
			if (typeof command !== 'string' || CHANGES_SHELL_STATE.test(command)) return false
		}
		return true
	} catch {
		return false
	}
}
