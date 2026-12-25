/**
 * The one tool that turns a turn around to face the human.
 *
 * It used to be built inside `buildCoordinatorTools`, which needs a gateway,
 * a scheduler and a roster the question has no use for — so a host that
 * wanted only this tool (an interactive terminal with no delegation) had to
 * assemble the whole coordinator set and fish the question out of it, and
 * had to invent a turn id at build time because the builder demanded one.
 * This builder needs the park handler and nothing else; the turn id is read
 * from the calling `ToolContext` unless the host pins one.
 */

import { z } from 'zod'
import type { PendingAnswers, QuestionParkRecorder } from '../../runtime/query/question-park.js'
import type {
	HITLResumeDecision,
	ResumeHandler,
	UserQuestionData,
	UserQuestionItem,
	UserQuestionOption,
} from '../../types/hitl/index.js'
import type { SessionId, TurnId } from '../../types/ids/index.js'
import type { ToolDefinition, ToolFacts, ToolResult } from '../../types/tool/index.js'
import { generateCheckpointId } from '../../utils/id.js'
import { defineTool } from '../defineTool.js'
import { questionOptions } from './question-options.js'

/** Internal identity shared by the builder and the agent authority boundary. */
export const ASK_USER_QUESTION_TOOL_NAME = 'ask_user_question' as const

/**
 * The single closed shape a capable provider constrains this call to.
 *
 * `options` arriving as a STRING is the failure this exists for: a model that
 * serializes the array once tends to keep doing it, and the parse error it
 * gets back never says the array was the problem.
 * `additionalProperties: false` turns that into a refusal at generation time
 * rather than a rejection after the fact.
 */
const askUserQuestionItemModelSchema: Record<string, unknown> = {
	type: 'object',
	properties: {
		question: {
			type: 'string',
			description: 'Full question text — clear, specific, and ending with a question mark.',
		},
		header: {
			type: 'string',
			description:
				'Optional very short topic label, no more than 24 characters; unique within the call.',
		},
		kind: {
			type: 'string',
			enum: ['choice', 'text', 'number'],
			description:
				'How the person answers. "choice" (the default) picks from options; "text" is an open box with no options; "number" is a number field and needs min and max.',
		},
		description: {
			type: 'string',
			description: 'Optional one helper line shown under the question.',
		},
		placeholder: {
			type: 'string',
			description:
				'Only for kind "text": a short example shown in the empty box, such as a sample value.',
		},
		min: { type: 'number', description: 'Only for kind "number": the smallest value.' },
		max: { type: 'number', description: 'Only for kind "number": the largest value.' },
		step: { type: 'number', description: 'Only for kind "number": the size of one step.' },
		defaultValue: {
			type: 'number',
			description: 'Only for kind "number": the value the field starts on, between min and max.',
		},
		unit: {
			type: 'string',
			description: 'Only for kind "number": what the number counts, such as "px" or "slides".',
		},
		options: {
			type: 'array',
			description:
				'Only for kind "choice": a JSON array of 2-4 genuinely distinct, context-derived option objects. Leave it out for "text" and "number".',
			items: {
				type: 'object',
				properties: {
					label: {
						type: 'string',
						description:
							'Concise option label, plain text: no "(Recommended)" or other parenthesised note at the end, in any language.',
					},
					description: {
						type: 'string',
						description: 'Optional one-line explanation of what changes if selected.',
					},
					recommended: {
						type: 'boolean',
						description:
							'True on the option you recommend; put that option first. The host shows the recommendation, so never write it into the label.',
					},
					preview: {
						type: 'string',
						description:
							'Optional plain text or markdown shown beside the options while this one is focused: a snippet, a mock-up, a side-by-side. Leave it out unless it helps the choice.',
					},
				},
				required: ['label'],
				additionalProperties: false,
			},
		},
		multiSelect: {
			type: 'boolean',
			description: 'True only when several options can apply at once.',
		},
		allowFreeText: {
			type: 'boolean',
			description: 'Whether the user may answer in their own words.',
		},
	},
	required: ['question'],
	additionalProperties: false,
}

