/**
 * What a row says about a question the person answered or a plan they decided on. It is drawn from
 * what the call recorded (its facts), so it reads the same live, after reopening the conversation
 * and after a restart; where nothing was recorded it says so instead of guessing.
 */
import { QUESTION_TOOL } from '../shared/conversation-status.js'
import type { ProjectedToolCall, ThreadState } from '../shared/projection.js'
import type { ToolTranscriptState } from './tool-transcript-presentation.js'

export const PLAN_TOOL = 'exit_plan_mode'

/** A call that holds the person's own decision: its row stands on its own and is never folded away. */
export function isDecisionTool(tool: Pick<ProjectedToolCall, 'title'>): boolean {
	return tool.title === QUESTION_TOOL || tool.title === PLAN_TOOL
}

export interface DecisionQuestion {
	question: string
	/** The short name of what is asked, when the call asked several and the words alone may not tell. */
	header?: string
	/** What a number answer is counted in. */
	unit?: string
	/** The choices they picked. */
	picked?: string
	/** What they typed themselves. */
	own?: string
	/** Left open while others of the same call were answered. */
	unanswered?: true
}

export type Decision =
	| {
			kind: 'questions'
			items: DecisionQuestion[]
			/** At least one was answered: the record is the questions with what was chosen. */
			answered?: true
			missing?: string
	  }
	| {
			kind: 'plan'
			plan?: string
			/** The plan's own first heading: what its line calls it. */
			title?: string
			clipped?: true
			/** The permission mode they picked, in the words of the mode menu. */
			mode?: string
			feedback?: string
			missing?: string
	  }

export interface DecisionReading {
	label: string
	/** How the row stands when what the person did is not what the call's own status suggests. */
	state?: ToolTranscriptState
	decision: Decision
}

const MODE_NAMES: Readonly<Record<string, string>> = {
	prompt: 'Ask first',
	'accept-edits': 'Edit automatically',
	classify: 'Auto',
	bypass: 'Full access',
}

const stopped = (state: ToolTranscriptState) => state === 'interrupted' || state === 'cancelled'

function questionReading(
	thread: ThreadState,
	id: string,
	tool: ProjectedToolCall,
	state: ToolTranscriptState,
): DecisionReading | undefined {
	// While the card is open it shows the questions; the row only says it is waiting.
	if (state === 'running' || state === 'waiting') return undefined
	const facts = tool.facts?.kind === 'questions' ? tool.facts : undefined
	// The header says what a question is about; two may read alike without it.
	const named = (item: { question: string; header?: string }) => ({
		question: item.question,
		...(item.header ? { header: item.header } : {}),
	})
	if (facts) {
		const total = facts.questions.length
		const answered = facts.questions.filter((item) => item.answered).length
		if (facts.outcome === 'answered' && answered > 0)
			return {
				label:
					total === 1
						? 'You answered a question'
						: answered === total
							? `You answered ${total} questions`
							: `You answered ${answered} of ${total} questions`,
				state: 'completed',
				decision: {
					kind: 'questions',
					answered: true,
					items: facts.questions.map((item) => {
						const picked = item.answered ? item.picked?.join(', ') : undefined
						return {
							...named(item),
							...(item.unit ? { unit: item.unit } : {}),
							...(picked ? { picked } : {}),
							...(item.answered && item.freeText ? { own: item.freeText } : {}),
							...(item.answered ? {} : { unanswered: true as const }),
						}
					}),
				},
			}
		const discussed = facts.outcome === 'discussed'
		return {
			label: discussed
				? 'You asked to talk it over first'
				: stopped(state)
					? 'Stopped before you answered'
					: total === 1
						? 'Question not answered'
						: 'Questions not answered',
			state: discussed ? 'completed' : stopped(state) ? state : 'skipped',
			decision: {
				kind: 'questions',
				items: facts.questions.map(named),
			},
		}
	}
	const asked = thread.asked?.[id] ?? []
	const items = asked.map(named)
	if (state === 'completed')
		return {
			label: 'Asked you a question',
			decision: {
				kind: 'questions',
				items,
				missing: 'The answer was not saved with this conversation.',
			},
		}
	if (!items.length) return undefined
	return {
		label: stopped(state) ? 'Stopped before you answered' : 'Couldn’t ask you a question',
		decision: { kind: 'questions', items },
	}
}

