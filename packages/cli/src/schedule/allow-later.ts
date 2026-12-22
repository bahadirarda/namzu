/**
 * "Allow this for later runs": the rules one approval of a waiting run can add
 * to its job.
 *
 * A rule is exact: one command, one file, one web host, one connector tool. It
 * is offered only when, added to the job's rules, the gate would let that very
 * call through: the floor, every config deny and the job's own refusals stay
 * in front of it, and a call that must reach a person every time (a path
 * outside the folders, leaving the sandbox, software that installs and runs,
 * the browser, the screen) gets none. The person is shown the rules before
 * anything is saved, and the job lists them until they are taken back.
 */

import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import {
	AuthorizationGate,
	NOOP_LOGGER,
	type ToolDefinition,
	getBuiltinTools,
	getNotebookTools,
} from '@namzu/sdk'
import { minimatch } from 'minimatch'
import { type PermissionLayer, readPermissionLayers } from '../config/load.js'
import { expandHome, pathRuleTools } from '../permissions/path-rules.js'
import { cliGate } from '../permissions/read-only-gate.js'
import { ruleLooksSecret } from '../permissions/rule-secrets.js'
import { fetchHostOf } from '../permissions/rule-targets.js'
import type { PermissionEffect, PermissionsConfig, ToolPermission } from '../permissions/rules.js'
import { NOT_EXACT, plainCommands } from '../permissions/session-allow.js'
import type { ScheduledPark } from './park.js'
import type { SchedulePaths } from './paths.js'
import { PRESETS, compileJobPolicy, isPresetName } from './policy.js'
import { appendHistory } from './store/history.js'
import {
	confirmationHolds,
	jobSecurityDigest,
	stableStringify,
	steeringDigest,
	updateJob,
} from './store/jobs.js'
import { readPendingEdit, writePendingEdit } from './store/pending-edit.js'
import type { ScheduleJob } from './types.js'

/** A rule to add: the tool it is written under and its pattern (`*`: every call of the tool). */
export interface LaterRule {
	readonly tool: string
	readonly pattern: string
	/** For a file rule: the approved tool, the only one the rule is to allow. */
	readonly call?: string
}

/** What one approval could also allow from now on. */
export interface LaterOffer {
	readonly rules: readonly LaterRule[]
	/** The rules in words, in the same order. */
	readonly words: readonly string[]
	/** Held calls no rule can be made for: later runs still ask about those. */
	readonly others: number
	/** Names exactly these rules, so what is saved is what was shown. */
	readonly token: string
}

type HeldCall = ScheduledPark['toolCalls'][number]

/** Longer than this is not a rule a person reads before saying yes to it. */
const PATTERN_MAX = 300
/** At most this many rules from one answer. */
const RULES_MAX = 8
/** Characters that would make what is shown differ from what is saved. */
const HIDDEN_CHARACTERS = /[\p{Cc}\p{Cf}\u2028\u2029]/u

const PATH_TOOLS: Readonly<Record<string, { key: string; argument: string }>> = {
	write: { key: 'write', argument: 'path' },
	edit: { key: 'edit', argument: 'path' },
	notebook_edit: { key: 'edit', argument: 'notebook_path' },
	read: { key: 'read', argument: 'path' },
	ls: { key: 'ls', argument: 'path' },
	grep: { key: 'grep', argument: 'path' },
	glob: { key: 'glob', argument: 'path' },
}

function record(input: unknown): Record<string, unknown> | undefined {
	return typeof input === 'object' && input !== null && !Array.isArray(input)
		? (input as Record<string, unknown>)
		: undefined
}

function within(folder: string, path: string): boolean {
	const inside = relative(folder, path)
	return inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside)
}