/**
 * The single closed shape a capable provider constrains this call to: a
 * `questions` array of one to four questions. The older single-question
 * input (`question` and `options` at the top level) is still accepted at
 * run time as a one-element batch, but is not offered to the model.
 */
const askUserQuestionModelInputSchema: Record<string, unknown> = {
	type: 'object',
	properties: {
		title: {
			type: 'string',
			description: 'Optional one short line shown above the questions, naming what they are for.',
		},
		questions: {
			type: 'array',
			description:
				'A JSON array of 1-4 questions. Batch only related decisions that all block your next step; ask a single decision as one entry.',
			items: askUserQuestionItemModelSchema,
		},
	},
	required: ['questions'],
	additionalProperties: false,
}

/** The most questions one call may carry. */
export const MAX_QUESTIONS_PER_CALL = 4

const optionSchema = z
	.object({
		label: z
			.string()
			.min(1)
			.max(80)
			.describe(
				'Concise option label (1-5 words), plain text: no "(Recommended)" or other parenthesised note at the end.',
			),
		description: z
			.string()
			.max(300)
			.optional()
			.describe('One line on what practically changes if this option is chosen.'),
		recommended: z
			.boolean()
			.optional()
			.describe(
				'True on the option you recommend; put it first. Never write the recommendation into the label.',
			),
		preview: z
			.string()
			.max(4000)
			.optional()
			.describe(
				'Optional plain text or markdown shown beside the options while this one is focused.',
			),
	})
	.strict()

const QUESTION_KINDS = ['choice', 'text', 'number'] as const

const questionObjectSchema = z
	.object({
		question: z
			.string()
			.min(1)
			.describe('Full question text — clear, specific, ends with a question mark.'),
		header: z
			.string()
			.max(24)
			.optional()
			.describe('Very short topic label for the question (e.g. "Audience", "Auth method").'),
		kind: z
			.enum(QUESTION_KINDS)
			.optional()
			.default('choice')
			.describe('How the person answers: choice (default), text or number.'),
		description: z.string().max(300).optional().describe('One helper line under the question.'),
		placeholder: z.string().max(200).optional().describe('Hint in the empty text box.'),
		min: z.number().finite().optional(),
		max: z.number().finite().optional(),
		step: z.number().finite().optional(),
		defaultValue: z.number().finite().optional(),
		unit: z.string().max(24).optional(),
		options: z
			.array(optionSchema)
			.max(4)
			.optional()
			.describe('2-4 genuinely distinct, context-derived options; only for choice questions.'),
		multiSelect: z
			.boolean()
			.optional()
			.default(false)
			.describe('True only when several options can apply at once.'),
		allowFreeText: z
			.boolean()
			.optional()
			.default(true)
			.describe('Whether the user may answer in their own words.'),
	})
	.strict()

const NUMBER_ONLY_FIELDS = ['min', 'max', 'step', 'defaultValue', 'unit'] as const

/**
 * Each kind has one shape, and a field that belongs to another kind is
 * refused with the shape the kind expects, so the model can correct the call
 * rather than guess which field was the problem.
 */
