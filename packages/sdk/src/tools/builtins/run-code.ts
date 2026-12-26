import { z } from 'zod'

import { STOPPED_CALL_ADVICE } from '../../compaction/dangling.js'
import type { CodeRuntime } from '../../execution/code-runtime/types.js'
import { WorkerCodeRuntime } from '../../execution/code-runtime/worker.js'
import type { ToolOutputWindow } from '../../types/tool/index.js'
import { offerPrintedOutput, readMayChange } from '../../utils/printed-output.js'
import { defineTool } from '../defineTool.js'
import { ShellOutputWindow } from '../shell-output-window.js'

/**
 * A program the model wrote, calling the turn's own tools.
 *
 * Twenty tool calls to filter a list is twenty model turns, each at full
 * context size with the whole conversation resent. The same work is one
 * loop. That is the entire argument for this tool, and it only holds if the
 * loop cannot reach further than the twenty calls could have.
 *
 * **The program's reach is the TURN's reach, and nothing wider.** Every
 * capability it can call is a tool already in this turn's registry and
 * narrowed by the turn's `allowedTools`. The host dispatch records every
 * child in the turn and applies the turn's operator authorization gate. An
 * explicit allow proceeds; a denial or an undecided child fails closed and
 * leaves a durable refusal, because an already-executing parent cannot open
 * a second durable human-review turn on the program's behalf. With
 * `reviewCalls` an undecided child is put to the turn's review as a model's
 * own call is, with a question that lasts only as long as the program.
 *
 * Opt-in, and not in the default builtin set. A turn that does not need
 * model-authored control flow should not have a way to execute
 * model-authored text, and "the tool was there so it got used" is not a
 * threat model.
 */

const inputSchema = z.object({
	code: z
		.string()
		.min(1)
		.describe(
			'An async JavaScript body. Call a tool with `await call("tool_name", { ...input })`, print with `print(...)`, and `return` the result. No require, no process, no fetch — everything goes through `call`.',
		),
	tools: z
		.array(z.string())
		.describe(
			'The tools this program may call. It is refused any name not in this list, so keep it to what the program actually needs.',
		),
})

type CodeToolInput = z.infer<typeof inputSchema>

export const RUN_CODE_TOOL_NAME = 'run_code'

export interface RunCodeToolOptions {
	/** Defaults to the `worker_threads` backend. */
	readonly runtime?: CodeRuntime
	readonly timeoutMs?: number
	readonly maxOutputBytes?: number
	/**
	 * What a successful `call()` resolves to. Default: `text` (ToolResult.output).
	 * `structured` returns `{ output, data? }`, preserving JSON tool data for
	 * local filtering. Failures still reject; authority and dispatch are unchanged.
	 */
	readonly toolResultMode?: 'text' | 'structured'
	/**
	 * The only tools a program may call, on top of what the turn allows.
	 * Default: any tool the turn allows.
	 */
	readonly callableTools?: readonly string[]
	/**
	 * Check and review each call the program makes as a call the model made
	 * (`ToolDispatchOptions.review`), so one that needs a person's yes is asked
	 * about instead of refused. The program's time limit then counts only its own
	 * running, not the calls it waits on, and the tool itself is not marked
	 * destructive: it does nothing but make calls that are each judged. Each call
	 * keeps its own limit. Default: false.
	 */
	readonly reviewCalls?: boolean
}

const DEFAULT_TIMEOUT_MS = 30_000
const DEFAULT_MAX_OUTPUT = 64 * 1024

