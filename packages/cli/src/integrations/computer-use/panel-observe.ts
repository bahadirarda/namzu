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
		'Inspect only. For a general question about the visible desktop, use one current display screenshot if available. Do not capture each listed window. A listing can include covered windows. For a specific window, use list_windows and observe only that target. For a named control use ui_snapshot with query. For tiny details use zoom or a focused window screenshot with detail high. No clicks, typing, focus changes, clipboard or batches.'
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
										'detail',
										'display_reason',
										'display',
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
