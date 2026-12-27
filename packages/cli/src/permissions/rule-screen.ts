/**
 * The rules `/permissions` shows and edits.
 *
 * Reading goes through each config file's own `permissions` table, one source
 * at a time, so a rule is always listed beside the file it came from. The typed
 * commands add to the project's local file, `.namzu/settings.local.json`, which
 * Namzu keeps out of git, and remove from it and from
 * `namzu.config.local.json`, its earlier name. The list adds to the file the
 * person chooses and deletes from the one that holds the row; the
 * administrator's file is never written. No folder's settings are edited while
 * the folder is not trusted: they are not read there, so a change would decide
 * nothing anyone could see.
 */

import { lstatSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { AuthorizationGate, NOOP_LOGGER } from '@namzu/sdk'
import { isAlias, isNode, visit } from 'yaml'

import type { PermissionLayer } from '../config/load.js'
import { PROJECT_CONFIG_FILE, PROJECT_SETTINGS_FILE } from '../config/project-files.js'
import { editUserConfigDocument } from '../config/user-config.js'
import { isTrusted } from '../integrations/trust/store.js'
import {
	LEGACY_LOCAL_CONFIG_FILE,
	LOCAL_SETTINGS_FILE,
	ensureLocalConfigIgnored,
	gitTracksFile,
	legacyLocalConfigPath,
	localSettingsPath,
	localSettingsTracked,
	logIgnoreOutcome,
	moveLegacyLocalConfigOnce,
	updateLocalSettings,
} from './local-settings.js'
import { ruleLooksSecret } from './rule-secrets.js'
import { RULE_LIST_KEYS, foldRuleLists, parseRuleString, patternOf } from './rule-strings.js'
import {
	type PermissionEffect,
	type PermissionsConfig,
	compilePermissionLayers,
	isPermissionEffect,
} from './rules.js'
import { PERMISSION_SETTING_KEYS } from './settings.js'
import { canonicalToolName } from './tool-names.js'

export interface RuleEntry {
	readonly effect: PermissionEffect
	/** The rule as it is written in a list: `Tool` or `Tool(specifier)`. */
	readonly rule: string
	/** A short name for the file, for the person. */
	readonly source: string
	/** Whether `/permissions remove` can take it out. */
	readonly removable: boolean
	/** Which settings it comes from; `conversation` is an answer held only while this one is open. */
	readonly layer: PermissionLayer['source'] | 'conversation'
	/** The file that holds it. */
	readonly path: string
}

const SOURCE_NAMES: Record<PermissionLayer['source'], string> = {
	'user-file': 'your user settings',
	'project-file': 'this project',
	'local-file': 'this project, local',
	managed: 'managed settings',
}

function sourceName(layer: PermissionLayer): string {
	return layer.source === 'local-file' && basename(layer.path) === LEGACY_LOCAL_CONFIG_FILE
		? `this project, local (${LEGACY_LOCAL_CONFIG_FILE})`
		: SOURCE_NAMES[layer.source]
}

function ruleText(tool: string, pattern: string | undefined): string {
	return pattern === undefined || pattern === '*' ? tool : `${tool}(${pattern})`
}

/** Every rule of every layer, allow first, then ask, then deny. */
export function ruleEntries(layers: readonly PermissionLayer[]): RuleEntry[] {
	const out: RuleEntry[] = []
	for (const layer of layers) {
		for (const [tool, value] of Object.entries(layer.permissions)) {
			const base = {
				source: sourceName(layer),
				removable: layer.source === 'local-file',
				layer: layer.source,
				path: layer.path,
			}
			if (typeof value === 'string') {
				out.push({ ...base, effect: value, rule: tool })
				continue
			}
			for (const [pattern, effect] of Object.entries(value)) {
				out.push({ ...base, effect, rule: ruleText(tool, pattern) })
			}
		}
	}
	const order: PermissionEffect[] = ['allow', 'ask', 'deny']
	return out.sort((a, b) => order.indexOf(a.effect) - order.indexOf(b.effect))
}

/**
 * Every rule that decides a call: each file's, then the answers held for this conversation that no
 * file carries (one that could not be written, or was edited out since).
 */
export function listedRules(
	layers: readonly PermissionLayer[],
	held: PermissionLayer['permissions'],
): RuleEntry[] {
	const entries = ruleEntries(layers)
	const unsaved = ruleEntries([
		{ source: 'local-file', path: LOCAL_SETTINGS_FILE, permissions: held },
	])
		.filter((one) => !entries.some((e) => e.effect === one.effect && e.rule === one.rule))
		.map((one) => ({ ...one, source: 'this conversation only', layer: 'conversation' as const }))
	return [...entries, ...unsaved]
}

export const EFFECT_TITLES: Record<PermissionEffect, string> = {
	allow: 'Allowed without asking',
	ask: 'Always asks',
	deny: 'Never allowed',
}

export function renderRules(entries: readonly RuleEntry[], only?: PermissionEffect): string {
	const lines: string[] = []
	for (const effect of ['allow', 'ask', 'deny'] as const) {
		if (only && effect !== only) continue
		const mine = entries.filter((e) => e.effect === effect)
		lines.push(`${EFFECT_TITLES[effect]} (${mine.length})`)
		if (mine.length === 0) lines.push('  None.')
		for (const e of mine) lines.push(`  ${e.rule}  (${e.source})`)
		lines.push('')
	}
	if (!only) {
		lines.push('Add one with /permissions add <allow|ask|deny> <rule>, for example')
		lines.push('/permissions add deny Bash(rm -rf *). Remove one with /permissions remove <rule>.')
		lines.push(
			`Both change ${LOCAL_SETTINGS_FILE} and update later calls in this conversation. Rules from other files are deleted in the list /permissions rules opens.`,
		)
	}
	return lines.join('\n').trimEnd()
}

export interface RuleEdit {
	readonly ok: boolean
	readonly message: string
	/** Set when the rule was in no local file: nothing failed, there was nothing to take out. */
	readonly missing?: true
	/** The user or shared project file that was changed, for reading its rules again. */
	readonly path?: string
}

/** The line after an edit: what was saved, and whether it holds in the running conversation. */
export function appliedEdit(
	reload: ((changed?: readonly string[]) => void) | undefined,
	edit: RuleEdit,
): string {
	if (!edit.ok) return edit.message
	if (!reload) return `${edit.message} It applies when a new session starts.`
	try {
		reload(edit.path ? [edit.path] : [])
		return `${edit.message} Applied to later calls. Other permission layers and sandbox restrictions still apply.`
	} catch (cause) {
		return `${edit.message} Not applied to this session: ${cause instanceof Error ? cause.message : String(cause)}. The previous policy remains active.`
	}
}

export interface RuleEditOptions {
	/** Whether the folder is trusted. Absent: the trusted-folder list decides. */
	readonly trusted?: boolean
}

function folderTrusted(cwd: string, options: RuleEditOptions): boolean {
	return options.trusted ?? isTrusted(cwd)
}

/** A reason as the end of a sentence: no full stop of its own. */
function clause(text: string): string {
	return text.endsWith('.') ? text.slice(0, -1) : text
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A permissions value that is not a table stops an edit, as it did before. */
function permissionsOf(
	document: Record<string, unknown>,
	name: string,
): { readonly permissions: Record<string, unknown> } | { readonly error: string } {
	if (document.permissions !== undefined && !isRecord(document.permissions))
		return { error: `${name} has a permissions value that is not a table.` }
	return { permissions: isRecord(document.permissions) ? { ...document.permissions } : {} }
}

/** Keep git from tracking the file; the edit was made either way. */
function keepIgnored(cwd: string): void {
	void ensureLocalConfigIgnored(cwd).then(logIgnoreOutcome)
}

/** A key of the `permissions` table that names no tool: a rule list, or a setting. */
function isTableKey(name: string): boolean {
	return [...RULE_LIST_KEYS, ...PERMISSION_SETTING_KEYS].some(
		(key) => key.toLowerCase() === name.toLowerCase(),
	)
}

/** Whether an entry of an `allow`, `ask` or `deny` list is the rule that was named. */
function sameListRule(
	item: unknown,
	rule: string,
	parsed: NonNullable<ReturnType<typeof parseRuleString>>,
	effect: PermissionEffect,
): boolean {
	if (item === rule) return true
	const held = typeof item === 'string' ? parseRuleString(item) : undefined
	if (!held || held.tool !== parsed.tool) return false
	if (held.specifier === undefined || parsed.specifier === undefined)
		return held.specifier === parsed.specifier
	return (
		patternOf(held.tool, held.specifier, effect) ===
		patternOf(parsed.tool, parsed.specifier, effect)
	)
}

/** The table one rule makes, or why it is not saved anywhere. */
function ruleTable(
	effect: PermissionEffect,
	rule: string,
): { readonly table: Record<string, unknown> } | { readonly refused: string } {
	const parsed = parseRuleString(rule)
	if (!parsed) {
		return {
			refused:
				'That is not a rule. Write a tool name, or a tool name with a specifier in parentheses, such as Bash(git status *).',
		}
	}
	// A rule under one of these names would be written over that setting or list of the table.
	if (isTableKey(parsed.tool)) {
		return {
			refused: `${parsed.tool} is a setting of the permissions table, not a tool, so no rule was saved.`,
		}
	}
	if (ruleLooksSecret(parsed.tool, parsed.specifier)) {
		return {
			refused:
				'That rule looks like it holds a password or a token, so it was not saved. Write it without the secret, with a * in its place.',
		}
	}
	const { table, problem } = foldRuleLists({ [effect]: [rule] })
	if (problem) return { refused: problem.message }
	// A rule the runtime cannot read would stop the next start, so it is never written.
	const compiled = compilePermissionLayers([table as PermissionsConfig])
	const [unread] = compiled.diagnostics
	if (unread) return { refused: `That rule was not saved: ${unread.message}.` }
	try {
		new AuthorizationGate(
			{
				enabled: true,
				rules: [...compiled.rules],
				allowReadOnlyTools: false,
				denyDangerousPatterns: false,
				logDecisions: false,
			},
			NOOP_LOGGER,
		)
	} catch {
		return { refused: 'That rule is too long to be used, so it was not saved.' }
	}
	return { table }
}

/** `permissions` with `table` in it: a tool's other patterns stay as they were. */
function withRules(
	permissions: Record<string, unknown>,
	table: Record<string, unknown>,
): Record<string, unknown> {
	const out = { ...permissions }
	for (const [tool, wanted] of Object.entries(table)) {
		const had = out[tool]
		if (typeof wanted === 'string') {
			out[tool] = isRecord(had) ? { ...had, '*': wanted } : wanted
			continue
		}
		const patterns = isRecord(wanted) ? wanted : {}
		const base = isRecord(had) ? had : isPermissionEffect(had) ? { '*': had } : {}
		out[tool] = { ...base, ...patterns }
	}
	return out
}

const STRENGTH: Record<PermissionEffect, number> = { allow: 0, ask: 1, deny: 2 }

/**
 * The stricter effect a file already gives exactly this rule. Writing the new one would replace
 * it, and a repository's or a person's own refusal is not lifted by adding a rule.
 */
function stricterHeld(
	permissions: Record<string, unknown>,
	effect: PermissionEffect,
	rule: string,
): PermissionEffect | undefined {
	const parsed = parseRuleString(rule)
	if (!parsed) return undefined
	return (['deny', 'ask'] as const).find(
		(held) =>
			STRENGTH[held] > STRENGTH[effect] &&
			'document' in withoutRule({ permissions: { ...permissions } }, '', rule, parsed, held),
	)
}

function alreadyStricter(held: PermissionEffect, rule: string, name: string): string {
	return `${rule} is already a ${held} rule in ${name}, which is stricter, so nothing was saved. Delete that rule first.`
}

/** A permission rule's three homes, as the screen offers them. */
export type RuleDestination = 'local' | 'project' | 'user'

/** The shared project file a rule is written to: the one the folder has, `.namzu/settings.json` first. */
export function projectRuleFile(cwd: string): string {
	return !isFile(resolve(cwd, ...PROJECT_SETTINGS_FILE.split('/'))) &&
		isFile(resolve(cwd, PROJECT_CONFIG_FILE))
		? PROJECT_CONFIG_FILE
		: PROJECT_SETTINGS_FILE
}

/** Add a rule to the file the person chose. */
export function addRule(
	cwd: string,
	effect: PermissionEffect,
	rule: string,
	where: RuleDestination,
	options: RuleEditOptions = {},
): RuleEdit {
	if (where === 'local') return addLocalRule(cwd, effect, rule, options, true)
	const made = ruleTable(effect, rule)
	if ('refused' in made) return { ok: false, message: made.refused }
	if (where === 'user') return addUserRule(effect, rule, made.table)
	if (!folderTrusted(cwd, options))
		return {
			ok: false,
			message: 'This folder is not trusted, so the rule was not saved to its settings.',
		}
	const name = projectRuleFile(cwd)
	let stricter: PermissionEffect | undefined
	const write = updateLocalSettings(
		cwd,
		(document) => {
			const read = permissionsOf(document, name)
			if ('error' in read) return read
			stricter = stricterHeld(read.permissions, effect, rule)
			if (stricter) return { unchanged: true }
			return { document: { ...document, permissions: withRules(read.permissions, made.table) } }
		},
		{ target: { project: name } },
	)
	if (write.error !== undefined)
		return { ok: false, message: `Could not save the rule: ${clause(write.error)}.` }
	if (stricter) return { ok: false, message: alreadyStricter(stricter, rule, name) }
	return { ok: true, message: `Added ${effect} rule ${rule} to ${name}.`, path: write.path }
}

/** Change the user config's `permissions` table, leaving every other line as it was written. */
function editUserRules(
	change: (permissions: Record<string, unknown>) => Record<string, unknown> | undefined,
): string {
	return editUserConfigDocument((doc) => {
		// A table shared by an anchor would change under another name as well.
		const node = doc.get('permissions', true)
		if (isNode(node))
			visit(node, {
				Node: (_key, each) => {
					if (isAlias(each) || ('anchor' in each && each.anchor))
						throw new Error('permissions uses YAML anchors or aliases; edit the file by hand')
				},
			})
		const held = (doc.toJS() as Record<string, unknown> | null)?.permissions
		if (held !== undefined && held !== null && !isRecord(held))
			throw new Error('permissions is not a table; fix it first')
		const before = isRecord(held) ? held : {}
		const after = change({ ...before })
		if (after === undefined) return false
		for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
			const had = before[key]
			const now = after[key]
			if (now === undefined) doc.deleteIn(['permissions', key])
			else if (Array.isArray(had) && Array.isArray(now)) {
				// Item by item, from the end: what is written beside the others stays.
				let kept = now.length - 1
				for (let index = had.length - 1; index >= 0; index -= 1) {
					if (kept >= 0 && isDeepStrictEqual(had[index], now[kept])) kept -= 1
					else doc.deleteIn(['permissions', key, index])
				}
			} else if (isRecord(had) && isRecord(now)) {
				for (const pattern of new Set([...Object.keys(had), ...Object.keys(now)])) {
					if (now[pattern] === undefined) doc.deleteIn(['permissions', key, pattern])
					else if (had[pattern] !== now[pattern])
						doc.setIn(['permissions', key, pattern], now[pattern])
				}
			} else if (!isDeepStrictEqual(had, now)) doc.setIn(['permissions', key], now)
		}
		if (Object.keys(after).length === 0) doc.delete('permissions')
	})
}

function addUserRule(
	effect: PermissionEffect,
	rule: string,
	table: Record<string, unknown>,
): RuleEdit {
	try {
		let stricter: PermissionEffect | undefined
		const path = editUserRules((permissions) => {
			stricter = stricterHeld(permissions, effect, rule)
			return stricter ? undefined : withRules(permissions, table)
		})
		if (stricter)
			return { ok: false, message: alreadyStricter(stricter, rule, 'your user settings') }
		return { ok: true, message: `Added ${effect} rule ${rule} to your user settings.`, path }
	} catch (cause) {
		return { ok: false, message: `Could not save the rule: ${clause((cause as Error).message)}.` }
	}
}

/**
 * Take a listed rule out of the file that holds it. The administrator's file is never written, and
 * an answer held for the conversation is in no file.
 */
export function removeRule(cwd: string, entry: RuleEntry, options: RuleEditOptions = {}): RuleEdit {
	const parsed = parseRuleString(entry.rule) ?? shownRule(entry.rule)
	if (entry.layer === 'local-file') return removeLocalRule(cwd, entry.rule, options, entry)
	const gone = { ok: false, missing: true, message: `No rule ${entry.rule} in that file.` } as const
	try {
		if (entry.layer === 'user-file') {
			let removed = false
			const path = editUserRules((permissions) => {
				const result = withoutRule(
					{ permissions },
					'your user settings',
					entry.rule,
					parsed,
					entry.effect,
				)
				if (!('document' in result)) return undefined
				removed = true
				return (result.document.permissions ?? {}) as Record<string, unknown>
			})
			return removed
				? { ok: true, message: `Removed ${entry.rule} from your user settings.`, path }
				: gone
		}
		if (entry.layer !== 'project-file') return gone
		if (!folderTrusted(cwd, options))
			return {
				ok: false,
				message: 'This folder is not trusted, so its settings were not changed.',
			}
		const name =
			basename(entry.path) === PROJECT_CONFIG_FILE ? PROJECT_CONFIG_FILE : PROJECT_SETTINGS_FILE
		let removed = false
		const write = updateLocalSettings(
			cwd,
			(document) => {
				const result = withoutRule(document, name, entry.rule, parsed, entry.effect)
				if ('document' in result) removed = true
				return result
			},
			{ target: { project: name } },
		)
		if (write.error !== undefined)
			return { ok: false, message: `Could not save the change: ${clause(write.error)}.` }
		return removed
			? { ok: true, message: `Removed ${entry.rule} from ${name}.`, path: write.path }
			: gone
	} catch (cause) {
		return { ok: false, message: `Could not save the change: ${clause((cause as Error).message)}.` }
	}
}

export function addLocalRule(
	cwd: string,
	effect: PermissionEffect,
	rule: string,
	options: RuleEditOptions = {},
	/** Leave a stricter rule of the same name in place, as the rule list does. */
	keepStricter = false,
): RuleEdit {
	const made = ruleTable(effect, rule)
	if ('refused' in made) return { ok: false, message: made.refused }
	if (!folderTrusted(cwd, options))
		return {
			ok: false,
			message: 'This folder is not trusted, so the rule was not saved to its settings.',
		}
	moveLegacyLocalConfigOnce(cwd)
	// Asked again here, not on a keypress: taking the file out of git counts at once.
	if (localSettingsTracked(cwd, { fresh: true }))
		return {
			ok: false,
			message: `Git tracks ${LOCAL_SETTINGS_FILE}, so the rule was not saved there. Take it out of git first (git rm --cached ${LOCAL_SETTINGS_FILE}).`,
		}
	let stricter: PermissionEffect | undefined
	const write = updateLocalSettings(cwd, (document) => {
		const read = permissionsOf(document, LOCAL_SETTINGS_FILE)
		if ('error' in read) return read
		stricter = keepStricter ? stricterHeld(read.permissions, effect, rule) : undefined
		if (stricter) return { unchanged: true }
		return { document: { ...document, permissions: withRules(read.permissions, made.table) } }
	})
	if (write.error !== undefined)
		return { ok: false, message: `Could not save the rule: ${clause(write.error)}.` }
	if (stricter) return { ok: false, message: alreadyStricter(stricter, rule, LOCAL_SETTINGS_FILE) }
	keepIgnored(cwd)
	return {
		ok: true,
		message: `Added ${effect} rule ${rule} to ${LOCAL_SETTINGS_FILE}.`,
	}
}

/**
 * A listed row that does not read back as a rule, such as one whose pattern holds parentheses:
 * the tool before the first of them, the pattern between the outermost pair.
 */
function shownRule(rule: string): { tool: string; specifier?: string } {
	const open = rule.indexOf('(')
	return open > 0 && rule.endsWith(')')
		? { tool: canonicalToolName(rule.slice(0, open)), specifier: rule.slice(open + 1, -1) }
		: { tool: rule }
}

/** Take out the one table entry or list item spelled exactly as `rule`; says whether one was. */
function removeAsWritten(
	permissions: Record<string, unknown>,
	rule: string,
	effects: readonly PermissionEffect[],
): boolean {
	for (const [tool, entry] of Object.entries(permissions)) {
		if (isTableKey(tool)) continue
		if (isPermissionEffect(entry)) {
			if (ruleText(tool, undefined) !== rule || !effects.includes(entry)) continue
			delete permissions[tool]
			return true
		}
		if (!isRecord(entry)) continue
		for (const [pattern, effect] of Object.entries(entry)) {
			if (ruleText(tool, pattern) !== rule || !effects.includes(effect as PermissionEffect))
				continue
			const { [pattern]: _gone, ...rest } = entry
			if (Object.keys(rest).length === 0) delete permissions[tool]
			else permissions[tool] = rest
			return true
		}
	}
	for (const list of effects) {
		const value = permissions[list]
		if (!Array.isArray(value)) continue
		const index = value.indexOf(rule)
		if (index < 0) continue
		const kept = value.filter((_, at) => at !== index)
		if (kept.length === 0) delete permissions[list]
		else permissions[list] = kept
		return true
	}
	return false
}

/** Take `rule` out of one file's permissions; `removed` says whether it was there. */
function withoutRule(
	document: Record<string, unknown>,
	name: string,
	rule: string,
	parsed: NonNullable<ReturnType<typeof parseRuleString>>,
	/** Take it only where it has this effect; any effect without it. */
	only?: PermissionEffect,
):
	| { readonly document: Record<string, unknown> }
	| { readonly unchanged: true }
	| { readonly error: string } {
	const read = permissionsOf(document, name)
	if ('error' in read) return read
	const { permissions } = read
	const effects = only ? [only] : (['allow', 'ask', 'deny'] as const)
	let removed = false
	// The entry written exactly as the row shows it goes first: two spellings can mean one rule.
	if (removeAsWritten(permissions, rule, effects)) removed = true
	for (const tool of removed ? [] : Object.keys(permissions)) {
		if (isTableKey(tool) || canonicalToolName(tool) !== parsed.tool) continue
		const entry = permissions[tool]
		if (parsed.specifier === undefined) {
			if (isPermissionEffect(entry)) {
				if (!effects.includes(entry)) continue
				delete permissions[tool]
				removed = true
			} else if (isRecord(entry) && effects.some((effect) => entry['*'] === effect)) {
				const { '*': _gone, ...rest } = entry
				if (Object.keys(rest).length === 0) delete permissions[tool]
				else permissions[tool] = rest
				removed = true
			}
		} else if (isRecord(entry)) {
			for (const effect of effects) {
				const key = [patternOf(parsed.tool, parsed.specifier, effect), parsed.specifier].find(
					(pattern) => entry[pattern] === effect,
				)
				if (key === undefined) continue
				const { [key]: _gone, ...rest } = entry
				if (Object.keys(rest).length === 0) delete permissions[tool]
				else permissions[tool] = rest
				removed = true
				break
			}
		}
	}
	for (const list of removed ? [] : effects) {
		const value = permissions[list]
		if (!Array.isArray(value)) continue
		const kept = value.filter((item) => !sameListRule(item, rule, parsed, list))
		if (kept.length === value.length) continue
		if (kept.length === 0) delete permissions[list]
		else permissions[list] = kept
		removed = true
	}
	if (!removed) return { unchanged: true }
	const out: Record<string, unknown> = { ...document, permissions }
	if (Object.keys(permissions).length === 0) out.permissions = undefined
	return { document: out }
}

export function removeLocalRule(
	cwd: string,
	rule: string,
	options: RuleEditOptions = {},
	/** One listed row: only this effect, and only in the file that row came from. */
	listed?: { readonly effect: PermissionEffect; readonly path: string },
): RuleEdit {
	const parsed = parseRuleString(rule) ?? (listed ? shownRule(rule) : undefined)
	if (!parsed) return { ok: false, message: `That is not a rule: ${rule}` }
	if (!folderTrusted(cwd, options))
		return { ok: false, message: 'This folder is not trusted, so its settings were not changed.' }
	moveLegacyLocalConfigOnce(cwd)
	const from: string[] = []
	const tracked: string[] = []
	const failed: string[] = []
	// The earlier file too, while it is still read: a rule left there would still decide.
	for (const [target, name, path] of [
		['current', LOCAL_SETTINGS_FILE, localSettingsPath(cwd)],
		['legacy', LEGACY_LOCAL_CONFIG_FILE, legacyLocalConfigPath(cwd)],
	] as const) {
		if (!isFile(path)) continue
		// The row's file, unless the earlier file has just moved to the current one.
		const earlier = listed && resolve(listed.path) === resolve(legacyLocalConfigPath(cwd))
		if (listed && (target === 'legacy') !== (earlier && isFile(legacyLocalConfigPath(cwd))))
			continue
		let removed = false
		const write = updateLocalSettings(
			cwd,
			(document) => {
				const result = withoutRule(document, name, rule, parsed, listed?.effect)
				if ('document' in result) removed = true
				return result
			},
			{ target },
		)
		if (write.error !== undefined) {
			failed.push(`${name} could not be changed (${clause(write.error)})`)
			continue
		}
		if (!removed) continue
		from.push(name)
		if (gitTracksFile(cwd, name)) tracked.push(name)
	}
	if (from.length === 0) {
		if (failed.length > 0)
			return { ok: false, message: `Could not save the change: ${failed.join('; ')}.` }
		const where = isFile(legacyLocalConfigPath(cwd))
			? `${LOCAL_SETTINGS_FILE} or ${LEGACY_LOCAL_CONFIG_FILE}`
			: LOCAL_SETTINGS_FILE
		return {
			ok: false,
			missing: true,
			message: `No rule ${rule} in ${where}. Rules from other files are deleted in the list /permissions rules opens.`,
		}
	}
	keepIgnored(cwd)
	const said = [`Removed ${rule} from ${from.join(' and ')}.`]
	if (tracked.length > 0)
		said.push(`Git tracks ${tracked.join(' and ')}, so the change shows in its diff.`)
	// What was taken out applies now; a file that could not be changed may still hold the rule.
	for (const problem of failed) said.push(`${problem}, and may still hold the rule.`)
	return { ok: true, message: said.join(' ') }
}

/** Whether a permissions table holds `rule`, as `/permissions remove` would find it. */
export function tableHoldsRule(permissions: Record<string, unknown>, rule: string): boolean {
	const parsed = parseRuleString(rule)
	if (!parsed) return false
	return 'document' in withoutRule({ permissions: { ...permissions } }, 'the table', rule, parsed)
}

/** A file there, or a link: a link is refused by the writer with its reason. */
function isFile(path: string): boolean {
	try {
		const info = lstatSync(path)
		return info.isFile() || info.isSymbolicLink()
	} catch {
		return false
	}
}

export interface DenialRow {
	readonly tool: string
	readonly summary: string
	readonly reason: string
}

export function renderRecentDenials(rows: readonly DenialRow[] | undefined): string {
	if (!rows || rows.length === 0) {
		return 'No recent denials. Calls refused by auto mode will be listed here.'
	}
	const lines = [`Recently refused by auto mode (${rows.length}, newest first)`]
	for (const row of rows) {
		lines.push(`  ${row.tool}${row.summary ? `: ${row.summary}` : ''}`)
		lines.push(`    ${row.reason}`)
	}
	return lines.join('\n')
}
