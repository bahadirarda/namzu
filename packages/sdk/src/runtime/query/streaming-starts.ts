import { isTrustedReadOnly } from '../../tools/trusted-read-only.js'
import type { ToolSourceRef } from '../../toolsets/types.js'
import type { AssistantTextPart, ReasoningBlock } from '../../types/message/index.js'
import type { ToolDefinition } from '../../types/tool/index.js'
import { isExecutionBarrier, lookMovesShell } from './execution-barrier.js'
import type { PreparedToolBatch } from './executor.js'

/**
 * A tool call whose block the provider has closed while the reply is still
 * streaming. `index` is the call's place in the reply.
 */
export interface StreamingCall {
	readonly index: number
	readonly id: string
	readonly name: string
	/** The arguments, serialized as the finished reply will carry them. */
	readonly arguments: string
	/** What of the reply was whole when the block closed: what a saved call goes with. */
	readonly reply?: ReplySoFar
}

export interface ReplySoFar {
	readonly content: string
	readonly textParts?: readonly AssistantTextPart[]
	readonly reasoning: readonly ReasoningBlock[]
	readonly replayState?: unknown
}

/**
 * The handle the stream loop holds for one reply.
 *
 * `offer` never blocks the stream and never throws. `discard` drops what the
 * reply started when the reply turns out not to be the one the model gets,
 * unless a call that changes something has started (`acted`): what was done
 * stays, and is told to the model.
 */
export interface StreamingStarts {
	offer(call: StreamingCall): void
	discard(reason: StreamingDiscardReason): void
	/** Nothing more is started, and what still waits for an earlier call is not. */
	close(): void
	acted(): boolean
}

export type StreamingDiscardReason = 'restart' | 'stream_error' | 'response_dropped'

/** A call the reply closed, as it stands when its early start is decided. */
export interface AdmittedCall {
	readonly id: string
	readonly name: string
	readonly input: unknown
	/** Set for a call that is not a plain read. */
	readonly review?: PreparedToolBatch['reviewCalls'][number]
}

/**
 * Whether the call needs no question in the current mode, decided by the
 * same rules the review uses. Supplied by the loop, which owns them.
 */
export type StreamingAdmit = ((call: AdmittedCall) => boolean | Promise<boolean>) & {
	/**
	 * Present when the caller also answers for calls that are not plain reads;
	 * without it only reads start early. Asked about such a call as the model
	 * wrote it, before any hook runs: a call that would wait for a question has
	 * nothing run for it while the reply streams. The call is asked again, as
	 * the function itself, with what the hooks left.
	 */
	readonly acting?: (call: AdmittedCall) => boolean
}

/**
 * Tools that start something, wait for something or hand work to another
 * party. Their calls stay in the batch even when the tool says it is safe to
 * run beside others: "safe beside others" is not "safe to start before the
 * reply ends". The screen tools are here as reads only, see
 * {@link actsBeforeReplyEnds}.
 */
const NEVER_EARLY: ReadonlySet<string> = new Set([
	'wait_for_job',
	// With nothing to type it only waits for what a command prints next.
	'write_stdin',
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
	'read_past_conversation',
	'read_conversation',
	'list_sessions',
	'list_threads',
	'read_thread',
])

/** The tools of {@link NEVER_EARLY} that take a step of their own, one at a time and in order. */
const SCREEN_STEPS: ReadonlySet<string> = new Set(['computer_use', 'browser'])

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
		if (isExecutionBarrier(tool, input)) return false
		if (tool.category === 'network') return false
		if (tool.isConcurrencySafe?.(input) !== true) return false
		if (!isTrustedReadOnly(tool, input, source)) return false
		if (tool.requiresApproval?.(input) === true) return false
		if (tool.isDestructive?.(input) === true) return false
		if (tool.capturesScreen?.(input) === true) return false
		return (name !== 'bash' && name !== 'powershell') || !lookMovesShell(input)
	} catch {
		return false
	}
}

function keepsShellState(input: unknown): boolean {
	const command = (input as { command?: unknown } | null)?.command
	return typeof command === 'string' && !CHANGES_SHELL_STATE.test(command)
}

/**
 * The facts that let any other call start before the reply ends, when the
 * review would run it without asking: it may change something, so it runs in
 * the order the reply wrote it, never beside a call it may not overlap. A tool
 * that puts its own question for every such call, or that must run with the
 * batch around it, waits.
 */
export function actsBeforeReplyEnds(
	name: string,
	tool: ToolDefinition | undefined,
	input: unknown,
): boolean {
	if (!tool || (NEVER_EARLY.has(name) && !SCREEN_STEPS.has(name))) return false
	try {
		if (isExecutionBarrier(tool, input)) return false
		if (tool.requiresApproval?.(input) === true) return false
		return name !== 'bash' || keepsShellState(input)
	} catch {
		return false
	}
}