const questionSchema = questionObjectSchema.superRefine((q, ctx) => {
	const fail = (path: string, message: string): void => {
		ctx.addIssue({ code: 'custom', path: [path], message })
	}
	const optionCount = q.options?.length ?? 0
	if (q.kind === 'choice') {
		if (optionCount < 2) {
			fail(
				'options',
				'A "choice" question needs "options": a JSON array of 2-4 objects. For an open answer use {"kind":"text"} with no options; for a quantity use {"kind":"number","min":..,"max":..}.',
			)
		}
		for (const key of ['placeholder', ...NUMBER_ONLY_FIELDS] as const) {
			if (q[key] !== undefined) {
				fail(
					key,
					`"${key}" does not apply to a "choice" question. Use {"kind":"${key === 'placeholder' ? 'text' : 'number'}"} for it, or remove the field.`,
				)
			}
		}
		return
	}
	if (optionCount > 0) {
		fail(
			'options',
			`A "${q.kind}" question takes no "options": the person types the answer. Remove "options", or use a "choice" question.`,
		)
	}
	if (q.multiSelect) {
		fail('multiSelect', `"multiSelect" applies only to "choice" questions, not "${q.kind}".`)
	}
	if (q.kind === 'text') {
		for (const key of NUMBER_ONLY_FIELDS) {
			if (q[key] !== undefined) {
				fail(
					key,
					`"${key}" applies only to "number" questions. A "text" question takes {"question":"...?","kind":"text","placeholder":"e.g. ..."}.`,
				)
			}
		}
		return
	}
	// number
	if (q.placeholder !== undefined) {
		fail('placeholder', '"placeholder" applies only to "text" questions.')
	}
	if (q.min === undefined || q.max === undefined) {
		fail(
			'min',
			'A "number" question needs both "min" and "max": {"question":"...?","kind":"number","min":1,"max":10,"step":1,"unit":"slides"}.',
		)
		return
	}
	if (q.min >= q.max) fail('max', '"max" must be greater than "min".')
	if (q.step !== undefined && q.step <= 0) fail('step', '"step" must be greater than zero.')
	if (q.defaultValue !== undefined && (q.defaultValue < q.min || q.defaultValue > q.max)) {
		fail('defaultValue', '"defaultValue" must lie between "min" and "max".')
	}
})

/**
 * The old single-question input is a one-element batch. Anything that has
 * `questions` is left alone, so a call mixing both shapes fails the strict
 * object below instead of silently dropping one.
 */
function batchFromLegacy(input: unknown): unknown {
	if (typeof input !== 'object' || input === null || Array.isArray(input)) return input
	const record = input as Record<string, unknown>
	if ('questions' in record || !('question' in record)) return input
	return { questions: [record] }
}

const inputSchema = z
	.preprocess(
		batchFromLegacy,
		z
			.object({
				title: z
					.string()
					.max(120)
					.optional()
					.describe('One short line above the questions, naming what they are for.'),
				questions: z
					.array(questionSchema)
					.min(1)
					.max(MAX_QUESTIONS_PER_CALL)
					.describe('1-4 related questions, asked together; one answer comes back per question.'),
			})
			.strict(),
	)
	.superRefine((value, ctx) => {
		const questions = value.questions.map((q) => q.question.trim().toLowerCase())
		if (new Set(questions).size !== questions.length) {
			ctx.addIssue({
				code: 'custom',
				path: ['questions'],
				message: 'Question texts must be unique within one call.',
			})
		}
		const headers = value.questions.flatMap((q) =>
			q.header !== undefined ? [q.header.trim().toLowerCase()] : [],
		)
		if (new Set(headers).size !== headers.length) {
			ctx.addIssue({
				code: 'custom',
				path: ['questions'],
				message:
					'Headers must be unique within one call: a host uses them as tab labels and answer keys.',
			})
		}
	})

export interface AskUserQuestionToolOptions {
	/** Where the question goes; the turn parks on it until an answer comes back. */
	resumeHandler: ResumeHandler
	/**
	 * The session and turn the park is recorded against. Omit them and the
	 * tool uses those of the call that asked, which is right in every case but
	 * a host that answers questions for a turn other than the one it drives.
	 */
	sessionId?: SessionId
	turnId?: TurnId
	/** See the same field on `CoordinatorToolsOptions`. */
	questionParks?: QuestionParkRecorder
	/** See the same field on `CoordinatorToolsOptions`. */
	pendingAnswers?: PendingAnswers
	/**
	 * The name of the tool this host mounts for approving a plan, so the
	 * description points at a tool the model has. Omit it where no such tool is
	 * mounted by name; the description then says "the plan-approval tool".
	 */
	planApprovalTool?: string
	/**
	 * The tool's description, in place of the built-in one, for a host that says
	 * the rules of asking in its own words. It should keep that an unanswered
	 * question is not consent; `planApprovalTool` does not change it.
	 */
	description?: string
}

