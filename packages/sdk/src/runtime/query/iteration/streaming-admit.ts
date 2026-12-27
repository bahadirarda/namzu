import type { GateEvaluationResult } from '../../../types/authorization/index.js'
import type { ToolCallSummary } from '../../../types/hitl/index.js'
import type { ShellDialect } from '../../../types/tool/index.js'
import type { AdmittedCall, StreamingAdmit } from '../streaming-starts.js'
import type { IterationContext } from './phases/context.js'

type Reviewed = NonNullable<AdmittedCall['review']>

/**
 * The turn's answer to "may this call start before the reply ends?", read
 * from the same rules the review reads: the authorization gate, the mode and
 * the repeat-call tracker.
 *
 * A call qualifies when a rule says `allow` by itself, which is the answer
 * that lets a whole batch run without a question. A call that is not a plain
 * read (`review` set, asked through `acting` first) also qualifies when the
 * review would run it without asking anyone: see {@link runsUnasked}. A turn
 * with no gate, a mode that asks about reads, a step that must hand the task
 * back, and a call the tracker would refuse all leave the call to the batch.
 */
export function streamingAdmit(
	ctx: IterationContext,
	/** Awaited before a call that is not a plain read starts: the record of changes begins. */
	beforeActing?: (name: string, input: unknown) => Promise<void>,
): StreamingAdmit | undefined {
	const gate = ctx.verificationGate
	if (!gate || ctx.turnConfig?.handBack === true) return undefined
	const qualifies = (call: AdmittedCall): boolean => {
		if (ctx.reviewAllowedCalls?.() === true) return false
		const mode = ctx.reviewMode?.()
		if (mode === 'plan' || mode === 'strict') return false
		if (!ctx.tools.has(call.name)) return false
		const executor = ctx.toolExecutor as { commandDialect?: (name: string) => ShellDialect }
		const dialect =
			typeof executor.commandDialect === 'function'
				? { commandDialect: executor.commandDialect(call.name) }
				: {}
		const result = gate.evaluate({
			toolName: call.name,
			toolInput: call.input,
			toolDef: ctx.tools.get(call.name),
			...dialect,
			toolSource: ctx.tools.sourceOf(call.name),
			sessionId: ctx.recorder.sessionId,
			...(mode === undefined ? {} : { reviewMode: mode }),
		})
		if (result.decision === 'deny') return false
		if (ctx.repeatCalls?.refusal(call.name, call.input) !== undefined) return false
		if (!call.review) return result.decision === 'allow'
		// Calls the host asks about together are asked before any of them runs.
		if (judgesWholeReplies(ctx) || ctx.perCallReview?.askTogether) return false
		return result.decision === 'allow' || runsUnasked(ctx, call.review, result)
	}
	const admit = (call: AdmittedCall): boolean | Promise<boolean> => {
		if (!qualifies(call)) return false
		if (!call.review || !beforeActing) return true
		return beforeActing(call.name, call.input).then(() => true)
	}
	return Object.assign(admit, { acting: qualifies })
}

/**
 * A hook that may still fail the reply once it is whole, or that is promised
 * every step's calls together: a call that changes something waits for it.
 */
function judgesWholeReplies(ctx: IterationContext): boolean {
	const hooks = ctx.pluginManager
	return (
		hooks?.hasHooks?.('post_llm_call') === true || hooks?.hasHooks?.('post_tool_batch') === true
	)
}

/**
 * Whether the review would run a call the rules left to it without asking
 * anyone: an approval already given in this turn covers it, or the host says
 * its handler approves it as it stands. A rule written to ask, and a
 * `permission_request` hook, which answers before any handler, both wait for
 * the end of the reply.
 */
function runsUnasked(ctx: IterationContext, call: Reviewed, result: GateEvaluationResult): boolean {
	const floor = result.matchedRule?.type === 'deny_dangerous_patterns'
	if (result.matchedRule !== null && !floor) return false
	if (ctx.pluginManager?.hasHooks?.('permission_request') === true) return false
	const summary: ToolCallSummary = {
		id: call.id,
		name: call.name,
		input: call.input,
		isDestructive: ctx.tools.get(call.name)?.isDestructive?.(call.input) === true,
		authorization: { decision: 'review', ...(result.reason ? { reason: result.reason } : {}) },
	}
	if (!floor && ctx.toolGrants?.covers(summary) === true) return true
	return ctx.approvesUnasked?.(summary) === true
}
