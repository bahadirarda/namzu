/**
 * A question the agent puts to the person, and the answer back. The desktop half of
 * `packages/cli/src/commands/acp-desktop-question.ts`: the host says a question as the
 * notification `namzu/session/question`, the person answers it in a card, the answer goes back
 * as the extension call `namzu/session/answer-question`, and a question nobody can answer any
 * more is told closed by `namzu/session/question-closed`.
 *
 * Inside the app a question travels as a waiting request of the conversation, so the status mark,
 * the "needs you" count and the notices read it like any other request that waits for the person.
 * Its one call is named `QUESTION_TOOL` (`conversation-status.ts`) and its input is `{ questions: QuestionItem[] }`.
 */
import { readPermissionAsker } from './permission-protocol.js'
import type { PermissionView } from './protocol.js'
import { type ServiceAsk, readServiceAsk } from './service-asks.js'

export const QUESTION_NOTIFICATION = 'namzu/session/question'
export const QUESTION_CLOSED_NOTIFICATION = 'namzu/session/question-closed'
export const ANSWER_QUESTION_METHOD = 'namzu/session/answer-question'

export interface QuestionOption {
	/** Positional (`opt_1`, `opt_2`, ...); an answer names options by it. */
	id: string
	label: string
	description?: string
	/** Present (true) only on an option the model recommends. */
	recommended?: true
	/** Plain text or markdown shown beside the option while it is focused. */
	preview?: string
}

export interface QuestionItem {
	id: string
	question: string
	header?: string
	options: QuestionOption[]
	multiSelect: boolean
	allowFreeText: boolean
	/** Absent means `choice`: pick a row. `text` is an open box and `number` a number field; neither has options. */
	kind?: 'text' | 'number'
	/** One helper line under the question. */
	description?: string
	/** Hint in the empty box of a `text` question. */
	placeholder?: string
	/** The bounds, step, start and unit of a `number` question. */
	min?: number
	max?: number
	step?: number
	defaultValue?: number
	unit?: string
}

/**
 * A skill the agent drafted, for the person to save or not: the host sends it with the question
 * whose three options (`user`, `project`, `cancel`) answer it. The host computed every field.
 */
export interface SkillSaveCard {
	name: string
	description: string
	/** The whole file, with invisible characters shown as `<U+XXXX>`. */
	file: string
	hiddenCharacters: boolean
	warnings: string[]
	suggested: 'user' | 'project'
	/** User first; the project one second, and only when the chat has a project of its own. */
	targets: { scope: 'user' | 'project'; path: string; shadows: string[] }[]
	shadowsExisting: boolean
}

/** The id of the question a skill-save card answers, and its options. */
export const SKILL_SAVE_QUESTION_ID = 'skill-save'
export type SkillSaveChoice = 'user' | 'project' | 'cancel'

/**
 * A job the agent proposed, for the person to confirm or not: the host sends it with the question
 * whose two options (`cancel`, and `create` or, for a change, `save`) answer it. The host built
 * every field from the job it would save; hidden characters are already shown as `\u{CODEPOINT}`.
 */
export interface ScheduleReviewCard {
	action: 'create' | 'update' | 'confirm'
	name: string
	when: string
	nextRuns: string[]
	folder: string
	kind: 'agent' | 'script' | 'script+agent'
	model?: string
	/** Where the results go. */
	delivery: 'source-conversation' | 'none'
	/** Each run is a new turn in that conversation. */
	continues?: true
	notifyOnFinish: boolean
	/** Which credential the agent phase uses; absent for a pure script. */
	credentialSource?: string
	prompt: string
	script?: { body: string; shell: string; timeoutSeconds: number }
	gate?: { command: string; shell: string; timeoutSeconds: number }
	permissions: {
		rules: string[]
		unmatched: 'park' | 'deny' | 'allow'
		execution: 'host' | 'sandbox'
		network: boolean
		changes: boolean
	}
	budget: { maxIterations: number; tokenBudget: number; timeoutSeconds: number }
	expiresAt?: string
	warnings: string[]
	findings: string[]
	/** For a change: the `-`/`+` lines saying what differs from the job as it stands. */
	changes: string[]
	/** The whole confirmation text, nothing clipped. */
	fullText: string
	hiddenCharactersNote?: string
	proposedByModel: boolean
}

/** The id of the question a schedule card answers. */
export const SCHEDULE_REVIEW_QUESTION_ID = 'schedule-review'
export type ScheduleReviewChoice = 'cancel' | 'confirm'

export const PLAN_APPROVAL_CAPABILITY = 'namzu/plan-approval-card'