const NO_ANSWER_TEXT =
	'The user did not answer this question. Do not assume a choice or consent; proceed on your best judgment or continue without this information.'

const DISCUSS_TEXT =
	"The user doesn't want to answer yet: they want to talk the question over first. Do not assume a choice or consent, and do not ask again. Reply briefly, ask what is unclear, and follow what they say next."

const DISCUSS_BATCH_TEXT =
	"The user doesn't want to answer yet: they want to talk these questions over first. Do not assume a choice or consent, and do not ask again. Reply briefly, ask what is unclear, and follow what they say next."

/** The questions a talk-it-over left open, each with its options and the fact that nothing was answered. */
function discussQuestions(items: readonly UserQuestionItem[]): string {
	return items
		.map((i) => {
			const options =
				i.options.length > 0 ? `\n  Options: ${i.options.map((o) => o.label).join(' / ')}` : ''
			return `- "${i.question}"${options}\n  (No answer provided)`
		})
		.join('\n')
}

const NO_ANSWER_BATCH_TEXT =
	'The user did not answer these questions. Do not assume a choice or consent; proceed on your best judgment or continue without this information.'

/** One question's answer as the tool reads it, after the host's entry is checked. */
interface ReadAnswer {
	readonly item: UserQuestionItem
	readonly selected: readonly {
		id: string
		label: string
		description?: string
		recommended?: true
	}[]
	readonly freeText: string
}

const isAnswered = (answer: ReadAnswer): boolean =>
	answer.selected.length > 0 || answer.freeText !== ''

/**
 * Which answer belongs to which question. `answers` is the batch form; a
 * decision without it answers the FIRST question only — the shape a host
 * that predates batches sends, and what a single-question call has always
 * received. An entry that names no question of this call, or names one
 * twice, is dropped: it was meant for something else.
 */
function readAnswers(
	items: readonly UserQuestionItem[],
	decision: Extract<HITLResumeDecision, { action: 'answer_question' }>,
): ReadAnswer[] {
	const entries =
		decision.answers ??
		(items[0]
			? [
					{
						questionId: items[0].id,
						selectedOptionIds: decision.selectedOptionIds,
						freeText: decision.freeText,
					},
				]
			: [])
	const byId = new Map<string, (typeof entries)[number]>()
	for (const entry of entries) {
		if (!byId.has(entry.questionId)) byId.set(entry.questionId, entry)
	}
	return items.map((item) => {
		const entry = byId.get(item.id)
		// The label the user saw, never a marker: `questionOptions` took it
		// out. Whether it was the recommended option is a field of its own.
		const chosen = (entry?.selectedOptionIds ?? [])
			.map((id) => item.options.find((opt) => opt.id === id))
			.filter((opt): opt is UserQuestionOption => opt !== undefined)
		const selected = (item.multiSelect ? chosen : chosen.slice(0, 1)).map((opt) => ({
			id: opt.id,
			label: opt.label,
			...(opt.description ? { description: opt.description } : {}),
			...(opt.recommended === true ? { recommended: true as const } : {}),
		}))
		const typed = entry?.freeText?.trim() ?? ''
		// A number the person typed must be a number inside the range the question named,
		// whichever host collected it; anything else is no answer, never a guess.
		const fits = item.kind !== 'number' || numberFits(item, typed)
		return { item, selected, freeText: fits ? typed : '' }
	})
}

function numberFits(item: UserQuestionItem, text: string): boolean {
	if (text === '') return true
	const value = Number(text)
	if (!Number.isFinite(value)) return false
	return (
		(item.min === undefined || value >= item.min) && (item.max === undefined || value <= item.max)
	)
}

/**
 * What each picked option means, in the context of the question it answers:
 * the option's description, which the model wrote and the person read when
 * choosing. Nothing for an option that carried none, and nothing broader
 * than the options that were actually picked.
 */
