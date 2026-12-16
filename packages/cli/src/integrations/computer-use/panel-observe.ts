import type { ToolContext, ToolResult, createComputerUseTool } from '@namzu/sdk'

type ComputerUseTool = ReturnType<typeof createComputerUseTool>
type ActionInput = Parameters<ComputerUseTool['execute']>[0]

const OBSERVATION_ACTIONS = new Set([
	'list_windows',
	'screenshot',
	'ui_snapshot',
	'zoom',
	'cursor_position',
	'wait',
	'wait_for',
])

function isObservation(input: unknown): input is ActionInput {
	return (
		typeof input === 'object' &&
		input !== null &&
		'type' in input &&
		typeof input.type === 'string' &&
		OBSERVATION_ACTIONS.has(input.type)
	)
}

function refusal(): ToolResult {
	return {
		success: false,
		output: '',
		error:
			'This visual inspection turn is read-only. Use only list_windows, screenshot, ui_snapshot, zoom, cursor_position, wait or wait_for.',
	}
}

/** Restrict an existing computer-use tool to visual observation for a panel inspection turn. */
export function observationTool(tool: ComputerUseTool): ComputerUseTool {
	const description =
		'Inspect only. Use list_windows to identify a window, screenshot or ui_snapshot to observe it, and zoom for details. No clicks, typing, focus changes, clipboard or batches.'
	const schema = tool.modelInputSchema
	const fields = (schema?.properties ?? {}) as Record<string, unknown>
	const choices = (fields.type as { enum?: unknown })?.enum
	const allowed = Array.isArray(choices)
		? choices.filter((value) => OBSERVATION_ACTIONS.has(value))
		: [...OBSERVATION_ACTIONS]
	return {
		...tool,
		description,
		validationErrorHint: description,
		inputSchema: tool.inputSchema.refine(isObservation, description),
		...(schema && allowed.length
			? {
					modelInputSchema: {
						...schema,
						properties: {
							...Object.fromEntries(
								Object.entries(fields).filter(([field]) =>
									[
										'window_id',
										'screenshot_id',
										'ms',
										'region',
										'root',
										'max_depth',
										'timeout_ms',
										'condition',
										'query',
										'include_image',
										'marks',
									].includes(field),
								),
							),
							type: { type: 'string', enum: allowed },
						},
					},
				}
			: {}),
		isReadOnly: (input) => isObservation(input),
		isDestructive: (input) => !isObservation(input),
		requiresApproval: (input) => !isObservation(input) || (tool.requiresApproval?.(input) ?? false),
		capturesScreen: (input) => isObservation(input) && (tool.capturesScreen?.(input) ?? true),
		async execute(input: ActionInput, context: ToolContext): Promise<ToolResult> {
			if (!isObservation(input)) return refusal()
			return tool.execute(input, context)
		},
	}
}