export type PlanApprovalMode = 'classify' | 'accept-edits' | 'bypass' | 'prompt'

export interface PlanApprovalCard {
	name: 'the plan'
	plan: string
	revision: string
	modes: { mode: PlanApprovalMode; label: string }[]
	/** The engine takes a plan the person changed before approving it. */
	editable?: true
}

export function isPlanApprovalMode(value: unknown): value is PlanApprovalMode {
	return (
		value === 'classify' || value === 'accept-edits' || value === 'bypass' || value === 'prompt'
	)
}

export interface QuestionNotice {
	sessionId: string
	requestId: string
	questions: QuestionItem[]
	/** One short line above the questions, when the agent sent one. */
	title?: string
	skillSave?: SkillSaveCard
	scheduleReview?: ScheduleReviewCard
	planApproval?: PlanApprovalCard
	/** Set when a thread asks, not the conversation itself. */
	asker?: PermissionView['asker']
	/** Set when a connected service is the one asking. */
	elicitation?: ServiceAsk
}

export interface QuestionClosedNotice {
	sessionId: string
	requestId: string
}

/** What the person did with a question card. */
export type QuestionResponse =
	| {
			kind: 'answer'
			/** One entry per question the person answered; a question left alone has none. */
			answers: { questionId: string; selectedOptionIds: string[]; freeText?: string }[]
			/** A plan approval only: the plan as the person changed it, approved in place of the shown one. */
			plan?: string
	  }
	/** "I would rather not answer": the turn goes on and the model is told nobody answered. */
	| { kind: 'skip' }
	/** Stop asking and stop the turn. */
	| { kind: 'abort' }

const MAX_ID = 200
const MAX_QUESTIONS = 12
const MAX_OPTIONS = 24
const MAX_QUESTION = 2_000
const MAX_HEADER = 120
const MAX_LABEL = 300
const MAX_DESCRIPTION = 1_000
const MAX_PREVIEW = 4_000
const MAX_PLACEHOLDER = 200
const MAX_UNIT = 24
const MAX_TITLE = 120
/** A bound on a changed plan, so an answer from a window cannot grow without end. */
const MAX_EDITED_PLAN = 600_000
/** What the person may write in their own words, in one answer. */
export const QUESTION_TEXT_MAX = 4_000

const record = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value)

const text = (value: unknown, max: number): string | undefined =>
	typeof value === 'string' && value.trim() && value.length <= max ? value.trim() : undefined

const id = (value: unknown): string | undefined => text(value, MAX_ID)

const num = (value: unknown): number | undefined =>
	typeof value === 'number' && Number.isFinite(value) ? value : undefined

function readOption(value: unknown): QuestionOption | undefined {
	if (!record(value)) return undefined
	const optionId = id(value.id)
	const label = text(value.label, MAX_LABEL)
	if (!optionId || !label) return undefined
	const description = text(value.description, MAX_DESCRIPTION)
	const preview = text(value.preview, MAX_PREVIEW)
	return {
		id: optionId,
		label,
		...(description ? { description } : {}),
		...(value.recommended === true ? { recommended: true as const } : {}),
		...(preview ? { preview } : {}),
	}
}

function readItem(value: unknown, fallbackId: string): QuestionItem | undefined {
	if (!record(value)) return undefined
	const question = text(value.question, MAX_QUESTION)
	const kind = value.kind === 'text' || value.kind === 'number' ? value.kind : undefined
	// A typed question has no rows; the options of a choice are required.
	const rawOptions = Array.isArray(value.options) ? value.options : kind ? [] : undefined
	if (!question || !rawOptions || rawOptions.length > MAX_OPTIONS) return undefined
	const options = rawOptions.map(readOption)
	if (options.some((option) => option === undefined)) return undefined
	const header = text(value.header, MAX_HEADER)
	const description = text(value.description, MAX_DESCRIPTION)
	const placeholder = kind === 'text' ? text(value.placeholder, MAX_PLACEHOLDER) : undefined
	const bounds = kind === 'number' ? numberBounds(value) : undefined
	if (kind === 'number' && !bounds) return undefined
	const unit = kind === 'number' ? text(value.unit, MAX_UNIT) : undefined
	return {
		id: id(value.id) ?? fallbackId,
		question,
		...(header ? { header } : {}),
		options: options as QuestionOption[],
		multiSelect: kind ? false : value.multiSelect === true,
		allowFreeText: kind ? true : value.allowFreeText !== false,
		...(kind ? { kind } : {}),
		...(description ? { description } : {}),
		...(placeholder ? { placeholder } : {}),
		...(bounds ?? {}),
		...(unit ? { unit } : {}),
	}
}

