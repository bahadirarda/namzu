/**
 * The two ways a pick from the model and reasoning-effort lists is kept: Enter saves it as the
 * person's default, `s` holds it for this conversation. The footers and the line after say which.
 */

import type { ReasoningEffort } from '@namzu/sdk'

import type { ReadSettingsOptions } from '../config/desktop-settings.js'
import { planSettingChange, readSettingRow, settingNote } from '../config/setting-cli.js'
import { environmentNote } from '../config/setting-values.js'
import { isTrusted } from '../integrations/trust/store.js'
import type { TuiContext } from './types.js'

export const SESSION_KEY = 's'
/** Words for the footers, with the shorter form a narrow line takes. */
export const DEFAULT_HINT = { text: 'enter default', rank: 5 } as const
export const SESSION_HINT = { text: 's this conversation', short: 's session', rank: 4 } as const
/** The models beside a running reply. `s` is a letter while a search is typed or no row is there. */
export const modelPanelHints = (sIsTyped: boolean) => [
	{ text: 'type or / to filter', rank: 3 },
	{ text: '↑↓ select', rank: 5 },
	DEFAULT_HINT,
	...(sIsTyped ? [] : [SESSION_HINT]),
	{ text: 'esc back', rank: 4 },
]
/** The effort levels as a list, where the slider does not fit. */
export const EFFORT_LIST_HINTS = [
	{ text: '↑↓ select', rank: 5 },
	DEFAULT_HINT,
	SESSION_HINT,
	{ text: 'esc back', rank: 4 },
]

/** How the settings of this folder are read, with the profile in use where one is named. */
export function settingsReadOptions(
	cwd: string,
	resolvedProfile: ReadSettingsOptions['resolvedProfile'],
): ReadSettingsOptions {
	return { cwd, ...(resolvedProfile ? { resolvedProfile } : {}) }
}

/**
 * Save the level as the `effort` setting, or take the key out for `default`. Returns what overrules
 * the saved value, or why it could not be saved; either way the level still holds in this
 * conversation.
 */
export function saveDefaultEffort(
	effort: ReasoningEffort | undefined,
	opts: ReadSettingsOptions = {},
): {
	readonly saved: boolean
	readonly note?: string
	/** The level a later reply falls back to: the saved one, unless another place overrules it. */
	readonly effective?: ReasoningEffort
} {
	try {
		const plan = planSettingChange('effort', effort, opts)
		if (!plan.ok) return { saved: false, note: plan.error }
		plan.applyForScreen()
		const row = readSettingRow('effort', opts)
		// A folder's files decide nothing until the folder is trusted.
		const unread =
			(row.layer === 'project' || row.layer === 'local') && !isTrusted(opts.cwd ?? process.cwd())
		const note = unread ? undefined : settingNote(row)
		const effective = note === undefined ? effort : (row.effective as ReasoningEffort | undefined)
		return {
			saved: true,
			...(note === undefined ? {} : { note }),
			...(effective === undefined ? {} : { effective }),
		}
	} catch (error) {
		return { saved: false, note: (error as Error).message }
	}
}

/** The context with `effort` as the level now saved, which later replies fall back to. */
export function withSavedEffort(ctx: TuiContext, effort: ReasoningEffort | undefined): TuiContext {
	const { savedEffort: _was, sessionOptions, ...rest } = ctx
	const { savedEffort: _also, ...options } = sessionOptions ?? {}
	const saved = effort === undefined ? {} : { savedEffort: effort }
	return {
		...rest,
		...saved,
		...(sessionOptions ? { sessionOptions: { ...options, ...saved } } : {}),
	} as TuiContext
}

/** The line after an effort pick from the list. */
export function effortPickedLine(
	effort: ReasoningEffort | undefined,
	description: string,
	kept: { readonly saved: boolean; readonly note?: string } | 'conversation',
): string {
	const what = effort ? `Set effort level to ${effort}` : 'Effort level set to default'
	if (kept === 'conversation') return `${what} (this conversation only): ${description}`
	if (!kept.saved)
		return `${what} (this conversation only): ${description}. It could not be saved as your default: ${kept.note}`
	const line = effort
		? `${what} and saved it as your default: ${description}`
		: `Effort level set to default and saved: ${description}`
	return kept.note === undefined ? line : `${line}. ${kept.note}`
}

/** The line after a model pick from the list, naming a variable that will be used instead. */
export function modelPickedLine(
	summary: string,
	saved: boolean,
	sessionOnly: boolean,
	/** `model: auto` is set, which the next launch takes over the saved model. */
	autoDefault = false,
	env: NodeJS.ProcessEnv = process.env,
): string {
	if (saved) {
		const notes = savedModelNotes(autoDefault, env)
		return `Set model to ${summary} and saved it as your default${notes ? '.' : ''}${notes}`
	}
	return `Set model to ${summary} for this conversation${sessionOnly ? ' only' : ''}`
}

/** What will be used in place of the model just saved, a sentence each after a space. */
export function savedModelNotes(autoDefault = false, env: NodeJS.ProcessEnv = process.env): string {
	const notes = ['NAMZU_PROVIDER', 'NAMZU_MODEL'].flatMap((variable) => {
		const value = env[variable]?.trim()
		return value ? [` ${environmentNote({ variable, value })}`] : []
	})
	if (autoDefault) notes.push(' Your settings say `model: auto`, so Namzu still starts in Auto.')
	return notes.join('')
}