export function buildRunCodeTool(options: RunCodeToolOptions = {}) {
	const runtime = options.runtime ?? new WorkerCodeRuntime()

	return defineTool({
		name: RUN_CODE_TOOL_NAME,
		description: `Runs a short JavaScript program that can call this turn's own tools in a loop. Use it when the same tool would otherwise be called many times in a row — filtering, retrying, fanning out — and not for a single call. ${
			options.toolResultMode === 'structured'
				? 'Each successful call() returns { output: string, data?: JSON value }. Filter data locally and return only the needed result. Failed calls reject.'
				: 'Each successful call() returns the tool output string. Failed calls reject.'
		}${options.callableTools ? ` The program can call these tools only: ${options.callableTools.join(', ')}.` : ''}`,
		inputSchema,
		category: 'custom',
		permissions: [],
		// NOT read-only and NOT non-destructive, whatever the program turns
		// out to do. Its effects are the union of the tools it calls, which
		// is not knowable from the input — and a `readOnly: true` here would
		// let a read-only preset auto-approve a program whose whole purpose
		// is calling something else.
		// With `reviewCalls` the effects are judged call by call, so asking
		// about the program as well would ask twice.
		readOnly: false,
		destructive: options.reviewCalls !== true,
		concurrencySafe: false,
		// Its waits are not the program's running: each call has its own limit.
		...(options.reviewCalls ? { timeoutMs: Number.POSITIVE_INFINITY } : {}),

		async execute(input: CodeToolInput, context) {
			const dispatch = context.dispatchTool
			if (!dispatch) {
				return {
					success: false,
					output: '',
					error: 'This turn provides no way to dispatch a tool, so a program has nothing to call.',
				}
			}

			// The intersection, computed HERE rather than trusted from the
			// input. `tools` is model-authored: a program that listed every
			// tool it wished for would otherwise widen its own grant, which is
			// the privilege escalation this whole design exists to prevent.
			const turnAllows = context.allowedTools
			const granted = input.tools.filter(
				(name) =>
					(turnAllows === undefined || turnAllows.includes(name)) &&
					(options.callableTools === undefined || options.callableTools.includes(name)),
			)
			const refused = input.tools.filter((name) => !granted.includes(name))

			// What the program has printed, for a stop that arrives before it ends.
			const printed = new ShellOutputWindow()
			let shown: ToolOutputWindow | undefined
			if (context.abortSignal) offerPrintedOutput(context.abortSignal, () => shown)
			// Outside the kernel's executor nobody can say what a granted call did.
			const mayChange = () =>
				(context.abortSignal ? readMayChange(context.abortSignal) : undefined) ?? granted.length > 0

			const result = await runtime.run({
				source: input.code,
				allowedCalls: granted,
				timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
				...(options.reviewCalls ? { excludeHostCallTime: true } : {}),
				maxOutputBytes: options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT,
				...(context.abortSignal ? { signal: context.abortSignal } : {}),
				onOutput: (line) => {
					shown = printed.append('stdout', `${line}\n`)
				},
				onHostCall: async (request, operation) => {
					// Through the turn-owned nested dispatch: registry narrowing,
					// operator authorization, audit/event lineage and invocation
					// cancellation remain host-owned rather than worker-owned.
					try {
						const toolResult = await dispatch(request.name, request.input, {
							signal: operation.signal,
							runtimeToolCallId: operation.runtimeToolCallId,
							...(options.reviewCalls ? { review: true } : {}),
						})
						if (!toolResult.success) {
							return { ok: false, error: toolResult.error ?? 'the tool failed' }
						}
						return {
							ok: true,
							value:
								options.toolResultMode === 'structured'
									? {
											output: toolResult.output,
											...(toolResult.data !== undefined ? { data: toolResult.data } : {}),
										}
									: toolResult.output,
						}
					} catch (err) {
						return {
							ok: false,
							error: err instanceof Error ? err.message : String(err),
						}
					}
				},
			})

			const notes = [
				refused.length > 0
					? `[not granted, and refused to the program: ${refused.join(', ')} — this turn allows only ${(options.callableTools ?? turnAllows)?.join(', ') ?? 'the turn default'}]`
					: '',
				result.outputTruncated
					? '[the program printed more than the output limit and was cut here]'
					: '',
			].filter(Boolean)

			const body = [result.output, ...notes].filter(Boolean).join('\n')

			switch (result.outcome.status) {
				case 'completed':
					return {
						success: true,
						output: `${body}${body ? '\n' : ''}[returned] ${JSON.stringify(result.outcome.result) ?? 'undefined'}`,
						data: { calls: result.calls, truncated: result.outputTruncated },
					}
				case 'timed-out':
					return {
						success: false,
						output: body,
						// The output is carried on the failure too. A program that
						// printed its progress and then hung has told the model
						// where it got to, and discarding that leaves the model
						// retrying from the start.
						// A program changes nothing but through the calls it was granted.
						error: `The program ran longer than ${options.timeoutMs ?? DEFAULT_TIMEOUT_MS}ms and its worker was stopped. Admitted host calls were asked to cancel; an uncooperative one may still be running.${mayChange() ? ` ${STOPPED_CALL_ADVICE}` : ''}`,
					}
				case 'cancelled':
					return {
						success: false,
						output: body,
						error: 'The program was cancelled.',
					}
				default:
					return { success: false, output: body, error: result.outcome.error }
			}
		},
	})
}
