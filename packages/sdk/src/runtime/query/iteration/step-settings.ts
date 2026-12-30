import type { InferenceSpeed, ReasoningEffort } from '../../../types/provider/index.js'
import type { StepSetting } from '../../../types/session/index.js'
import type { IterationContext } from './phases/context.js'

/**
 * The effort and speed a request sent now goes out with: what the last
 * prepared step asked for, else the turn's own.
 *
 * Read once per request, when it is put together. A step may answer with a
 * function, so a message that joined the request after the step was prepared
 * is seen by it.
 */
export function requestSettings(ctx: Pick<IterationContext, 'stepSettings' | 'turnConfig'>): {
	effort?: ReasoningEffort
	speed?: InferenceSpeed
} {
	const effort = settled(ctx.stepSettings?.effort, ctx.turnConfig.effort)
	const speed = settled(ctx.stepSettings?.speed, ctx.turnConfig.speed)
	return { ...(effort ? { effort } : {}), ...(speed ? { speed } : {}) }
}

function settled<T extends string>(
	setting: StepSetting<T> | undefined,
	configured: T | undefined,
): T | undefined {
	let value: T | null | undefined
	try {
		value = typeof setting === 'function' ? setting() : setting
	} catch {
		// Tuning never fails a request: the turn's own value stands.
	}
	return value === undefined ? configured : (value ?? undefined)
}
