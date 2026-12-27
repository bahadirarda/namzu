/**
 * `/permissions rules`: every rule that decides a call, with the file it comes from. Enter on a
 * rule deletes it after a question; the first row adds one and asks which file keeps it. The
 * administrator's rules are listed and cannot be changed.
 */

import { basename } from 'node:path'
import { readPermissionLayers } from '../config/load.js'
import { layerNote } from '../config/setting-values.js'
import { LOCAL_SETTINGS_FILE } from '../permissions/local-settings.js'
import {
	EFFECT_TITLES,
	type RuleDestination,
	type RuleEntry,
	addRule,
	appliedEdit,
	listedRules,
	projectRuleFile,
	removeRule,
} from '../permissions/rule-screen.js'
import type { PermissionEffect, PermissionsConfig } from '../permissions/rules.js'
import type { PanelHost } from './panel.js'

export interface RulesEnv {
	readonly cwd: string
	/** A folder that is not trusted has its own files left unread. */
	readonly trusted: () => boolean
	/** The answers held for this conversation, as rules. */
	readonly remembered: () => PermissionsConfig
	readonly forget: (rule: string) => boolean
	readonly reload?: (changed?: readonly string[]) => void
	/** Overridable for tests; the machine's managed file otherwise. */
	readonly managedPath?: string
}

const ADD = 'add'
const LIST_HINTS = [
	{ text: '↑↓ select', rank: 5 },
	{ text: 'type to filter', rank: 3 },
	{ text: 'enter choose', rank: 4 },
	{ text: 'esc close', rank: 5 },
]
const MANAGED = layerNote('managed', undefined, false)

function entries(env: RulesEnv): RuleEntry[] {
	const layers = readPermissionLayers({
		cwd: env.cwd,
		...(env.trusted() ? {} : { includeProject: false }),
		...(env.managedPath ? { managedPath: env.managedPath } : {}),
	})
	return listedRules(layers, env.remembered())
}

/** Draw the list. A file that cannot be read says so and draws nothing. */
export function openRules(host: PanelHost, env: RulesEnv, selected = 0): void {
	let rules: RuleEntry[]
	try {
		rules = entries(env)
	} catch (cause) {
		host.show(null)
		host.say(
			`Could not read the permission rules: ${cause instanceof Error ? cause.message : String(cause)}`,
		)
		return
	}
	// Two shared files can say the same thing; the file's name then tells the rows apart.
	const where = (rule: RuleEntry): string =>
		rules.some(
			(other) =>
				other.path !== rule.path && other.source === rule.source && other.rule === rule.rule,
		)
			? `${rule.source} (${basename(rule.path)})`
			: rule.source
	host.show(
		{
			title: 'Permission rules',
			searchable: true,
			hints: LIST_HINTS,
			values: [ADD, ...rules.map((_, index) => String(index))],
			options: [
				{ label: 'Add a rule', description: 'Allow, ask or deny, then the file to save it in' },
				...rules.map((rule) => ({
					label: rule.rule,
					description: `${EFFECT_TITLES[rule.effect]} · ${where(rule)}`,
					searchText: `${rule.effect} ${rule.rule} ${where(rule)} ${EFFECT_TITLES[rule.effect]}`,
					...(rule.layer === 'managed' ? { selectedDescription: MANAGED } : {}),
				})),
			],
			choose: (value) => {
				if (value === ADD) {
					chooseEffect(host, env)
					return
				}
				const rule = rules[Number(value)]
				// The administrator's file is never written; the row already says why.
				if (!rule || rule.layer === 'managed') return
				confirmDelete(host, env, rule, where(rule), Number(value) + 1)
			},
		},
		Math.min(selected, rules.length),
	)
}

function confirmDelete(
	host: PanelHost,
	env: RulesEnv,
	rule: RuleEntry,
	where: string,
	row: number,
): void {
	const back = () => openRules(host, env, row)
	host.show({
		title: `Delete this ${rule.effect} rule?`,
		notice: `${rule.rule} · ${where}`,
		values: ['no', 'yes'],
		options: [
			{ label: 'No, keep it', description: 'The rule stays' },
			{ label: 'Yes, delete it', description: 'Later calls are no longer decided by it' },
		],
		choose: (value) => {
			if (value === 'yes') host.say(deleteRule(env, rule))
			openRules(host, env, value === 'yes' ? row - 1 : row)
		},
		back,
	})
}

function deleteRule(env: RulesEnv, rule: RuleEntry): string {
	const held = `Removed ${rule.rule} from the answers held for this conversation; that applies to later calls.`
	if (rule.layer === 'conversation')
		return env.forget(rule.rule) ? held : `No rule ${rule.rule} is held for this conversation.`
	const edit = removeRule(env.cwd, rule, { trusted: env.trusted() })
	// An answer held for the conversation would go on allowing what the file no longer does.
	if (edit.ok && rule.effect === 'allow') env.forget(rule.rule)
	return appliedEdit(env.reload, edit)
}

function chooseEffect(host: PanelHost, env: RulesEnv): void {
	const effects: readonly PermissionEffect[] = ['allow', 'ask', 'deny']
	host.show({
		title: 'Add a rule',
		values: effects,
		options: effects.map((effect) => ({
			label: effect === 'allow' ? 'Allow' : effect === 'ask' ? 'Ask' : 'Deny',
			description: EFFECT_TITLES[effect],
		})),
		choose: (value) => typeRule(host, env, value as PermissionEffect),
		back: () => openRules(host, env),
	})
}

function typeRule(host: PanelHost, env: RulesEnv, effect: PermissionEffect): void {
	host.ask({
		title: `Add ${effect} rule`,
		placeholder: 'A tool, or a tool with a specifier, such as Bash(git status *)',
		answer: (typed) => {
			const rule = typed.trim()
			if (rule === '') openRules(host, env)
			else chooseFile(host, env, effect, rule)
		},
		cancel: () => openRules(host, env),
	})
}

function chooseFile(host: PanelHost, env: RulesEnv, effect: PermissionEffect, rule: string): void {
	const files: readonly RuleDestination[] = ['local', 'project', 'user']
	host.show({
		title: 'Where should this rule be saved?',
		notice: `${effect} ${rule}`,
		values: files,
		options: [
			{
				label: 'Project, local',
				description: `${LOCAL_SETTINGS_FILE}: this folder, on this computer`,
			},
			{
				label: 'Project',
				description: `${projectRuleFile(env.cwd)}: shared with everyone who works here`,
			},
			{ label: 'User', description: 'Your user settings: every folder' },
		],
		choose: (value) => {
			const edit = addRule(env.cwd, effect, rule, value as RuleDestination, {
				trusted: env.trusted(),
			})
			host.say(appliedEdit(env.reload, edit))
			openRules(host, env)
		},
		back: () => openRules(host, env),
	})
}
