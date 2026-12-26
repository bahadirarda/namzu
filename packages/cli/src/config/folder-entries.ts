/**
 * Everything a trusted folder's own files start by themselves that needs the person's yes:
 * the hooks and tool servers of its settings files, and the hooks its skill and agent files
 * carry, each with the answer so far (`integrations/trust/project-entries.ts`).
 *
 * `.mcp.json` is not here: its servers have their own approval (`namzu mcp approve`).
 * Only for a folder that is trusted, since it loads the folder's configuration.
 */

import {
	answerSettingsEntries,
	answeredAs,
	settingsAnswers,
} from '../integrations/mcp/project-approval.js'
import { resolveNamzuHome } from '../integrations/state/home.js'
import {
	projectAgentHookCarriers,
	projectSkillHookCarriers,
} from '../integrations/trust/project-carriers.js'
import {
	type JudgedProjectEntry,
	WORKTREE_SETUP_EVENT,
	judgeProjectEntries,
} from '../integrations/trust/project-entries.js'
import {
	type DeclaredHooks,
	type LoadConfigOptions,
	loadConfigWithProvenance,
	withHookLayerSink,
	withHookProblemSink,
} from './load.js'

export type FolderEntriesOptions = LoadConfigOptions & { readonly cwd: string }

function namzuHomeOf(options: FolderEntriesOptions): string {
	return resolveNamzuHome({
		...(options.home ? { home: options.home } : {}),
		env: options.env ?? process.env,
	})
}

/**
 * The entries of `options.cwd`. A hook that a switch already turns off is left out: there is
 * nothing to ask about. Empty when the configuration does not load, which the session says;
 * `strict` throws that instead, for a caller that must not take it as nothing declared.
 */
export function readFolderEntries(
	options: FolderEntriesOptions,
	strict = false,
): readonly JudgedProjectEntry[] {
	let declared: DeclaredHooks | undefined
	let config: ReturnType<typeof loadConfigWithProvenance>['config']
	try {
		config = withHookProblemSink(
			() => undefined,
			() =>
				withHookLayerSink(
					(seen) => {
						declared = seen
					},
					() => loadConfigWithProvenance(options),
				),
		).config
	} catch (error) {
		if (strict) throw error
		return []
	}
	const settings = declared?.projectEntries ?? []
	const switches = declared?.switches
	if (switches?.disableHooks || switches?.managedOnly || switches?.pluginOnly)
		return settings.filter((entry) => entry.kind === 'server')
	const namzuHome = namzuHomeOf(options)
	const carriers = []
	try {
		carriers.push(
			...projectSkillHookCarriers({
				cwd: options.cwd,
				...(options.home ? { home: options.home } : {}),
				...(config.skills ? { config: config.skills } : {}),
			}),
		)
	} catch {
		// Skills that cannot be read are reported when they are used.
	}
	carriers.push(...projectAgentHookCarriers(options.cwd))
	return [
		...settings,
		...carriers.flatMap(({ unit, entries }) =>
			judgeProjectEntries(namzuHome, options.cwd, unit, entries),
		),
	]
}

/** The person's answer for entries they were shown: `run` them, or turn them `off`. */
export function answerFolderEntries(
	options: FolderEntriesOptions,
	answer: 'run' | 'off',
	entries: readonly { readonly key: string; readonly fingerprint: string }[],
): void {
	answerSettingsEntries(namzuHomeOf(options), options.cwd, answer, entries)
}

/**
 * What a yes to trusting the folder approves: the entries it showed, except any the person
 * had turned off there. Trusting a folder again does not turn those back on.
 */
export function approveEntriesOnTrust(
	options: FolderEntriesOptions,
	entries: readonly { readonly key: string; readonly fingerprint: string }[],
): void {
	const { off } = settingsAnswers(namzuHomeOf(options), options.cwd)
	answerFolderEntries(
		options,
		'run',
		entries.filter((entry) => !answeredAs(off, entry)),
	)
}

/** What a run with nobody to ask says about the entries it left out; undefined when none are. */
export function waitingEntriesMessage(entries: readonly JudgedProjectEntry[]): string | undefined {
	const waiting = entries.filter((entry) => entry.state === 'waiting')
	if (waiting.length === 0) return undefined
	const one = waiting.length === 1
	const named = waiting
		.slice(0, 3)
		.map((entry) => `${folderEntryTitle(entry)}: ${entry.runs.slice(0, 80)}`)
	if (waiting.length > 3) named.push(`and ${waiting.length - 3} more`)
	return `${one ? '1 new or changed entry' : `${waiting.length} new or changed entries`} in this folder ${one ? 'was' : 'were'} not run because ${one ? 'it has' : 'they have'} not been approved (${named.join('; ')}). Run "namzu hooks" to see ${one ? 'it' : 'them'} and "namzu hooks approve" to allow ${one ? 'it' : 'them'}.`
}

/** What kind of thing an entry is, as a person reads it: `Hook pre_tool_use`, `Tool server docs`. */
export function folderEntryTitle(entry: JudgedProjectEntry): string {
	if (entry.kind === 'server') return `Tool server ${entry.name ?? ''}`.trim()
	if (entry.event === WORKTREE_SETUP_EVENT) return 'Worktree setup command'
	const carried = entry.unit === 'settings' ? '' : ` (${entry.unit})`
	return `Hook ${entry.event ?? ''}${carried}`
}
