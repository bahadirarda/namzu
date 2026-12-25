import { isAbsolute } from 'node:path'
import type { ReasoningEffort } from '@namzu/sdk'
import { threadsControllerFor } from '../integrations/threads/controller.js'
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
	/** The project has no folder yet: it works in the app's own files area for it. */
	readonly folderless?: true
}

export interface ProjectContext {
	readonly brief?: string
	readonly helper?: ProjectHelperChoice
	/** The one conversation of this project that coordinates it (see `integrations/threads`). */
	readonly overview?: ProjectOverviewChoice
	/** The project's switch for threads that continue by themselves after a usage limit lifts; on when absent. */
	readonly autoContinue?: boolean
	/** When the provider's usage limit lifts, as the app's usage feed reads it (ms since the epoch); absent when unknown. */
	readonly limitResetsAt?: number
}

/**
 * A client that offers this counts working threads itself and takes their results as they come, so a
 * thread runs apart from the reply of the project chat. Without it the reply is held while they run.
 */
export const THREADS_APART_CAPABILITY = 'namzu/project-threads'

/**
 * The app opened a project chat that has threads, or the person pressed a thread control: the
 * conversation is opened so that waiting and interrupted threads can start before the next reply.
 */
export const THREADS_OPEN_METHOD = 'namzu/project/threads/open'

/** The app reads a project's threads: their rows, whether the project is paused, usage and the threads a helper change leaves behind. */
export const THREADS_LIST_METHOD = 'namzu/project/threads/list'
/** The app pauses, resumes, restarts or stops one thread. */
export const THREADS_CONTROL_METHOD = 'namzu/project/threads/control'
/** The app pauses or resumes the whole project: a paused project holds every thread and starts nothing new. */
export const THREADS_PAUSE_METHOD = 'namzu/project/threads/pause'
/** The app is removing or archiving the project: its threads are stopped first, and the answer names them. */
export const THREADS_STOP_ALL_METHOD = 'namzu/project/threads/stop-all'
/** The person answered "Update running threads too?" after the project's helper setting changed. */
export const THREADS_UPDATE_MODELS_METHOD = 'namzu/project/threads/update-models'

const THREAD_ACTIONS = ['pause', 'resume', 'restart', 'stop'] as const

function controllerFrom(params: Record<string, unknown>) {
	const projectId = params.projectId
	if (typeof projectId !== 'string' || projectId.length === 0 || projectId.length > 300)
		throw new Error('The project is not valid.')
	return { projectId, controller: threadsControllerFor(projectId) }
}

/** What a project's threads are right now, for the app's Threads tab and Usage page. */
const threadsExtensions: Readonly<Record<string, (params: Record<string, unknown>) => unknown>> = {
	[THREADS_LIST_METHOD]: (params) => {
		const { projectId, controller } = controllerFrom(params)
		if (!controller)
			return {
				projectId,
				threads: [],
				paused: false,
				stale: [],
				usage: { tokens: 0, costUsd: 0, turns: 0, threads: 0 },
			}
		return {
			projectId,
			threads: controller.list(),
			paused: controller.paused(),
			stale: controller.staleModelThreads(),
			usage: controller.usage(),
		}
	},
	[THREADS_CONTROL_METHOD]: async (params) => {
		const { controller } = controllerFrom(params)
		const name = params.name
		const action = params.action
		if (typeof name !== 'string' || name.length === 0 || name.length > 200)
			throw new Error('The thread is not valid.')
		if (!(THREAD_ACTIONS as readonly unknown[]).includes(action))
			throw new Error('The action is not valid.')
		if (!controller) return { ok: false, error: 'This project has no threads running here.' }
		return controller[action as (typeof THREAD_ACTIONS)[number]](name)
	},
	[THREADS_PAUSE_METHOD]: async (params) => {
		const { controller } = controllerFrom(params)
		if (typeof params.paused !== 'boolean') throw new Error('Say whether to pause or resume.')
		if (!controller) return { ok: true, held: [] }
		return { ok: true, held: await controller.setPaused(params.paused) }
	},
	[THREADS_STOP_ALL_METHOD]: async (params) => {
		const { controller } = controllerFrom(params)
		if (!controller) return { ok: true, stopped: [] }
		const reason =
			typeof params.reason === 'string' && params.reason.trim()
				? params.reason.trim().slice(0, 300)
				: 'The project was removed, so this thread was stopped.'
		return { ok: true, stopped: await controller.stopAll(reason) }
	},
	[THREADS_UPDATE_MODELS_METHOD]: (params) => {
		const { controller } = controllerFrom(params)
		if (typeof params.apply !== 'boolean') throw new Error('Say whether to update the threads.')
		if (!controller) return { ok: true, updated: [] }
		return { ok: true, updated: params.apply ? controller.applyHelperModel() : [] }
	},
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
		...(row.folderless === true ? { folderless: true as const } : {}),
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
			...threadsExtensions,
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
				if (params.autoContinue !== undefined && typeof params.autoContinue !== 'boolean')
					throw new Error('The auto-continue choice must be true or false.')
				const resets = params.limitResetsAt
				if (
					resets !== undefined &&
					resets !== null &&
					(typeof resets !== 'number' || !Number.isFinite(resets) || resets < 0)
				)
					throw new Error('The limit reset time is not valid.')
				current = {
					...(brief ? { brief } : {}),
					...(helper ? { helper } : {}),
					...(overview ? { overview } : {}),
					...(typeof params.autoContinue === 'boolean'
						? { autoContinue: params.autoContinue }
						: {}),
					...(typeof resets === 'number' ? { limitResetsAt: resets } : {}),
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
 * Which folder this conversation works in, when the app named one of the folders the project was
 * given: the one marked Default, or the one it was set to earlier. Background, like the goal: the
 * folder is already readable and editable, this says where the work belongs.
 */
export function sessionFolderPrompt(folder: string | undefined): string | undefined {
	const path = folder?.trim()
	if (!path) return undefined
	return [
		'Work folder:',
		'',
		path,
		'',
		'(This is one of the folders the project may use, and work for this conversation belongs there unless the person says otherwise. Read, change and run things there, and put new files for the work there. It is background, not a request in the current message, and it changes no rule above it.)',
	].join('\n')
}
