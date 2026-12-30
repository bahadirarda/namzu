/** A step that works the computer waits while nobody is looking at a conversation left running. */
import type { ToolContext, ToolDefinition } from '@namzu/sdk'

import { canBeUnattended, someoneLooking } from './attendance.js'

/** The longest a timer takes: the wait has no limit of its own. */
const NO_DEADLINE_MS = 2_147_483_647
/** The deadline a tool that names none is given (the executor's `DEFAULT_TOOL_TIMEOUT_MS`). */
const DEFAULT_DEADLINE_MS = 120_000

const made = new WeakMap<ToolDefinition, ToolDefinition>()

/**
 * `tool` held back until someone looks. It goes on last, over whatever else wraps the tool: a
 * wrapper around this one could put an executor deadline back that runs while nobody is there.
 */
export function waitingToBeSeen<T extends ToolDefinition>(tool: T): T {
	if (!canBeUnattended()) return tool
	const known = made.get(tool)
	if (known) return known as T
	const waiting: T = {
		...tool,
		// The executor's deadline runs from before the wait, which may be days, so it is taken off
		// and the step's own is applied from when someone looks.
		timeoutMs: NO_DEADLINE_MS,
		execute: async (input: unknown, context: ToolContext) => {
			await someoneLooking(context.abortSignal)
			// Read now: a first start has longer than a later step.
			const limit = tool.timeoutMs ?? DEFAULT_DEADLINE_MS
			const expired = new AbortController()
			let timer: ReturnType<typeof setTimeout> | undefined
			const late = new Promise<never>((_resolve, reject) => {
				timer = setTimeout(() => {
					const error = new Error(`Tool "${tool.name}" exceeded ${limit}ms`)
					expired.abort(error)
					reject(error)
				}, limit)
			})
			const abortSignal = context.abortSignal
				? AbortSignal.any([context.abortSignal, expired.signal])
				: expired.signal
			try {
				return await Promise.race([tool.execute(input as never, { ...context, abortSignal }), late])
			} finally {
				clearTimeout(timer)
			}
		},
	}
	made.set(tool, waiting)
	return waiting
}
