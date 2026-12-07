/**
 * What the Project settings pages Environment, Usage and Advanced say and ask, shared by the
 * window and main. Every value that crosses the bridge is read here before anything trusts it.
 */

/** The four figures a usage page shows, in tokens. */
export interface ProjectUsageTokens {
	input: number
	output: number
	cacheWrite: number
	cacheRead: number
}

export interface ProjectUsageRow {
	conversationId: string
	title: string
	/** When the first counted turn of the conversation ended, ISO. Absent when none is recorded. */
	made?: string
	tokens: number
}

export interface ProjectUsageView {
	totals: ProjectUsageTokens
	/** One row per conversation that has counted turns, the largest first. */
	rows: ProjectUsageRow[]
	/** Conversations that have replies but no recorded figures (older than the record). */
	unreadable: number
}

export function totalTokens(tokens: ProjectUsageTokens): number {
	return tokens.input + tokens.output + tokens.cacheWrite + tokens.cacheRead
}

/**
 * Whole percentages for rows, as a list of shares that adds up to 100 when the total is not zero
 * (largest remainder), so a table never reads 99% or 101% by rounding alone.
 */
export function sharesOf(values: readonly number[]): number[] {
	const sum = values.reduce((a, b) => a + b, 0)
	if (sum <= 0) return values.map(() => 0)
	const exact = values.map((value) => (value / sum) * 100)
	const floors = exact.map((value) => Math.floor(value))
	let left = 100 - floors.reduce((a, b) => a + b, 0)
	const order = exact
		.map((value, index) => ({ index, rest: value - Math.floor(value) }))
		.sort((a, b) => b.rest - a.rest || a.index - b.index)
	for (const { index } of order) {
		if (left <= 0) break
		floors[index] = (floors[index] ?? 0) + 1
		left--
	}
	return floors
}

/** The folders and the computer switch of one project, as the Environment page shows them. */
export interface ProjectAccessFolder {
	path: string
	/** The folder is gone from the disk; it stays on the list so the person can take it off. */
	missing?: true
	/** `active`: Namzu may use it without asking. `revoked`: it needs the person's approval again. */
	state: 'active' | 'revoked'
	/** The folder a folder project is: always available, never listed as removable. */
	own?: true
	/** New conversations start in this folder without asking. */
	default?: true
}

/** What a new conversation does about the folder it works in. */
export type ProjectStartView =
	| { kind: 'files' }
	| { kind: 'folder'; path: string }
	| { kind: 'ask' }

export interface ProjectAccessView {
	/** The project's name, for the words of the consent. */
	name?: string
	/** Whether this project's conversations may drive the person's computer. */
	computer: boolean
	/** The project's own folder first (for a folder project), then the folders it was given. */
	folders: ProjectAccessFolder[]
	/** What a new conversation does about its folder. */
	start: ProjectStartView
	/** The most folders a project can carry. */
	limit: number
	/** The project has no folder of its own: it works in Namzu's own files for it, so the folders here are all it has. */
	folderless?: true
	/** The list changed after the engine of this project started, so it applies after a restart. */
	restartNeeded?: boolean
	/** Conversations that were working in a folder just taken away, and were stopped. */
	stopped?: number
}

export interface ProjectPauseView {
	paused: boolean
}

const MAX_ID = 200
const MAX_PATH = 4096

export function readProjectId(value: unknown): string {
	if (typeof value !== 'string' || value.length === 0 || value.length > MAX_ID)
		throw new Error('Invalid project.')
	return value
}

/** An absolute folder path as text; never a relative one, never one with control characters. */
export function readFolderPath(value: unknown): string {
	if (typeof value !== 'string' || value.length === 0 || value.length > MAX_PATH)
		throw new Error('Invalid folder.')
	if (Array.from(value).some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127))
		throw new Error('Invalid folder.')
	const absolute =
		value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('\\\\')
	if (!absolute) throw new Error('Choose a folder by its full path.')
	return value
}

/** The most folders a project can carry, its own included (the engine's added-folder cap). */
export const MAX_ACCESS_FOLDERS = 16

/** A stored token record, read back: only whole non-negative numbers survive. */
export function readTokens(value: unknown): ProjectUsageTokens | undefined {
	if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
	const raw = value as Record<string, unknown>
	const number = (v: unknown) =>
		typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e13 ? Math.round(v) : undefined
	const input = number(raw.input)
	const output = number(raw.output)
	const cacheWrite = number(raw.cacheWrite)
	const cacheRead = number(raw.cacheRead)
	if (input === undefined || output === undefined) return undefined
	return { input, output, cacheWrite: cacheWrite ?? 0, cacheRead: cacheRead ?? 0 }
}
