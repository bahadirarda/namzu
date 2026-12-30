import type { Message } from '../../../../types/message/index.js'
import type { ChatCompletionParams } from '../../../../types/provider/index.js'
import { effortForModel } from '../effort-clamp.js'
import { requestSettings } from '../step-settings.js'
import type { IterationContext } from './context.js'

/**
 * The request a server compaction is sent as: an ordinary step's own model,
 * route, tools and reasoning settings, around `messages`.
 */
export function serverCompactionParams(
	ctx: IterationContext,
	messages: Message[],
): ChatCompletionParams {
	const member = ctx.servingMember?.() ?? { index: 0, providerId: ctx.provider.id }
	const stepModel = ctx.contextModel ?? ctx.turnConfig.model
	const model = member.model ?? stepModel
	const { thinking } = ctx.turnConfig
	const { speed, ...asked } = requestSettings(ctx)
	let effort = asked.effort
	if (effort && stepModel !== ctx.turnConfig.model) {
		effort = effortForModel(ctx.provider, stepModel, effort, ctx.turnConfig.model, thinking)
	}
	let tools: ChatCompletionParams['tools']
	try {
		tools = ctx.tools.toLLMTools(ctx.allowedTools)
	} catch {
		// A registry that cannot render is the next model call's to report.
	}
	return {
		model: stepModel,
		providerRoute: { providerId: member.providerId, model, chainIndex: member.index },
		messages,
		...(tools && tools.length > 0 ? { tools } : {}),
		cacheKey: ctx.recorder.sessionId,
		cacheControl: { type: 'auto' },
		...(thinking ? { thinking } : {}),
		...(effort ? { effort } : {}),
		...(speed ? { speed } : {}),
		signal: ctx.abortController.signal,
	}
}