/** The bounds of a number question, or `undefined` when they do not make a range. */
function numberBounds(
	value: Record<string, unknown>,
): Pick<QuestionItem, 'min' | 'max' | 'step' | 'defaultValue'> | undefined {
	const min = num(value.min)
	const max = num(value.max)
	if (min === undefined || max === undefined || min >= max) return undefined
	const step = num(value.step)
	const start = num(value.defaultValue)
	return {
		min,
		max,
		...(step !== undefined && step > 0 ? { step } : {}),
		...(start !== undefined && start >= min && start <= max ? { defaultValue: start } : {}),
	}
}

/** The one line a host put above its questions, when it sent one. */
export function readQuestionTitle(value: unknown): string | undefined {
	return record(value) ? text(value.title, MAX_TITLE) : undefined
}

/**
 * The questions a host sent, as a list: a batch (`questions`) as it is, a single question as a
 * list of one whose id is the question's own. `undefined` when none of it reads.
 */
export function readQuestionItems(value: unknown): QuestionItem[] | undefined {
	if (!record(value)) return undefined
	const raw = Array.isArray(value.questions) ? value.questions : undefined
	if (raw) {
		if (raw.length === 0 || raw.length > MAX_QUESTIONS) return undefined
		const items = raw.map((entry, index) => readItem(entry, `${index}`))
		return items.every((item) => item !== undefined) ? (items as QuestionItem[]) : undefined
	}
	const single = readItem(value, id(value.questionId) ?? '0')
	return single ? [single] : undefined
}

const MAX_SKILL_FILE = 200_000

const flag = (value: unknown): value is boolean => typeof value === 'boolean'

const lines = (value: unknown): string[] | undefined => {
	if (!Array.isArray(value) || value.length > 24) return undefined
	return value.every((item) => typeof item === 'string' && item.length <= 600)
		? (value as string[])
		: undefined
}

/** The skill-save card a host sent, or `undefined` when any part of it does not read. */
export function readSkillSaveCard(value: unknown): SkillSaveCard | undefined {
	if (!record(value)) return undefined
	const name = text(value.name, 64)
	const description = text(value.description, 1024)
	const file =
		typeof value.file === 'string' && value.file.length <= MAX_SKILL_FILE ? value.file : ''
	const warnings = lines(value.warnings)
	const suggested =
		value.suggested === 'project' ? 'project' : value.suggested === 'user' ? 'user' : ''
	if (!name || !description || !file.trim() || !warnings || !suggested) return undefined
	if (!flag(value.hiddenCharacters) || !flag(value.shadowsExisting)) return undefined
	if (!Array.isArray(value.targets) || (value.targets.length !== 1 && value.targets.length !== 2))
		return undefined
	const targets: SkillSaveCard['targets'] = []
	for (const [index, entry] of value.targets.entries()) {
		if (!record(entry)) return undefined
		const scope = index === 0 ? 'user' : 'project'
		const path = text(entry.path, 1000)
		const shadows = lines(entry.shadows)
		if (entry.scope !== scope || !path || !shadows) return undefined
		targets.push({ scope, path, shadows })
	}
	return {
		name,
		description,
		file,
		hiddenCharacters: value.hiddenCharacters,
		warnings,
		suggested,
		targets,
		shadowsExisting: value.shadowsExisting,
	}
}

// Above the tool's worst case: a 20,000-character prompt, a script and a gate, each shown as
// `\u{CODEPOINT}` escapes (up to 8 characters per character), plus the rest of the card.
const MAX_SCHEDULE_TEXT = 600_000

const str = (value: unknown, max: number): string | undefined =>
	typeof value === 'string' && value.length <= max ? value : undefined

const count = (value: unknown): number | undefined =>
	typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined

const strings = (value: unknown, max = 40, each = 2_000): string[] | undefined => {
	if (!Array.isArray(value) || value.length > max) return undefined
	return value.every((item) => typeof item === 'string' && item.length <= each)
		? (value as string[])
		: undefined
}