function pickedMeanings(answers: readonly ReadAnswer[], batch: boolean): string {
	const lines = answers.flatMap(({ item, selected }) =>
		selected.flatMap((s) =>
			s.description
				? [`- "${s.label}"${batch ? ` (${labelOf(item)})` : ''}: ${s.description}`]
				: [],
		),
	)
	return lines.length > 0 ? `\nWhat the picked options mean:\n${lines.join('\n')}` : ''
}

/**
 * The longest question a host is sent back with the answers, the longest its card accepts. A longer
 * one is cut and ends in an ellipsis.
 */
const MAX_FACT_QUESTION = 2_000

const factQuestion = (question: string): string =>
	question.length > MAX_FACT_QUESTION ? `${question.slice(0, MAX_FACT_QUESTION - 1)}…` : question

/** What the person answered, as typed fields: the host draws its block from these, not from the receipt text. */
function questionFacts(
	outcome: 'answered' | 'discussed' | 'unanswered',
	answers: readonly ReadAnswer[],
): ToolFacts {
	return {
		kind: 'questions',
		outcome,
		questions: answers.map(({ item, selected, freeText }) => ({
			question: factQuestion(item.question),
			...(item.header !== undefined ? { header: item.header } : {}),
			...(item.kind === 'number' && item.unit !== undefined ? { unit: item.unit } : {}),
			options: item.options.map((o) => o.label),
			...(selected.length > 0 ? { picked: selected.map((s) => s.label) } : {}),
			...(freeText ? { freeText } : {}),
			answered: outcome === 'answered' && isAnswered({ item, selected, freeText }),
		})),
	}
}

function describeSingle(answer: ReadAnswer): {
	output: string
	data: Record<string, unknown>
	facts: ToolFacts
} {
	const { item, selected, freeText } = answer
	let output: string
	if (selected.length > 0) {
		const joined = selected.map((s) => `"${s.label}"`).join(', ')
		output = `User answered "${item.question}": ${joined}`
		if (freeText) output += `\nAdditional note from the user: "${freeText}"`
	} else {
		output =
			item.kind === undefined
				? `User answered "${item.question}" in their own words: "${freeText}"`
				: `User answered "${item.question}": "${freeText}"`
	}
	output += pickedMeanings([answer], false)
	return {
		output,
		facts: questionFacts('answered', [answer]),
		data: {
			question: item.question,
			selected,
			...(freeText ? { freeText } : {}),
			answered: true,
		},
	}
}

const labelOf = (item: UserQuestionItem): string => item.header ?? item.question

function describeBatch(answers: readonly ReadAnswer[]): {
	output: string
	data: Record<string, unknown>
	facts: ToolFacts
} {
	const lines = answers.map((answer) => {
		const { item, selected, freeText } = answer
		if (selected.length > 0) {
			const joined = selected.map((s) => `"${s.label}"`).join(', ')
			return `${labelOf(item)}: ${joined}${freeText ? ` (note: "${freeText}")` : ''}`
		}
		if (freeText) {
			return item.kind === undefined
				? `${labelOf(item)} (own words): "${freeText}"`
				: `${labelOf(item)}: "${freeText}"`
		}
		return `${labelOf(item)}: not answered, assume nothing`
	})
	const answered = answers.filter(isAnswered).length
	return {
		output: `The user answered ${answered} of ${answers.length} questions:\n${lines.join('\n')}${pickedMeanings(answers, true)}`,
		facts: questionFacts('answered', answers),
		data: {
			questions: answers.map(({ item }) => ({
				questionId: item.id,
				...(item.header !== undefined ? { header: item.header } : {}),
				question: item.question,
			})),
			answers: answers.map((answer) => ({
				questionId: answer.item.id,
				...(answer.item.header !== undefined ? { header: answer.item.header } : {}),
				question: answer.item.question,
				selected: answer.selected,
				...(answer.freeText ? { freeText: answer.freeText } : {}),
				answered: isAnswered(answer),
			})),
			answered: true,
		},
	}
}

