import {
	ASK_USER_QUESTION_ASYNC_TOOL_NAME,
	type ChatCompletionParams,
	type LLMProvider,
} from '@namzu/sdk'

/** What the desktop app names at `initialize` when it draws a question that does not wait. */
export const QUESTION_ASIDE_CAPABILITY = 'namzu/question-aside'

/**
 * Which models are given `ask_user_question_async`, the question that does not stop the work:
 * the GPT-6 family, by the last segment of the model id, so a gateway's `vendor/model` form
 * counts too. Every other model asks with `ask_user_question` and waits.
 */
export function takesAsideQuestions(model: string | undefined): boolean {
	const id = model?.split('/').pop() ?? ''
	return /^gpt-6(?:\.\d+)?(?:-|$)/.test(id)
}

/**
 * `provider`, sending the question that does not wait only with a model that takes it: a turn that
 * falls back to another model carries the same tool list.
 */
export function offeringAsideQuestionsWhereTaken(provider: LLMProvider): LLMProvider {
	function chatStream(params: ChatCompletionParams) {
		return provider.chatStream(
			takesAsideQuestions(params.model)
				? params
				: {
						...params,
						tools: params.tools?.filter(
							(tool) => tool.function.name !== ASK_USER_QUESTION_ASYNC_TOOL_NAME,
						),
					},
		)
	}
	return new Proxy(provider, {
		get(target, property) {
			if (property === 'chatStream') return chatStream
			const value: unknown = Reflect.get(target, property, target)
			return typeof value === 'function' ? value.bind(target) : value
		},
	})
}
