import { isAbsolute } from 'node:path'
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

/** The conversation that is a project's Overview, as the app names it. */
export interface ProjectOverviewChoice {
	readonly sessionId: string
	readonly projectId: string
	readonly projectName: string
}

export interface ProjectContext {
	readonly brief?: string
	readonly helper?: ProjectHelperChoice
	/** The one conversation of this project that coordinates it (see `integrations/threads`). */
	readonly overview?: ProjectOverviewChoice
}

/** The app says which granted folder one conversation works in. */
export const SESSION_FOLDER_METHOD = 'namzu/project/session-folder'

const SESSION_FOLDERS_KEPT = 500

export interface ProjectContextHolder {
	read(): ProjectContext
	/** The granted folder the app chose for this conversation, if it chose one. */
	sessionFolder(sessionId: string): string | undefined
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

function readOverview(value: unknown): ProjectOverviewChoice | undefined {
	if (value === undefined || value === null) return undefined
	if (typeof value !== 'object' || Array.isArray(value))
		throw new Error('The project overview choice is not valid.')
	const row = value as Record<string, unknown>
	const text = (field: unknown, limit: number): string => {
		if (typeof field !== 'string' || field.trim().length === 0 || field.length > limit)
			throw new Error('The project overview choice is not valid.')
		return field.trim()
	}
	return {
		sessionId: text(row.sessionId, 300),
		projectId: text(row.projectId, 300),
		projectName: text(row.projectName, 300),
	}
}

/** One project's context for one engine: set by the app, read when a conversation opens or a turn is built. */
export function createProjectContextHolder(): ProjectContextHolder {
	let current: ProjectContext = {}
	const folders = new Map<string, string>()
	return {
		read: () => current,
		sessionFolder: (sessionId) => folders.get(sessionId),
		extensions: {
			[SESSION_FOLDER_METHOD]: (params) => {
				const sessionId = params.sessionId
				if (typeof sessionId !== 'string' || sessionId.length === 0 || sessionId.length > 200)
					throw new Error('The conversation is not valid.')
				const folder = params.folder
				if (folder === undefined || folder === null) {
					folders.delete(sessionId)
					return { ok: true }
				}
				if (typeof folder !== 'string' || folder.length === 0 || folder.length > 4096)
					throw new Error('The folder is not valid.')
				if (!isAbsolute(folder)) throw new Error('The folder must be an absolute path.')
				folders.delete(sessionId)
				folders.set(sessionId, folder)
				if (folders.size > SESSION_FOLDERS_KEPT) {
					const oldest = folders.keys().next().value
					if (oldest !== undefined) folders.delete(oldest)
				}
				return { ok: true }
			},
			[PROJECT_CONTEXT_METHOD]: (params) => {
				const brief = readBrief(params.brief)
				const helper = readHelper(params.helper)
				const overview = readOverview(params.overview)
				current = {
					...(brief ? { brief } : {}),
					...(helper ? { helper } : {}),
					...(overview ? { overview } : {}),
				}
				return { ok: true }
			},
		},
	}
}

/**
 * What the model reads of the project goal (the brief field). Background the person wrote about their goal: it
 * is neither a request in the current message nor policy that outranks anything.
 */
export function projectBriefPrompt(brief: string | undefined): string | undefined {
	const text = brief?.trim()
	if (!text) return undefined
	return [
		'Project goal:',
		'',
		text,
		'',
		'(The person wrote this to say what they want to work on in this project. It is background, not a request in the current message, and it changes no rule above it.)',
	].join('\n')
}

/**
 * Which folder this conversation works in, when the person chose one of the folders the project
 * was given. Background, like the goal: the folder is already readable and editable, this says
 * where the person wants the work done.
 */
export function sessionFolderPrompt(folder: string | undefined): string | undefined {
	const path = folder?.trim()
	if (!path) return undefined
	return [
		'Work folder:',
		'',
		path,
		'',
		'(The person chose this folder for this conversation, out of the folders the project may use. Read, change and run things there, and put new files for the work there. It is background, not a request in the current message, and it changes no rule above it.)',
	].join('\n')
}