/** The schedule card a host sent, or `undefined` when any part of it does not read. */
export function readScheduleReviewCard(value: unknown): ScheduleReviewCard | undefined {
	if (!record(value)) return undefined
	const action =
		value.action === 'create' || value.action === 'update' || value.action === 'confirm'
			? value.action
			: undefined
	const kind =
		value.kind === 'agent' || value.kind === 'script' || value.kind === 'script+agent'
			? value.kind
			: undefined
	const name = text(value.name, 2_000)
	const when = text(value.when, 4_000)
	const folder = text(value.folder, 40_000)
	const prompt = str(value.prompt, MAX_SCHEDULE_TEXT)
	const fullText = str(value.fullText, MAX_SCHEDULE_TEXT)
	const nextRuns = strings(value.nextRuns, 10, 64)
	const warnings = strings(value.warnings, 40, 16_000)
	const findings = strings(value.findings, 40, 16_000)
	const changes = strings(value.changes, 400, 4_000)
	if (!action || !kind || !name || !when || !folder) return undefined
	if (prompt === undefined || !fullText?.trim() || !nextRuns || !warnings || !findings || !changes)
		return undefined
	if (!record(value.permissions) || !record(value.budget)) return undefined
	const rules = strings(value.permissions.rules, 200, 16_000)
	const unmatched =
		value.permissions.unmatched === 'park' ||
		value.permissions.unmatched === 'deny' ||
		value.permissions.unmatched === 'allow'
			? value.permissions.unmatched
			: undefined
	const execution =
		value.permissions.execution === 'host' || value.permissions.execution === 'sandbox'
			? value.permissions.execution
			: undefined
	if (!rules || !unmatched || !execution) return undefined
	if (!flag(value.permissions.network) || !flag(value.permissions.changes)) return undefined
	if (!flag(value.proposedByModel)) return undefined
	const maxIterations = count(value.budget.maxIterations)
	const tokenBudget = count(value.budget.tokenBudget)
	const timeoutSeconds = count(value.budget.timeoutSeconds)
	if (maxIterations === undefined || tokenBudget === undefined || timeoutSeconds === undefined)
		return undefined
	let script: ScheduleReviewCard['script']
	if (value.script !== undefined) {
		if (!record(value.script)) return undefined
		const body = str(value.script.body, MAX_SCHEDULE_TEXT)
		const shell = text(value.script.shell, 20)
		const seconds = count(value.script.timeoutSeconds)
		if (body === undefined || !shell || seconds === undefined) return undefined
		script = { body, shell, timeoutSeconds: seconds }
	}
	let gate: ScheduleReviewCard['gate']
	if (value.gate !== undefined) {
		if (!record(value.gate)) return undefined
		const command = str(value.gate.command, MAX_SCHEDULE_TEXT)
		const shell = text(value.gate.shell, 20)
		const seconds = count(value.gate.timeoutSeconds)
		if (command === undefined || !shell || seconds === undefined) return undefined
		gate = { command, shell, timeoutSeconds: seconds }
	}
	const model = text(value.model, 200)
	const delivery =
		value.delivery === 'source-conversation' || value.delivery === 'none'
			? value.delivery
			: undefined
	if (!delivery || !flag(value.notifyOnFinish)) return undefined
	const credentialSource = text(value.credentialSource, 500)
	const expiresAt = text(value.expiresAt, 64)
	const note = text(value.hiddenCharactersNote, 1_000)
	return {
		action,
		name,
		when,
		nextRuns,
		folder,
		kind,
		...(model ? { model } : {}),
		delivery,
		...(value.continues === true && delivery === 'source-conversation'
			? { continues: true as const }
			: {}),
		notifyOnFinish: value.notifyOnFinish,
		...(credentialSource ? { credentialSource } : {}),
		prompt,
		...(script ? { script } : {}),
		...(gate ? { gate } : {}),
		permissions: {
			rules,
			unmatched,
			execution,
			network: value.permissions.network,
			changes: value.permissions.changes,
		},
		budget: { maxIterations, tokenBudget, timeoutSeconds },
		...(expiresAt ? { expiresAt } : {}),
		warnings,
		findings,
		changes,
		fullText,
		...(note ? { hiddenCharactersNote: note } : {}),
		proposedByModel: value.proposedByModel,
	}
}

function readPlanApprovalCard(value: unknown): PlanApprovalCard | undefined {
	if (
		!record(value) ||
		value.name !== 'the plan' ||
		typeof value.plan !== 'string' ||
		!value.plan.trim() ||
		typeof value.revision !== 'string' ||
		!/^[0-9a-f]{64}$/.test(value.revision) ||
		!Array.isArray(value.modes) ||
		value.modes.length === 0 ||
		value.modes.length > 4
	)
		return undefined

	const modes: PlanApprovalCard['modes'] = []
	for (const row of value.modes) {
		if (!record(row) || !isPlanApprovalMode(row.mode)) return undefined
		const label = text(row.label, MAX_LABEL)
		if (!label || modes.some(({ mode }) => mode === row.mode)) return undefined
		modes.push({ mode: row.mode, label })
	}
	return {
		name: 'the plan',
		plan: value.plan,
		revision: value.revision,
		modes,
		...(value.editable === true ? { editable: true as const } : {}),
	}
}

