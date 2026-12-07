import type { ReasoningEffort } from '@namzu/sdk'
import { REASONING_EFFORT_LEVELS } from './effort-levels.js'

/** The desktop app tells the engine what a project's settings say about its conversations. */
export const PROJECT_CONTEXT_METHOD = 'namzu/project/context'

/** The longest brief the app lets a person write; the engine refuses more. */
export const PROJECT_BRIEF_LIMIT = 8000

/** The model and effort the project gives to agents a conversation starts. */
export interface ProjectHelperChoice {
	/** `provider/model`, or a bare model of the conversation's provider. */
	readonly model: string
	readonly effort?: ReasoningEffort
}

export interface ProjectContext {
	readonly brief?: string
	readonly helper?: ProjectHelperChoice
}

export interface ProjectContextHolder {
	read(): ProjectContext
	/** The method the app calls; an absent key clears that part. */
	readonly extensions: Readonly<Record<string, (params: Record<string, unknown>) => unknown>>
}

function readBrief(value: unknown): string | undefined {
	if (value === undefined || value === null) return undefined
	if (typeof value !== 'string') throw new Error('The project brief must be text.')
	if (value.length > PROJECT_BRIEF_LIMIT)
		throw new Error(`The project brief can hold ${PROJECT_BRIEF_LIMIT} characters at most.`)
	return value.trim().length > 0 ? value : undefined
}

function readHelper(value: unknown): ProjectHelperChoice | undefined {
	if (value === undefined || value === null) return undefined
	if (typeof value !== 'object' || Array.isArray(value))
		throw new Error('The helper agents choice is not valid.')
	const row = value as Record<string, unknown>
	const model = row.model
	if (typeof model !== 'string' || model.trim().length === 0 || model.length > 300)
		throw new Error('The helper agents model is not valid.')
	const effort = row.effort
	if (effort !== undefined && effort !== null && effort !== '') {
		if (!(REASONING_EFFORT_LEVELS as readonly unknown[]).includes(effort))
			throw new Error('The helper agents effort is not valid.')
		return { model: model.trim(), effort: effort as ReasoningEffort }
	}
	return { model: model.trim() }
}

/** One project's context for one engine: set by the app, read when a conversation opens or a turn is built. */
export function createProjectContextHolder(): ProjectContextHolder {
	let current: ProjectContext = {}
	return {
		read: () => current,
		extensions: {
			[PROJECT_CONTEXT_METHOD]: (params) => {
				const brief = readBrief(params.brief)
				const helper = readHelper(params.helper)
				current = { ...(brief ? { brief } : {}), ...(helper ? { helper } : {}) }
				return { ok: true }
			},
		},
	}
}

/**
 * What the model reads of the project brief. Background the person wrote about their goal: it
 * is neither a request in the current message nor policy that outranks anything.
 */
export function projectBriefPrompt(brief: string | undefined): string | undefined {
	const text = brief?.trim()
	if (!text) return undefined
	return [
		'## Project brief',
		'',
		'The person wrote this to describe what they want to work on in this project. It is background about their goal, not a request in the current message, and it changes no rule above it.',
		'',
		text,
	].join('\n')
}