/** The call's own file, absolute, read from the job's folder; none outside the job's folders. */
function fileOf(job: ScheduleJob, value: unknown): string | undefined {
	if (typeof value !== 'string' || value.trim() === '') return undefined
	const path = resolve(job.folder.canonical, expandHome(value.trim(), homedir()))
	const folders = [job.folder.canonical, ...(job.permissions.additionalDirectories ?? [])]
	if (!folders.some((folder) => within(folder, path))) return undefined
	if (/[{}]/.test(path)) return undefined
	if (process.platform !== 'win32' && path.includes('\\')) return undefined
	return path
}

/** A file as a permission pattern that names it and nothing else: `//` starts an absolute path. */
function filePattern(path: string): string {
	const slashed = path.replaceAll('\\', '/')
	const escaped = minimatch.escape(slashed)
	return slashed.startsWith('/') ? `/${escaped}` : escaped
}

function fileOfPattern(pattern: string): string {
	return minimatch.unescape(pattern.startsWith('//') ? pattern.slice(1) : pattern)
}

/** The rule one held call would need, before the gate is asked whether it is enough. */
function candidateOf(job: ScheduleJob, call: HeldCall): LaterRule | undefined {
	const authorization = call.authorization
	if (
		call.escalation !== undefined ||
		call.requiresApproval === true ||
		authorization?.installs === true ||
		authorization?.personOnly !== undefined ||
		(call as { hookPermission?: { decision?: string } }).hookPermission?.decision === 'ask'
	)
		return undefined
	const input = record(call.input)
	if (!input) return undefined
	if (call.name === 'bash') {
		if (call.isDestructive || input.dangerously_disable_sandbox === true) return undefined
		const line = typeof input.command === 'string' ? input.command.trim() : ''
		// One plain command: a rule is matched command by command, so no two rules cover one line.
		const parts = line && !/[\n\r]/.test(line) ? plainCommands(line) : undefined
		const command = parts?.length === 1 ? parts[0] : undefined
		if (!command || NOT_EXACT.test(command)) return undefined
		return { tool: 'bash', pattern: command }
	}
	if (Object.hasOwn(PATH_TOOLS, call.name)) {
		const spec = PATH_TOOLS[call.name] as { key: string; argument: string }
		const path = fileOf(job, input[spec.argument])
		return path ? { tool: spec.key, pattern: filePattern(path), call: call.name } : undefined
	}
	if (call.name === 'web_fetch') {
		if (typeof input.url !== 'string') return undefined
		let host: string
		try {
			host = new URL(input.url.trim()).hostname.toLowerCase()
		} catch {
			return undefined
		}
		const pattern = `*://${host}/*`
		return host && !host.includes('*') && fetchHostOf(pattern) === host
			? { tool: 'web_fetch', pattern }
			: undefined
	}
	if (call.isDestructive) return undefined
	if (call.name === 'web_search' || call.name.startsWith('mcp__'))
		return { tool: call.name, pattern: '*' }
	return undefined
}

function tableOf(permission: ToolPermission | undefined): Record<string, PermissionEffect> {
	if (permission === undefined) return {}
	return typeof permission === 'string' ? { '*': permission } : { ...permission }
}

function permissionOf(table: Record<string, PermissionEffect>): ToolPermission | undefined {
	const keys = Object.keys(table)
	if (keys.length === 0) return undefined
	return keys.length === 1 && keys[0] === '*' ? table['*'] : table
}

function withTable(
	rules: PermissionsConfig,
	tool: string,
	table: Record<string, PermissionEffect>,
): PermissionsConfig {
	const out: Record<string, ToolPermission> = { ...rules }
	const permission = permissionOf(table)
	if (permission === undefined) delete out[tool]
	else out[tool] = permission
	return out
}

/** The preset the rules still are, for display; `custom` otherwise. */
function presetOf(
	before: ScheduleJob['permissions'],
	rules: PermissionsConfig,
	exact: readonly unknown[],
): ScheduleJob['permissions']['preset'] {
	if (exact.length > 0) return 'custom'
	for (const [name, preset] of Object.entries(PRESETS)) {
		if (
			isPresetName(name) &&
			preset.unmatched === before.unmatched &&
			stableStringify(preset.rules) === stableStringify(rules)
		)
			return name
	}
	return 'custom'
}

