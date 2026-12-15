import type { DecisionModelView } from '../shared/decision-model-protocol.js'
import type { ScannedFolder } from '../shared/first-run-protocol.js'
import type { ProviderConnectionView } from '../shared/protocol.js'
import { providerName } from './friendly-errors.js'

/** The words and rules of the first-run page, apart from the components so they can be tested as data. */

export interface ReadyModel {
	id: string
	name: string
	detail: string
	/** The key of `ProviderIcons`, or `local` / `cloud` for the plain pictures. */
	icon: string
}

/** The name a person knows a connected model by. A sign-in reads as the product it belongs to. */
export function modelName(row: ProviderConnectionView): string {
	if (row.id === 'anthropic' && row.how === 'claude-sign-in') return 'Claude'
	if (row.id === 'codex') return 'ChatGPT'
	return providerName(row.id, row.label)
}

/** One line under a ready model, by how it is connected. Never carries a key. */
export function readyDetail(row: ProviderConnectionView): string {
	switch (row.how) {
		case 'claude-sign-in':
		case 'codex-sign-in':
		case 'gemini-sign-in':
		case 'namzu-sign-in':
			return 'Signed in on this computer.'
		case 'saved-key':
		case 'environment':
		case 'opencode-key':
			return 'A key is saved on this computer.'
		case 'local':
			return 'Running on this computer.'
		default:
			return 'Ready to use on this computer.'
	}
}

/** The key of the picture for a row, as `ModelIcon` reads it. */
export function iconKey(row: ProviderConnectionView): string {
	if (row.how === 'local') return 'local'
	if (row.id === 'codex') return 'openai'
	if (['anthropic', 'openai', 'google', 'deepseek'].includes(row.id)) return row.id
	return 'cloud'
}

/** Every connected model, in the order the engine lists them. */
export function readyModels(rows: readonly ProviderConnectionView[]): ReadyModel[] {
	return rows
		.filter((row) => row.state === 'connected')
		.map((row) => ({
			id: row.id,
			name: modelName(row),
			detail: readyDetail(row),
			icon: iconKey(row),
		}))
}

/** The models that can still be connected: the grid under "Add more models". */
export function connectableModels(
	rows: readonly ProviderConnectionView[],
): ProviderConnectionView[] {
	return rows.filter((row) => row.state === 'not-connected' && (row.canSignIn || row.canSaveKey))
}

/** Start needs a model that can answer. Skip never does. */
export function startEnabled(rows: readonly ProviderConnectionView[]): boolean {
	return rows.some((row) => row.state === 'connected')
}

/** Whether the list of more models opens by itself: when nothing is ready yet. */
export function foldOpensByDefault(
	rows: readonly ProviderConnectionView[],
	loaded: boolean,
): boolean {
	return loaded && !startEnabled(rows)
}

/** True when a ready model is one whose limits the Usage page can read. */
export function showsLimitsNote(rows: readonly ProviderConnectionView[]): boolean {
	return rows.some(
		(row) =>
			row.state === 'connected' &&
			((row.id === 'anthropic' && row.how === 'claude-sign-in') ||
				(row.id === 'codex' && row.how === 'codex-sign-in')),
	)
}

/** How many folders the list draws; more are counted in a line below it. */
export const SHOWN_FOLDERS = 80
const RECENT_DAYS = 30
const DAY_MS = 86_400_000

/** The folders used in the last month that have a git remote: what "Select recent" ticks. */
export function recentFolderPaths(folders: readonly ScannedFolder[], now: number): string[] {
	return folders
		.slice(0, SHOWN_FOLDERS)
		.filter(
			(folder) => folder.remote !== undefined && now - folder.lastUsedAt <= RECENT_DAYS * DAY_MS,
		)
		.map((folder) => folder.path)
}

export function foldersFoundLabel(total: number): string {
	return total === 1 ? '1 folder found' : `${total} folders found`
}

export function foldersCapLine(total: number): string | undefined {
	return total > SHOWN_FOLDERS ? `Showing the ${SHOWN_FOLDERS} most recent of ${total}.` : undefined
}

export function trustButtonLabel(count: number): string {
	return count === 1 ? 'Trust and add 1 folder' : `Trust and add ${count} folders`
}

export function consentLine(name: string): string {
	return `Trusting a folder lets ${name} read and change files in it. ${name} still asks before it runs a tool there.`
}

export function projectsIntro(name: string): string {
	return `${name} can look through the history of other coding tools on this computer to find the folders you worked in, and their git remotes. It reads folder paths and remotes only, never your messages or files, and it trusts nothing until you say so.`
}

export function computerLine(computer: string | undefined): string {
	const name = computer?.trim()
	return name ? `Setting up ${name}.` : 'Setting up this computer.'
}

/** The ticked folders that are still in the list, in list order, so a new search never trusts a stale tick. */
export function tickedInList(
	folders: readonly ScannedFolder[],
	ticked: ReadonlySet<string>,
): string[] {
	return folders.filter((folder) => ticked.has(folder.path)).map((folder) => folder.path)
}

/**
 * The row under the ready models once a decision model is connected: a second, small model that
 * helps with Namzu's small decisions. Absent while none is connected or the engine cannot say.
 */
export function decisionReadyRow(
	view: DecisionModelView | null | undefined,
): { name: string; detail: string } | undefined {
	if (!view || view.place === 'off' || !view.connection) return undefined
	return { name: 'Decision model', detail: view.connection.label }
}
