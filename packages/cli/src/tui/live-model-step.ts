import type { PrepareStep, ReasoningEffort } from '@namzu/sdk'

import type { FastTier } from './fast-mode.js'

/** What the operator changed while a reply runs, asked anew for every request of that reply. */
export interface LiveTurnSettings {
	/** The model picked for this session's provider; `undefined` keeps the turn's. */
	readonly model?: () => string | undefined
	/** The effort for this request, `null` for the model's own default; `undefined` keeps the turn's. */
	readonly effort?: () => ReasoningEffort | null | undefined
	/** The speed for this request, `null` for standard; `undefined` keeps the turn's. */
	readonly speed?: () => FastTier | null | undefined
}

/**
 * Let what an operator picks while a reply is being written take effect on a
 * later request of that same reply.
 *
 * The request already in flight is never touched: the kernel prepares every
 * step from scratch before it asks the model, so the pick is read here, once
 * per request, and a change lands on the first request after it. Effort and
 * speed are handed on as functions, because a message may still join the
 * request after this step ran and bring its effort with it.
 *
 * Only a model the session's own provider serves belongs here; moving to
 * another provider rebuilds the session and waits for the reply to end.
 */
export function createLiveModelStep({ model, effort, speed }: LiveTurnSettings): PrepareStep {
	return () => {
		const pick = model?.()
		return {
			...(pick ? { model: pick } : {}),
			...(effort ? { effort } : {}),
			...(speed ? { speed } : {}),
		}
	}
}
