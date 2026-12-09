import type { ShellDialect } from '../../../types/tool/index.js'
import type { StreamingAdmit } from '../streaming-starts.js'
import type { IterationContext } from './phases/context.js'

/**
 * The turn's answer to "may this call start before the reply ends?", read
 * from the same rules the review reads: the authorization gate, the mode and
 * the repeat-call tracker.
 *
 * A call qualifies only when a rule says `allow` by itself, which is the
 * answer that lets a whole batch run without a question. A turn with no gate,
 * a mode that asks about reads, a step that must hand the task back, and a
 * call the tracker would refuse all leave the call to the batch.
 */
export function streamingAdmit(ctx: IterationContext): StreamingAdmit | undefined {
	const gate = ctx.verificationGate
	if (!gate || ctx.turnConfig?.handBack === true) return undefined
	return (call) => {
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
		if (result.decision !== 'allow') return false
		return ctx.repeatCalls?.refusal(call.name, call.input) === undefined
	}
}