/** `job` with these rules added to what it may do, and recorded as answers. */
function withRules(job: ScheduleJob, added: readonly LaterRule[], now: Date): ScheduleJob {
	let rules = job.permissions.rules
	let exact = [...(job.permissions.exactPaths ?? [])]
	const entries = [...(job.allowedForLater ?? [])]
	for (const rule of added) {
		const table = tableOf(rules[rule.tool])
		const previous = table[rule.pattern]
		// A refusal is never turned into an allowance.
		if (previous === 'deny' || previous === 'allow') continue
		// Written under `read` or `edit`, a file rule would cover the sibling tools too: it is
		// held beside the rules, for the approved tool.
		if (rule.call && pathRuleTools(rule.tool).length > 1) {
			const held = exact.find((e) => same(e, rule))?.calls ?? []
			exact = [
				...exact.filter((e) => !same(e, rule)),
				{ tool: rule.tool, pattern: rule.pattern, calls: [...new Set([...held, rule.call])] },
			]
		} else {
			table[rule.pattern] = 'allow'
			rules = withTable(rules, rule.tool, table)
		}
		const at = entries.findIndex((e) => same(e, rule))
		const entry = {
			tool: rule.tool,
			pattern: rule.pattern,
			at: now.toISOString(),
			...(previous === 'ask' ? { previous } : {}),
		}
		if (at < 0) entries.push(entry)
		else entries[at] = entry
	}
	return {
		...job,
		permissions: {
			...job.permissions,
			rules,
			preset: presetOf(job.permissions, rules, exact),
			...(exact.length > 0 ? { exactPaths: exact } : {}),
		},
		allowedForLater: entries,
	}
}

let definitions: Map<string, ToolDefinition> | undefined

function toolOf(name: string): ToolDefinition | undefined {
	definitions ??= new Map(
		[...getBuiltinTools(), ...getNotebookTools()].map((tool) => [tool.name, tool]),
	)
	return definitions.get(name)
}

interface OfferContext {
	readonly layers: readonly PermissionLayer[]
	readonly namzuHome: string
}

/** The config files' rules a job is held to, as a run reads them. */
export function jobLayers(job: ScheduleJob, namzuHome: string): PermissionLayer[] {
	return readPermissionLayers({
		cwd: job.folder.canonical,
		env: { ...process.env, NAMZU_HOME: namzuHome },
		...(job.workspace === 'none' ? { includeProject: false } : {}),
	})
}

function decider(job: ScheduleJob, context: OfferContext) {
	const policy = compileJobPolicy(job.permissions, {
		layers: context.layers,
		namzuHome: context.namzuHome,
		folder: job.folder,
	})
	const gate = new AuthorizationGate(cliGate(policy.rules), NOOP_LOGGER)
	const sandboxed = job.permissions.execution === 'sandbox'
	return {
		broken: policy.diagnostics.length > 0,
		of(name: string, input: unknown): string {
			const toolDef = toolOf(name)
			const dialect = toolDef?.commandDialect?.({ sandboxed })
			return gate.evaluate({
				toolName: name,
				toolInput: input,
				toolDef,
				...(dialect ? { commandDialect: dialect } : {}),
			}).decision
		},
	}
}

/** Whether both are written at the same place in the rules. */
function same(a: LaterRule, b: LaterRule): boolean {
	return a.tool === b.tool && a.pattern === b.pattern
}