export function buildAskUserQuestionTool(config: AskUserQuestionToolOptions): ToolDefinition {
	const parkHandler = config.resumeHandler
	const { questionParks, pendingAnswers } = config
	const planApproval = config.planApprovalTool
		? `\`${config.planApprovalTool}\``
		: 'the plan-approval tool'
	return defineTool({
		name: ASK_USER_QUESTION_TOOL_NAME,
		description:
			config.description ??
			'Ask the user when you are blocked on a decision that is genuinely theirs to make: one you cannot resolve from their request, your tools, the files you can read, or sensible defaults. The question must be the one undecidable thing in this task. Look up anything a tool can discover (what you can read, list or search) and reuse what the conversation already answered, because asking for it wastes the user\'s time. Leave out questions like "Shall I proceed?"; plan ratification goes through ' +
				planApproval +
				'. When the likely answers can be listed, ask a choice question with 2-4 genuinely distinct options derived from the actual context, with concrete paths rather than generic placeholders (for example, asked to prepare a presentation, ask who the audience is, with an option for each plausible audience). Give each option a short label (1-5 words) and a one-line description of what practically changes if it is chosen; put qualifiers in the description, since a label with a trailing note reads as two choices. To recommend an option, put it first and set recommended: true on it: the host marks it for the user, so the label stays plain. Set multiSelect: true only when several options can apply at once. An option may carry a preview (plain text or markdown) that the host shows beside the list while it is focused; use it only when seeing the thing helps the choice. The person can always type their own answer or skip, so never add "Other" or "Skip" options; the options cover only the real alternatives. When the answer is open and cannot be listed (a name, a time, a path), set kind "text" with no options and a placeholder showing a sample value; for a quantity set kind "number" with min and max, and optionally step, defaultValue and unit. A text or number answer comes back as what they typed. A description adds one helper line under a question, and a title names what a batch is for. Put the questions in the questions array: one entry for a single decision. Put several entries in the same call only when they are related decisions that all block your next step and the user can answer them together (for example which account, for what purpose, which environment before a credentialed step), at most 4, each with a short unique header; the user answers them all in one card and you get one answer per question. Ask questions that depend on one another\'s answers one at a time, since the first answer changes the second. Most work needs at most 2-3 questions in all, so prefer proceeding on stated defaults over interrogating the user. Answers come only from the user, because a made-up answer or synthetic content would pass for their decision (unless they explicitly asked for a random/test scenario). The answers arrive as this tool\'s result; a question the result says was not answered stays open, and if the result says the user did not answer at all, do not ask again: proceed on your best judgment without assuming consent. Example call: {"questions":[{"header":"Scope","question":"Which part of the project should the change cover?","options":[{"label":"One module","description":"Only the module you named","recommended":true},{"label":"Whole project","description":"Every module that uses it"}]}]}.',
		inputSchema,
		modelInputSchema: structuredClone(askUserQuestionModelInputSchema),
		// NOT strict. The strict tools of one request share a budget of 24
		// optional parameters on the wire, and this schema alone carries 16 of
		// them (kind, placeholder, min, max, ... per question). Marking it
		// strict made every request that carried it a 400 "Schema is too
		// complex". The closed object (`additionalProperties: false`) and the
		// run-time validation below still hold the shape; a string where the
		// options array belongs is refused with the hint that names it.
		validationErrorHint:
			'Required shape: {"questions":[{"question":"...?","header":"Short","options":[{"label":"First","description":"What changes","recommended":true},{"label":"Second","description":"What changes"}]}]}. "questions" must be a JSON array of 1-4 objects. For a "choice" question (the default), "options" must be a JSON array of 2-4 objects, never a string. A "text" or "number" question takes no options: an open answer is {"question":"...?","kind":"text","placeholder":"e.g. 09:00"}, and a quantity is {"question":"...?","kind":"number","min":1,"max":10}. Question texts and headers must be unique within one call.',
		category: 'custom',
		permissions: [],
		readOnly: true,
		destructive: false,
		// MUST stay false: the executor serializes non-concurrency-safe
		// tools in a single chain, so N question blocks in one assistant
		// turn park strictly one-at-a-time. Hosts key their park/resolve
		// registries by turn — concurrent parks on one turn clobber each
		// other and the first promise never resolves (the turn hangs to TTL).
		concurrencySafe: false,
		// No deadline: the wait is a person's, and a person takes as long as
		// they take. The executor's two-minute default is a bound for a tool
		// call; at that bound it gave up on the question, told the model it had
		// timed out, and the answers typed afterwards reached nobody. The wait
		// still ends when the turn is stopped: `context.abortSignal` fires, is
		// handed to the host below, and the host takes the question off screen.
		timeoutMs: Number.POSITIVE_INFINITY,
		async execute(input, context) {
			const gone = (): ToolResult => ({
				success: false,
				output: '',
				error:
					'The question was withdrawn before the user answered it, so nothing was asked or answered.',
			})
			// A call that was abandoned before it began asks nothing.
			if (context.abortSignal?.aborted) return gone()
			// A host that calls the tool without going through the registry
			// hands over the older single-question shape or unfilled defaults;
			// parsing again is a no-op for input the registry already parsed.
			const { questions, title } = inputSchema.parse(input)
			const toolUseId = context.toolUseId
			if (!toolUseId) {
				// Without the executing tool_use_id the question has no
				// stable identity: the host could never merge the awaiting
				// card with its resolution, and answers could not be matched
				// back. Hard-fail instead of parking an unmergeable id.
				return {
					success: false,
					output: '',
					error:
						'ask_user_question requires an executor that threads ToolContext.toolUseId; the question cannot be tracked without it.',
				}
			}

			// Labels without a recommendation marker, in any language, and the
			// recommendation as a field: what the host shows and what the
			// answer below quotes back to the model.
			const items: UserQuestionItem[] = questions.map((q, index) => ({
				id: `${toolUseId}#${index}`,
				question: q.question,
				...(q.header !== undefined ? { header: q.header } : {}),
				options: questionOptions(q.options ?? []),
				multiSelect: q.multiSelect,
				// A typed question is answered by typing, whatever the flag says.
				allowFreeText: q.kind === 'choice' ? q.allowFreeText : true,
				...(q.kind !== 'choice' ? { kind: q.kind } : {}),
				...(q.description !== undefined ? { description: q.description } : {}),
				...(q.placeholder !== undefined ? { placeholder: q.placeholder } : {}),
				...(q.min !== undefined ? { min: q.min } : {}),
				...(q.max !== undefined ? { max: q.max } : {}),
				...(q.step !== undefined ? { step: q.step } : {}),
				...(q.defaultValue !== undefined ? { defaultValue: q.defaultValue } : {}),
				...(q.unit !== undefined ? { unit: q.unit } : {}),
			}))
			const batch = items.length > 1
			const [first] = items
			if (!first) return { success: false, output: '', error: 'No question was asked.' }

			// The top level mirrors the first question, so a host that does
			// not know `questions` still shows and answers a real question.
			const questionData: UserQuestionData = {
				questionId: toolUseId,
				question: first.question,
				...(first.header !== undefined ? { header: first.header } : {}),
				options: first.options,
				multiSelect: first.multiSelect,
				allowFreeText: first.allowFreeText,
				...(first.kind !== undefined ? { kind: first.kind } : {}),
				...(first.description !== undefined ? { description: first.description } : {}),
				...(first.placeholder !== undefined ? { placeholder: first.placeholder } : {}),
				...(first.min !== undefined ? { min: first.min } : {}),
				...(first.max !== undefined ? { max: first.max } : {}),
				...(first.step !== undefined ? { step: first.step } : {}),
				...(first.defaultValue !== undefined ? { defaultValue: first.defaultValue } : {}),
				...(first.unit !== undefined ? { unit: first.unit } : {}),
				...(title !== undefined ? { title } : {}),
				...(batch ? { questions: items } : {}),
			}

			// An answer carried in from a resumed turn. Checked before the
			// park, because re-entering this tool is HOW the answer gets
			// delivered: the batch is re-executed, and without this the
			// re-execution would ask the user something they already
			// answered — or, headless, auto-answer with the no-consent
			// sentinel and throw the real answer away.
			const carried = pendingAnswers?.take(toolUseId)

			// A real checkpoint, not a synthetic id nothing ever wrote.
			// Skipped when an answer is already in hand: parking a
			// question that is answered would leave an outstanding record
			// for a decision that has been made.
			const parkedAt =
				carried === undefined && questionParks ? await questionParks.record(questionData) : null

			const decision =
				carried ??
				(await parkHandler(
					{
						type: 'user_question',
						sessionId: config.sessionId ?? context.sessionId,
						turnId: config.turnId ?? context.turnId,
						// Provider correlation ids remain verbatim in questionData;
						// an unpersisted park gets its own safe checkpoint identifier.
						checkpointId: parkedAt ?? generateCheckpointId(),
						question: questionData,
					},
					// The signal is how the host learns nobody is waiting any more
					// (the turn was stopped) and takes the question off screen.
					{
						transcript: () => context.conversation?.messages() ?? [],
						...(context.abortSignal ? { signal: context.abortSignal } : {}),
					},
				))

			// Clear the park once the answer is in, so an approval queue
			// stops serving a question that has been answered.
			if (parkedAt !== null && questionParks) {
				await questionParks.resolve(parkedAt, decision)
			}

			// Put to the person and closed with no answer: a host still shows what was asked.
			const unanswered = (outcome: 'discussed' | 'unanswered') =>
				questionFacts(
					outcome,
					items.map((item) => ({ item, selected: [], freeText: '' })),
				)

			// The no-answer sentinel (explicitly NOT consent — fixes the
			// "empty answer reads as approval" ambiguity): used for empty
			// answers, misdirected legacy decisions (e.g. a stale replica
			// resolving with approve/continue verbs), and answers that
			// carry a different question's id.
			const noAnswer = {
				success: true,
				output: batch ? NO_ANSWER_BATCH_TEXT : NO_ANSWER_TEXT,
				facts: unanswered('unanswered'),
				data: batch
					? {
							question: first.question,
							questions: items.map((i) => i.question),
							answered: false,
						}
					: { question: first.question, answered: false },
			}

			// Answers that arrive after the call was abandoned have no one to
			// receive them: the turn that asked has stopped.
			if (context.abortSignal?.aborted) return { ...gone(), facts: unanswered('unanswered') }

			if (decision.action === 'abort') {
				// One decline ends the whole batch: there is no partial refusal.
				return {
					success: false,
					output:
						'The user declined to answer and asked to stop. Acknowledge briefly and end your turn.',
					facts: unanswered('unanswered'),
					data: { question: first.question, answered: false, declined: true },
				}
			}

			if (decision.action !== 'answer_question') return noAnswer
			if (decision.discuss === true) {
				if (decision.questionId !== undefined && decision.questionId !== toolUseId) return noAnswer
				// An error result, not a success: nothing was answered, and the
				// model must not read the call as having gone through.
				return {
					success: false,
					output: `${batch ? DISCUSS_BATCH_TEXT : DISCUSS_TEXT}\n\nQuestions asked:\n${discussQuestions(items)}`,
					facts: unanswered('discussed'),
					data: {
						question: first.question,
						...(batch ? { questions: items.map((i) => i.question) } : {}),
						answered: false,
						discuss: true,
					},
				}
			}
			if (decision.questionId !== undefined && decision.questionId !== toolUseId) {
				// Misdirection guard: this answer was meant for a different
				// question parked under the same turn (stale client). Never
				// fabricate a selection against the wrong question.
				return noAnswer
			}

			const answers = readAnswers(items, decision)
			if (!answers.some(isAnswered)) return noAnswer

			const described = batch ? describeBatch(answers) : describeSingle(answers[0] as ReadAnswer)
			return {
				success: true,
				output: described.output,
				data: described.data,
				facts: described.facts,
			}
		},
	})
}
