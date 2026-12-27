/**
 * A question that does not stop the work: the call returns at once, the turn
 * goes on, and the person's answer arrives later as an ordinary message from
 * them. It sits beside `ask_user_question`, which waits.
 *
 * Nothing here parks or resumes a turn, and no later call is held behind it
 * (`behind-question.ts` holds calls only after the waiting tool). The host
 * draws the question from this call's facts, or from the `ask` callback.
 */

import { z } from 'zod'
import type { ToolDefinition, ToolFacts } from '../../types/tool/index.js'
import { defineTool } from '../defineTool.js'

export const ASK_USER_QUESTION_ASYNC_TOOL_NAME = 'ask_user_question_async' as const

/** The most questions one call, and the most options one question, may hold. */
const MAX_ENTRIES = 32
const MAX_TITLE = 2_000
/** Bytes, as a card and a terminal row can hold. */
const MAX_OPTION_BYTES = 512

export interface AsyncUserQuestion {
	/** The whole question, readable on its own. */
	readonly title: string
	/** Suggested answers. The person can always write their own. */
	readonly options?: readonly string[]
}

export interface AskUserQuestionAsyncToolOptions {
	/** Whether a person can answer in this run. When false, the call says so and asks nothing. */
	readonly answerable: () => boolean
	/** Hears the accepted questions, for a host that does not draw them from the call's facts. */
	readonly ask?: (questions: readonly AsyncUserQuestion[], toolUseId: string) => void
}

const option = z
	.string()
	.min(1)
	.refine((value) => new TextEncoder().encode(value).length <= MAX_OPTION_BYTES, {
		message: `An option is at most ${MAX_OPTION_BYTES} bytes.`,
	})

const inputSchema = z.object({
	questions: z
		.array(
			z.object({
				title: z
					.string()
					.min(1)
					.max(MAX_TITLE)
					.describe('The complete question, with whatever the person needs to answer it.'),
				options: z
					.array(option)
					.min(1)
					.max(MAX_ENTRIES)
					.optional()
					.describe('Answers to offer. Leave out when they cannot be listed.'),
			}),
		)
		.min(1)
		.max(MAX_ENTRIES),
})

const DESCRIPTION =
	'Ask the person something without stopping: the call returns at once, the turn goes on, and their answer arrives later as a new message from them. Use it only for missing information, a preference, a constraint, a clarification or an approval that other work can go on without; keep working on what does not depend on the answer, and do not act on what does until it arrives. Keep each question short and complete on its own. Offer options when the answers can be listed; the person can always write their own, none is chosen for them, and they may not answer. Never ask for a password or a secret.'

const NOBODY =
	'No one can answer in this run, so nothing was asked. Go on with your best judgment without assuming consent.'

const ACCEPTED =
	'Shown to the person. Their answer, if they give one, arrives later as a new message from them; do not wait for it.'

export function buildAskUserQuestionAsyncTool(
	options: AskUserQuestionAsyncToolOptions,
): ToolDefinition {
	return defineTool({
		name: ASK_USER_QUESTION_ASYNC_TOOL_NAME,
		description: DESCRIPTION,
		inputSchema,
		category: 'custom',
		permissions: [],
		readOnly: true,
		// What it puts in front of the person must not come from an answer that is thrown away.
		executionBarrier: true,
		destructive: false,
		concurrencySafe: true,
		presentCall: () => ({ kind: 'generic', label: 'Asked a question' }),
		async execute(input, context) {
			const { questions } = inputSchema.parse(input)
			if (!options.answerable()) return { success: false, output: '', error: NOBODY }
			options.ask?.(questions, context.toolUseId ?? '')
			const facts: ToolFacts = { kind: 'async_questions', questions }
			return { success: true, output: ACCEPTED, facts }
		},
	})
}