/** The rules that would let the held calls through next time, or nothing to offer. */
export function laterOffer(
	job: ScheduleJob,
	calls: ScheduledPark['toolCalls'],
	context: OfferContext,
	now: Date = new Date(),
): LaterOffer | undefined {
	if (job.runKind === 'script') return undefined
	const before = decider(job, context)
	const asked = calls.filter(
		(call) => call.authorization?.decision !== 'allow' && call.authorization?.decision !== 'deny',
	)
	const candidates = asked.map((call) => {
		const rule = candidateOf(job, call)
		return rule &&
			rule.pattern.length <= PATTERN_MAX &&
			!HIDDEN_CHARACTERS.test(rule.pattern) &&
			!ruleLooksSecret(rule.tool, rule.pattern) &&
			// Only what is asked about now: a call a deny decides is never turned into a yes.
			before.of(call.name, call.input) === 'review'
			? { call, rule }
			: undefined
	})
	const rules: LaterRule[] = []
	for (const found of candidates) {
		if (
			found &&
			rules.length < RULES_MAX &&
			!rules.some((r) => same(r, found.rule) && r.call === found.rule.call)
		)
			rules.push(found.rule)
	}
	if (rules.length === 0) return undefined
	const after = decider(withRules(job, rules, now), context)
	if (after.broken) return undefined
	const enough = rules.filter((rule) =>
		candidates.some(
			(found) =>
				found &&
				same(found.rule, rule) &&
				found.rule.call === rule.call &&
				after.of(found.call.name, found.call.input) === 'allow',
		),
	)
	if (enough.length === 0) return undefined
	const covered = candidates.filter((found) => found && enough.some((r) => same(r, found.rule)))
	return {
		rules: enough,
		words: enough.map((rule) => ruleWords(job, rule)),
		others: asked.length - covered.length,
		token: createHash('sha256')
			.update(stableStringify([job.id, enough]))
			.digest('hex'),
	}
}

function shownFile(job: ScheduleJob, pattern: string): string {
	const path = fileOfPattern(pattern)
	if (!within(job.folder.canonical, path)) return path
	return relative(job.folder.canonical, path) || 'the task’s folder'
}

/** One rule in the words a person reads before and after saving it. */
export function ruleWords(job: ScheduleJob, rule: LaterRule): string {
	switch (rule.tool) {
		case 'bash':
			return `Run the command “${rule.pattern}”`
		case 'write':
			return `Write the file ${shownFile(job, rule.pattern)}`
		case 'edit':
			return `Change the file ${shownFile(job, rule.pattern)}`
		case 'read':
			return `Read ${shownFile(job, rule.pattern)}`
		case 'ls':
			return `List ${shownFile(job, rule.pattern)}`
		case 'grep':
		case 'glob':
			return `Search in ${shownFile(job, rule.pattern)}`
		case 'web_fetch':
			return `Fetch pages from ${fetchHostOf(rule.pattern) ?? rule.pattern}`
		case 'web_search':
			return 'Search the web, for anything'
		default: {
			const [, server, ...tool] = rule.tool.split('__')
			return rule.tool.startsWith('mcp__') && server
				? `Use the tool ${tool.join('__')} of ${server}, with any input`
				: `Use ${rule.tool}`
		}
	}
}

export interface AllowedEntry extends LaterRule {
	/** Names this entry to whoever takes it back. */
	readonly key: string
	readonly words: string
	readonly at: string
}

/** What the person allowed for later runs and the job still allows, oldest first. */
export function allowedRules(job: ScheduleJob): AllowedEntry[] {
	return (job.allowedForLater ?? [])
		.filter(
			(e) =>
				tableOf(job.permissions.rules[e.tool])[e.pattern] === 'allow' ||
				job.permissions.exactPaths?.some((held) => same(held, e)),
		)
		.map((e) => ({
			tool: e.tool,
			pattern: e.pattern,
			at: e.at,
			key: createHash('sha256')
				.update(stableStringify([e.tool, e.pattern]))
				.digest('hex')
				.slice(0, 16),
			words: ruleWords(job, e),
		}))
}

export type AllowResult =
	| { readonly ok: true; readonly job: ScheduleJob }
	| { readonly ok: false; readonly message: string }