/** The first heading of a plan, as plain words; a line inside a code block is not one. */
export function planHeading(plan: string): string | undefined {
	let fence: string | undefined
	// The line before, while it could still be a heading underlined by the next one.
	let above: string | undefined
	for (const line of plan.split('\n')) {
		const under = above !== undefined && /^ {0,3}(=+|-+)[ \t]*$/.test(line.trimEnd())
		const heading = under ? above : /^ {0,3}#{1,6}[ \t]+(.+)$/.exec(line.trimEnd())?.[1]
		above =
			!fence &&
			line.trim() &&
			!/^\s*([-*+]\s|>|#|\||\d+[.)]\s|`{3}|~{3}|([-=*_])\2{2,}\s*$)/.test(line)
				? line.trim()
				: undefined
		const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
		if (mark) {
			if (!fence) fence = mark
			else if (mark.startsWith(fence)) fence = undefined
			continue
		}
		if (fence || !heading) continue
		const words = heading
			.replace(/[ \t]+#+$/, '')
			.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
			.replace(/(\*\*|__|~~)(.+?)\1/g, '$2')
			.replace(/`([^`]*)`/g, '$1')
			.replace(/\*([^*\s][^*]*)\*/g, '$1')
			.trim()
		if (words) return words
	}
	return undefined
}

function planReading(
	tool: ProjectedToolCall,
	state: ToolTranscriptState,
): DecisionReading | undefined {
	const facts = tool.facts?.kind === 'plan' ? tool.facts : undefined
	if (facts) {
		const mode = facts.mode ? MODE_NAMES[facts.mode] : undefined
		const title = facts.plan ? planHeading(facts.plan) : undefined
		return {
			label:
				facts.decision === 'approved'
					? 'You approved the plan'
					: facts.decision === 'handed-over'
						? 'You approved the plan for a new conversation'
						: facts.feedback
							? 'You asked for changes to the plan'
							: 'You kept planning',
			state: 'completed',
			decision: {
				kind: 'plan',
				plan: facts.plan,
				...(title ? { title } : {}),
				...(facts.clipped ? { clipped: true as const } : {}),
				...(mode ? { mode } : {}),
				...(facts.feedback ? { feedback: facts.feedback } : {}),
			},
		}
	}
	if (state === 'running' || state === 'waiting')
		return { label: 'Waiting for you to review the plan', decision: { kind: 'plan' } }
	const keptPlanning = tool.view.kind === 'generic' && tool.view.outcome === 'cancelled'
	// No receipt: an engine that sends none also completes a plan nobody was asked about, so an
	// approval is not claimed for it.
	if (state === 'completed' || keptPlanning)
		return {
			label: keptPlanning ? 'Kept planning' : 'Plan decision not saved',
			decision: {
				kind: 'plan',
				missing: keptPlanning
					? 'The plan text was not saved with this conversation.'
					: 'The plan and what was decided on it were not saved with this conversation.',
			},
		}
	if (stopped(state)) return { label: 'Stopped before you answered', decision: { kind: 'plan' } }
	// The call failed before anybody was asked: its own row says why.
	return undefined
}

export function decisionReading(
	thread: ThreadState,
	id: string,
	tool: ProjectedToolCall,
	state: ToolTranscriptState,
): DecisionReading | undefined {
	if (tool.title === QUESTION_TOOL) return questionReading(thread, id, tool, state)
	if (tool.title === PLAN_TOOL) return planReading(tool, state)
	return undefined
}
