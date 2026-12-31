import type { ToolDefinition } from '../../types/tool/index.js'

/**
 * The commands of a shell that leave a later line in another folder. An
 * argument spelled like one reads as one too, which only makes its line wait.
 */
const MOVES = /(?:^|[\s;&|])(?:cd|chdir|sl|set-location)\b/i

/**
 * Whether a `bash` or `powershell` line its tool calls safe beside others may
 * leave the shell somewhere else. The folder is all such a line can change: none
 * that sets a variable, an option or an alias, or reads a script into the shell,
 * is called safe.
 */
export function lookMovesShell(input: unknown): boolean {
	const command = (input as { command?: unknown } | null)?.command
	return typeof command !== 'string' || MOVES.test(command)
}

/**
 * Whether this call is an ordering boundary; see `ToolDefinition.executionBarrier`.
 *
 * A shell is marked as one for the lines that change something: its line that
 * only looks, and stays in its folder, is none. A call that cannot be judged is.
 */
export function isExecutionBarrier(tool: ToolDefinition | undefined, input: unknown): boolean {
	if (tool?.executionBarrier !== true) return false
	if (tool.name !== 'bash' && tool.name !== 'powershell') return true
	return tool.isConcurrencySafe?.(input) !== true || lookMovesShell(input)
}