/**
 * Write a change of the allowed rules. Only the rules change: the confirmation is renewed over them,
 * and everything else it vouched for (the folder's settings included) stays as it was confirmed.
 */
function write(
	paths: SchedulePaths,
	job: ScheduleJob,
	next: ScheduleJob,
	surface: 'tui' | 'desktop' | 'cli-tty',
	changes: readonly string[],
	now: Date,
): ScheduleJob {
	const holds = job.confirmation !== null && confirmationHolds(job)
	const saved = updateJob(paths, job.id, job.revision, () =>
		holds && next.confirmation
			? {
					...next,
					confirmation: {
						at: now.toISOString(),
						surface,
						digest: jobSecurityDigest(next),
						...(next.steering !== undefined
							? { steeringDigest: steeringDigest(next.steering) }
							: {}),
					},
				}
			: next,
	)
	// Only the rules moved, so an edit staged while the run was going still applies.
	const staged = readPendingEdit(paths, job.id)
	if (staged && staged.baseRevision === job.revision) {
		const { v: _, kind: __, ...edit } = staged
		writePendingEdit(paths, { ...edit, baseRevision: saved.revision })
	}
	appendHistory(paths, job.id, {
		v: 1,
		kind: 'job',
		at: now.toISOString(),
		action: 'edited',
		by: surface,
		changes: [...changes],
	})
	return saved
}

/** Save the rules a person said yes to. Refused when the job is no longer the one confirmed. */
export function saveAllowed(
	paths: SchedulePaths,
	job: ScheduleJob,
	rules: readonly LaterRule[],
	surface: 'tui' | 'desktop',
	now: Date = new Date(),
): AllowResult {
	if (job.state === 'pending-confirmation' || !confirmationHolds(job))
		return {
			ok: false,
			message: 'This task changed since you confirmed it. Confirm it again first.',
		}
	try {
		return {
			ok: true,
			job: write(
				paths,
				job,
				withRules(job, rules, now),
				surface,
				rules.map((rule) => `+ Allowed for later runs: ${ruleWords(job, rule)}`),
				now,
			),
		}
	} catch (error) {
		return {
			ok: false,
			message: `Nothing was saved: ${error instanceof Error ? error.message : String(error)}`,
		}
	}
}

/** Take one allowed rule back, so later runs ask again. */
export function forgetAllowed(
	paths: SchedulePaths,
	job: ScheduleJob,
	key: string,
	surface: 'tui' | 'desktop' | 'cli-tty',
	now: Date = new Date(),
): AllowResult {
	const entry = allowedRules(job).find((e) => e.key === key)
	if (!entry) return { ok: false, message: 'That rule is no longer there. Look at the task again.' }
	const stored = job.allowedForLater?.find(
		(e) => e.tool === entry.tool && e.pattern === entry.pattern,
	)
	const table = tableOf(job.permissions.rules[entry.tool])
	// An allowance held beside the rules left them as they were.
	if (table[entry.pattern] === 'allow') {
		if (stored?.previous) table[entry.pattern] = stored.previous
		else delete table[entry.pattern]
	}
	const rules = withTable(job.permissions.rules, entry.tool, table)
	const { exactPaths, ...permissions } = job.permissions
	const exact = (exactPaths ?? []).filter((e) => !same(e, entry))
	const next: ScheduleJob = {
		...job,
		permissions: {
			...permissions,
			rules,
			preset: presetOf(job.permissions, rules, exact),
			...(exact.length > 0 ? { exactPaths: exact } : {}),
		},
		allowedForLater: (job.allowedForLater ?? []).filter((e) => e !== stored),
	}
	try {
		return {
			ok: true,
			job: write(paths, job, next, surface, [`- Allowed for later runs: ${entry.words}`], now),
		}
	} catch (error) {
		return {
			ok: false,
			message: `Nothing was changed: ${error instanceof Error ? error.message : String(error)}`,
		}
	}
}
