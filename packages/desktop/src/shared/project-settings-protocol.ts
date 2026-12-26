/**
 * What Namzu keeps per project beyond the folder itself: the icon, the short brief, the models new
 * conversations start on, and flags other parts of the app write (pinned, archived, paused, folders).
 * Every key has one writer; the validator below checks one key at a time and rejects the rest.
 */

export const PROJECT_BRIEF_LIMIT = 8000
export const PROJECT_INSTRUCTIONS_LIMIT = 16_000
export const PROJECT_ICON_NAMES = [
	'project',
	'folder',
	'code',
	'book',
	'star',
	'bolt',
	'flask',
	'globe',
	'heart',
	'leaf',
	'rocket',
] as const
export const PROJECT_ICON_COLORS = [
	'gray',
	'red',
	'orange',
	'yellow',
	'green',
	'teal',
	'blue',
	'purple',
	'pink',
] as const

export interface ProjectIcon {
	name: (typeof PROJECT_ICON_NAMES)[number]
	color: (typeof PROJECT_ICON_COLORS)[number]
}
export interface ProjectHelperModel {
	model: string
	effort?: string
}
/** The permission modes a project can start its new conversations in; Full access is never one. */
export const PROJECT_PERMISSION_MODES = [
	'prompt',
	'accept-edits',
	'classify',
	'plan',
	'strict',
] as const
export type ProjectPermissionMode = (typeof PROJECT_PERMISSION_MODES)[number]

export interface ProjectSettings {
	/** Written by the composer's permission picker. */
	permissionMode?: ProjectPermissionMode
	icon?: ProjectIcon
	brief?: string
	models?: { main?: string; helper?: ProjectHelperModel }
	autoContinue?: boolean
	/** Written by the project row. */
	pinned?: boolean
	archived?: boolean
	/** Written by the Advanced section. */
	paused?: boolean
	/** Written by the Edit project dialog. */
	primaryFolder?: string
	extraFolders?: string[]
}

export type ProjectSettingsKey = keyof ProjectSettings
export const PROJECT_SETTINGS_KEYS: readonly ProjectSettingsKey[] = [
	'icon',
	'brief',
	'models',
	'autoContinue',
	'pinned',
	'archived',
	'paused',
	'primaryFolder',
	'extraFolders',
	'permissionMode',
]

const isRecord = (value: unknown): value is Record<string, unknown> =>
	value !== null && typeof value === 'object' && !Array.isArray(value)
const text = (value: unknown, max: number): string | undefined =>
	typeof value === 'string' && value.length > 0 && value.length <= max ? value : undefined

/** One key at a time. Returns `null` for "clear this key", and throws for a value that is not this key's shape. */
const KEY_VALIDATORS: { [K in ProjectSettingsKey]: (value: unknown) => ProjectSettings[K] } = {
	icon(value) {
		if (!isRecord(value)) throw new Error('The project icon is not valid.')
		const { name, color } = value
		if (!PROJECT_ICON_NAMES.includes(name as ProjectIcon['name']))
			throw new Error('The project icon is not valid.')
		if (!PROJECT_ICON_COLORS.includes(color as ProjectIcon['color']))
			throw new Error('The project icon colour is not valid.')
		return { name, color } as ProjectIcon
	},
	brief(value) {
		if (typeof value !== 'string') throw new Error('The project brief must be text.')
		// Text over the limit is cut, not refused: a paste keeps its first part.
		return value.slice(0, PROJECT_BRIEF_LIMIT)
	},
	models(value) {
		if (!isRecord(value)) throw new Error('The project models are not valid.')
		const out: NonNullable<ProjectSettings['models']> = {}
		if (value.main !== undefined) {
			const main = text(value.main, 300)
			if (!main) throw new Error('The main model is not valid.')
			out.main = main
		}
		if (value.helper !== undefined) {
			if (!isRecord(value.helper)) throw new Error('The helper model is not valid.')
			const model = text(value.helper.model, 300)
			if (!model) throw new Error('The helper model is not valid.')
			const effort = value.helper.effort === undefined ? undefined : text(value.helper.effort, 40)
			if (value.helper.effort !== undefined && !effort)
				throw new Error('The helper effort is not valid.')
			out.helper = { model, ...(effort ? { effort } : {}) }
		}
		return out
	},
	permissionMode(value) {
		if (!PROJECT_PERMISSION_MODES.includes(value as ProjectPermissionMode))
			throw new Error('This permission mode cannot be a project’s starting mode.')
		return value as ProjectPermissionMode
	},
	autoContinue: flag('Continue automatically'),
	pinned: flag('Pinned'),
	archived: flag('Archived'),
	paused: flag('Paused'),
	primaryFolder(value) {
		const path = text(value, 4096)
		if (!path) throw new Error('The primary folder is not valid.')
		return path
	},
	extraFolders(value) {
		if (!Array.isArray(value) || value.length > 50)
			throw new Error('The extra folders are not valid.')
		const out = value.map((item) => text(item, 4096))
		if (out.some((item) => item === undefined)) throw new Error('The extra folders are not valid.')
		return [...new Set(out as string[])]
	},
}

function flag(label: string) {
	return (value: unknown): boolean => {
		if (typeof value !== 'boolean') throw new Error(`${label} must be on or off.`)
		return value
	}
}

/**
 * A change to a project's settings. A key set to `null` is cleared. A key this file does not know,
 * or a value of the wrong shape, throws: nothing is half-applied.
 */
export function projectSettingsPatch(value: unknown): Partial<Record<ProjectSettingsKey, unknown>> {
	if (!isRecord(value)) throw new Error('The project settings change is not valid.')
	const out: Record<string, unknown> = {}
	for (const [key, raw] of Object.entries(value)) {
		if (!(PROJECT_SETTINGS_KEYS as readonly string[]).includes(key))
			throw new Error(`"${key}" is not a project setting.`)
		out[key] = raw === null ? null : KEY_VALIDATORS[key as ProjectSettingsKey](raw)
	}
	return out
}

/** A stored entry read back: keys that no longer validate are dropped, the rest stay. */
export function storedProjectSettings(value: unknown): ProjectSettings {
	if (!isRecord(value)) return {}
	const out: Record<string, unknown> = {}
	for (const key of PROJECT_SETTINGS_KEYS) {
		if (value[key] === undefined) continue
		try {
			out[key] = KEY_VALIDATORS[key](value[key])
		} catch {
			// A damaged key reads as unset.
		}
	}
	return out as ProjectSettings
}

/** What the Memory section shows about the project's AGENTS.md. */
export interface ProjectInstructionsView {
	text: string
	limit: number
	/** The file is a link or a folder; it can only be changed by hand. */
	locked: boolean
	/** The file changed since it was read. */
	revision: string
}
export type ProjectInstructionsOutcome = 'saved' | 'changed'

export function projectMemoryAssistPrompt(instruction: string): string {
	return `Please update project memory files. What to change: ${instruction.trim()}`
}
export const PROJECT_MEMORY_ASSIST_LIMIT = 2000

/** What a paused project's `error` says: it was stopped on purpose, so no start of it failed. */
export const PROJECT_PAUSED_ERROR =
	'This project is paused. Resume it in Project settings, Advanced.'
