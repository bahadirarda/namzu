/**
 * `run_code` for the models built to work through it.
 *
 * A provider's model listing says how a model is meant to use tools. For one that
 * says `code_mode` or `code_mode_only` the turn also carries `run_code`, so a
 * search over many files is one program rather than one request per file. Every
 * other model gets the tools it always got, and there is no setting.
 *
 * What a program may call is reading, searching, editing and the shell. Each of
 * those calls is checked and asked about as the model's own call would be, so the
 * program itself is not a question.
 */

import {
	type ChatCompletionParams,
	type LLMProvider,
	RUN_CODE_TOOL_NAME,
	type ToolManager,
	type Toolset,
	buildRunCodeTool,
	toolset,
} from '@namzu/sdk'

const SOURCE_ID = 'code-mode'

const PROGRAM_TOOLS = ['read', 'ls', 'glob', 'grep', 'edit', 'write', 'bash', 'powershell']

/** The tools a program may call, of those this turn carries. */
export function programTools(carried: (name: string) => boolean): readonly string[] {
	return PROGRAM_TOOLS.filter(carried)
}

/** `run_code` over `callable`, which its description names to the model. */
export function codeModeToolset(callable: readonly string[]): Toolset {
	return toolset(SOURCE_ID, [
		{
			...buildRunCodeTool({ reviewCalls: true, callableTools: callable }),
			// A program may write, so the reply's other calls do not run beside it.
			executionBarrier: true,
		},
	])
}

/**
 * `provider`, offered `run_code` only on a request whose model writes programs.
 * A reply can change model while it runs, by the person's pick or by falling
 * back to another service, and each request is judged by the model it asks.
 */
export function offeringProgramsWhereAsked(provider: LLMProvider): LLMProvider {
	async function* chatStream(params: ChatCompletionParams) {
		const carries = params.tools?.some((tool) => tool.function.name === RUN_CODE_TOOL_NAME)
		const asked =
			!carries || (await modelWritesPrograms(provider, params.model, params.signal))
				? params
				: {
						...params,
						tools: params.tools?.filter((tool) => tool.function.name !== RUN_CODE_TOOL_NAME),
					}
		yield* provider.chatStream(asked)
	}
	return new Proxy(provider, {
		get(target, property) {
			if (property === 'chatStream') return chatStream
			const value: unknown = Reflect.get(target, property, target)
			return typeof value === 'function' ? value.bind(target) : value
		},
	})
}

/** Whether `name` is the program runner this module mounts, not another tool under its name. */
export function isCodeModeTool(
	manager: Pick<ToolManager, 'has' | 'sourceOf'>,
	name: string,
): boolean {
	return name === RUN_CODE_TOOL_NAME && manager.has(name) && manager.sourceOf(name).id === SOURCE_ID
}

/** Whether the provider's listing says `model` works through programs. No answer is no. */
export async function modelWritesPrograms(
	provider: Pick<LLMProvider, 'resolveToolMode'>,
	model: string | undefined,
	signal: AbortSignal | undefined,
): Promise<boolean> {
	if (!model || !provider.resolveToolMode) return false
	try {
		const mode = await provider.resolveToolMode(model, signal)
		return mode === 'code_mode' || mode === 'code_mode_only'
	} catch {
		return false
	}
}