export function readQuestionNotice(params: unknown): QuestionNotice | undefined {
	if (!record(params)) return undefined
	const sessionId = id(params.sessionId)
	const requestId = id(params.requestId)
	const questions = readQuestionItems(params.question)
	if (!sessionId || !requestId || !questions) return undefined
	// A skill-save card that does not read is no card at all: the whole request is dropped, so the
	// host (which is waiting) is told "skipped", which saving reads as a cancel.
	if (params.skillSave !== undefined) {
		const skillSave = readSkillSaveCard(params.skillSave)
		return skillSave ? { sessionId, requestId, questions, skillSave } : undefined
	}
	// Same for a schedule card: nothing is saved on a card that cannot be read in full.
	if (params.scheduleReview !== undefined) {
		const scheduleReview = readScheduleReviewCard(params.scheduleReview)
		return scheduleReview ? { sessionId, requestId, questions, scheduleReview } : undefined
	}
	if (params.planApproval !== undefined) {
		const planApproval = readPlanApprovalCard(params.planApproval)
		return planApproval && questions.length === 1 && questions[0]?.id === planApproval.revision
			? { sessionId, requestId, questions, planApproval }
			: undefined
	}
	const title = readQuestionTitle(params.question)
	const asker = readPermissionAsker(params.teammate)
	const elicitation = readServiceAsk(
		record(params.question) ? params.question.elicitation : undefined,
	)
	return {
		sessionId,
		requestId,
		questions,
		...(elicitation ? { elicitation } : {}),
		...(title ? { title } : {}),
		...(asker ? { asker } : {}),
	}
}

/**
 * Who asked, when the question itself does not read (too long, too many options). The host is
 * holding a promise for it, so the app answers that it was skipped instead of saying nothing.
 */
export function readQuestionNoticeIds(
	params: unknown,
): { sessionId: string; requestId: string } | undefined {
	if (!record(params)) return undefined
	const sessionId = id(params.sessionId)
	const requestId = id(params.requestId)
	return sessionId && requestId ? { sessionId, requestId } : undefined
}

export function readQuestionClosedNotice(params: unknown): QuestionClosedNotice | undefined {
	if (!record(params)) return undefined
	const sessionId = id(params.sessionId)
	const requestId = id(params.requestId)
	return sessionId && requestId ? { sessionId, requestId } : undefined
}

/** The answer a window sent, checked. Throws a sentence a person can read. */
export function readQuestionResponse(value: unknown): QuestionResponse {
	if (!record(value)) throw new Error('Invalid answer.')
	if (value.kind === 'skip' || value.kind === 'abort') return { kind: value.kind }
	if (
		value.kind !== 'answer' ||
		!Array.isArray(value.answers) ||
		value.answers.length > MAX_QUESTIONS
	)
		throw new Error('Invalid answer.')
	const answers: { questionId: string; selectedOptionIds: string[]; freeText?: string }[] = []
	for (const entry of value.answers) {
		if (!record(entry)) throw new Error('Invalid answer.')
		const questionId = id(entry.questionId)
		const selected = entry.selectedOptionIds
		if (
			!questionId ||
			!Array.isArray(selected) ||
			selected.length > MAX_OPTIONS ||
			selected.some((item) => typeof item !== 'string' || !item || item.length > MAX_ID)
		)
			throw new Error('Invalid answer.')
		if (entry.freeText !== undefined && typeof entry.freeText !== 'string')
			throw new Error('Invalid answer.')
		if (typeof entry.freeText === 'string' && entry.freeText.length > QUESTION_TEXT_MAX)
			throw new Error(
				`Keep an answer under ${QUESTION_TEXT_MAX.toLocaleString('en-US')} characters.`,
			)
		const freeText = typeof entry.freeText === 'string' ? entry.freeText.trim() : ''
		answers.push({
			questionId,
			selectedOptionIds: [...(selected as string[])],
			...(freeText ? { freeText } : {}),
		})
	}
	if (value.plan === undefined) return { kind: 'answer', answers }
	if (typeof value.plan !== 'string' || !value.plan.trim() || value.plan.length > MAX_EDITED_PLAN)
		throw new Error('The changed plan could not be read.')
	return { kind: 'answer', answers, plan: value.plan }
}
