/**
 * `suggest_task` and `dismiss_task`: a task the model noticed beside the one it was given, offered
 * to the person instead of done.
 *
 * The desktop application draws the offer from the call's facts and does the starting: nothing here
 * creates a conversation or runs anything. It names the capability below at `initialize`.
 */
import { randomBytes } from 'node:crypto'
import { type ToolDefinition, defineTool, mcpJsonSchemaToZod } from '@namzu/sdk'

/** What the application names in `initialize` when it can offer a suggested task. */
export const TASK_SUGGESTION_CAPABILITY = 'namzu/task-suggestion'
export const SUGGEST_TASK_TOOL = 'suggest_task'
export const DISMISS_TASK_TOOL = 'dismiss_task'

const SUGGEST_DESCRIPTION =
	'Offer the person a task you noticed that is outside what they asked for (a second bug, dead code, a missing test), without doing it. The offer appears beside the conversation: they start it in a new conversation, have you do it here, or dismiss it. Your reply goes on and nothing starts by itself. Write the prompt so that it can be followed with no knowledge of this conversation: name the files and say what is wrong. Do not use it for work you were asked to do.'

const DISMISS_DESCRIPTION =
	'Withdraw a task you offered with suggest_task when it no longer holds: you fixed it yourself, it was wrong, or the person said no in words.'

export function buildTaskSuggestionTools(): ToolDefinition[] {
	return [
		defineTool({
			name: SUGGEST_TASK_TOOL,
			description: SUGGEST_DESCRIPTION,
			inputSchema: mcpJsonSchemaToZod({
				type: 'object',
				properties: {
					title: {
						type: 'string',
						minLength: 1,
						maxLength: 200,
						description: 'What to do, as an instruction, under 60 characters.',
					},
					tldr: {
						type: 'string',
						minLength: 1,
						maxLength: 2000,
						description: 'One or two plain sentences on what is wrong and why it matters.',
					},
					prompt: {
						type: 'string',
						minLength: 1,
						maxLength: 32000,
						description: 'The whole instruction the new conversation starts from.',
					},
				},
				required: ['title', 'tldr', 'prompt'],
				additionalProperties: false,
			}),
			category: 'custom',
			permissions: [],
			readOnly: true,
			// Not run while the answer still streams: a discarded one must leave no card behind.
			executionBarrier: true,
			destructive: false,
			concurrencySafe: true,
			presentCall: () => ({ kind: 'generic', label: 'Suggest a task' }),
			async execute(raw) {
				const input = raw as { title: string; tldr: string; prompt: string }
				const taskId = `task_${randomBytes(4).toString('hex')}`
				return {
					success: true,
					output: `Offered to the person as ${taskId}. They decide whether to start it; go on with what you were asked.`,
					data: { taskId },
					facts: {
						kind: 'task_suggestion',
						taskId,
						title: input.title,
						tldr: input.tldr,
						prompt: input.prompt,
					},
				}
			},
		}),
		defineTool({
			name: DISMISS_TASK_TOOL,
			description: DISMISS_DESCRIPTION,
			inputSchema: mcpJsonSchemaToZod({
				type: 'object',
				properties: {
					task_id: {
						type: 'string',
						pattern: '^task_[0-9a-f]{8}$',
						description: 'The id suggest_task returned.',
					},
				},
				required: ['task_id'],
				additionalProperties: false,
			}),
			category: 'custom',
			permissions: [],
			readOnly: true,
			// Not run while the answer still streams: a discarded one must leave no card behind.
			executionBarrier: true,
			destructive: false,
			concurrencySafe: true,
			presentCall: () => ({ kind: 'generic', label: 'Withdraw a suggestion' }),
			async execute(raw) {
				const { task_id: taskId } = raw as { task_id: string }
				return {
					success: true,
					output: `Withdrawn ${taskId} if it was still waiting. The person may already have started it.`,
					data: { taskId },
					facts: { kind: 'task_withdrawn', taskId },
				}
			},
		}),
	]
}
