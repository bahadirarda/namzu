import { createHash } from 'node:crypto'

import { commandConfigOptions } from '../config/command-config-options.js'
import { customisationLockNote, customisationLocked } from '../config/customisation-lock.js'
import { answerFolderEntries } from '../config/folder-entries.js'
import {
	type EntryApproval,
	type HookRow,
	type HooksReport,
	describeFolderHooks,
} from '../config/hooks-report.js'
import { EXIT_USAGE } from '../exit-codes.js'
import { terminalDisplayText } from '../tui/terminal-display.js'
import { resolveWorkingDirectory } from './exec-flags.js'
import { type McpApproveIo, realApproveIo } from './mcp.js'
import type { CommandContext, CommandDef } from './types.js'

const HELP = [
	'Usage: namzu hooks [--cwd <path>] [--json]',
	'       namzu hooks approve [<id>...] [--yes] [--cwd <path>]',
	'       namzu hooks off <id>... [--cwd <path>]',
	'',
	'Say what runs by itself in a folder: every hook from the config files, plugins,',
	'skills and agent files, where it comes from, whether it is on, and why not when',
	'it is not. Nothing of the folder is run or imported, so a folder nobody has',
	'trusted can be asked about: its own hooks are listed as not loaded, with what',
	'would start once it is trusted.',
	'',
	'A hook or a tool server that the folder’s own settings, skills or agent files add',
	'or change does not run until you approve it. approve allows the ones named by id',
	'(a tool server also by name), or everything waiting; off keeps one from running.',
	'An approval covers the declaration as listed, not the contents of a script it calls.',
	'',
	'Options:',
	'  --yes         Approve everything waiting without asking',
	'  --cwd <path>  Ask about this folder instead of the current one',
	'  --json        Print the answer as JSON (the same facts the Desktop app reads)',
].join('\n')

interface HooksFlags {
	readonly cwd: string | null
	readonly json: boolean
	readonly yes?: boolean
	/** `approve` or `off`; absent, the list. */
	readonly answer?: 'run' | 'off'
	readonly ids?: readonly string[]
	readonly error?: string
}

export function parseHooksFlags(rawArgs: readonly string[]): HooksFlags {
	let cwd: string | null = null
	let json = false
	let yes = false
	let answer: 'run' | 'off' | undefined
	const ids: string[] = []
	for (let index = 0; index < rawArgs.length; index++) {
		const arg = rawArgs[index] as string
		if (arg === '--json') {
			json = true
			continue
		}
		if (arg === '--cwd') {
			const value = rawArgs[index + 1]
			if (value === undefined || value.startsWith('--') || value.trim() === '') {
				return { cwd, json, error: '--cwd requires a directory path' }
			}
			cwd = value.trim()
			index++
			continue
		}
		if (arg.startsWith('--cwd=')) {
			const value = arg.slice('--cwd='.length).trim()
			if (!value) return { cwd, json, error: '--cwd requires a directory path' }
			cwd = value
			continue
		}
		if (answer === undefined && (arg === 'approve' || arg === 'off')) {
			answer = arg === 'approve' ? 'run' : 'off'
			continue
		}
		if (answer === 'run' && arg === '--yes') {
			yes = true
			continue
		}
		if (answer !== undefined && !arg.startsWith('-')) {
			ids.push(arg)
			continue
		}
		return { cwd, json, error: `unknown hooks option or argument: ${arg}` }
	}
	if (answer === 'off' && ids.length === 0)
		return { cwd, json, error: 'namzu hooks off needs the id of what to turn off' }
	return { cwd, json, ...(answer ? { answer, ids, yes } : {}) }
}

/**
 * The id an entry of the folder's files is named by on the command line. It takes the entry's
 * key in, so two servers that say the same under different names have different ids.
 */
const entryIdOf = (approval: EntryApproval): string =>
	createHash('sha256').update(`${approval.key}\0${approval.fingerprint}`).digest('hex').slice(0, 8)

const oneLine = (text: string): string => terminalDisplayText(text).replace(/\s+/g, ' ').trim()

function stateWords(row: { state: string; why?: { text: string } }): string {
	switch (row.state) {
		case 'runs':
			return 'runs'
		case 'attaches-when-used':
			return 'attaches when used'
		case 'off':
			return `off: ${oneLine(row.why?.text ?? 'switched off')}`
		default:
			return `not loaded: ${oneLine(row.why?.text ?? 'cannot be loaded')}`
	}
}

function rowLine(row: HookRow): string {
	const event = row.eventWritten ? `${row.event} (${row.eventWritten})` : row.event
	const parts = [event]
	if (row.matcher) parts.push(`matches ${oneLine(row.matcher)}`)
	if (row.condition) parts.push(`if ${oneLine(row.condition)}`)
	parts.push(`${row.type}: ${oneLine(row.runs)}`)
	if (row.once) parts.push('once')
	if (row.async) parts.push('in background')
	if (row.timeoutMs !== undefined) parts.push(`${Math.round(row.timeoutMs / 1000)}s`)
	if (row.onFailure === 'block') parts.push('blocks when it fails')
	parts.push(stateWords(row))
	if (row.approval) parts.push(`id ${entryIdOf(row.approval)}`)
	return `  ${parts.join(' · ')}`
}

/** The report as a person reads it. */
export function renderHooksReport(report: HooksReport): string {
	const lines: string[] = []
	lines.push(
		`Hooks for ${oneLine(report.folder.path)} (${report.folder.trusted ? 'trusted' : 'not trusted'})`,
	)
	const { switches } = report
	const where = (s: {
		on: boolean
		setBy?: { kind: string; path?: string; variable?: string }
	}) => {
		if (!s.setBy) return s.on ? 'on' : 'off'
		const at = s.setBy.variable ?? s.setBy.path ?? s.setBy.kind
		return `${s.on ? 'on' : 'off'} (${s.setBy.kind}${at !== s.setBy.kind ? `: ${at}` : ''})`
	}
	lines.push(
		`Switches: disableHooks ${where(switches.disableHooks)} · hooksManagedOnly ${where(switches.hooksManagedOnly)} · plugins ${where(switches.plugins)}`,
	)
	const lockNote = customisationLocked('hooks') ? customisationLockNote(['hooks']) : undefined
	if (lockNote !== undefined) lines.push(lockNote)
	if (!report.folder.trusted) {
		lines.push(
			report.counts.waitingForTrust > 0
				? `This folder is not trusted: ${report.counts.waitingForTrust} hook${report.counts.waitingForTrust === 1 ? '' : 's'} in it would start once it is.`
				: 'This folder is not trusted; no hook in it was found that would start once it is.',
		)
	}
	const { counts } = report
	lines.push(
		`${counts.runs} run · ${counts.off} off · ${counts.attachesWhenUsed} attach when used · ${counts.notLoaded} not loaded`,
	)
	if (report.error) lines.push(`The configuration could not be read: ${oneLine(report.error)}`)
	const groups = new Map<string, HookRow[]>()
	for (const row of report.hooks) {
		const key = `${row.origin.label}\u0000${row.origin.kind}${row.origin.scope ? `, ${row.origin.scope}` : ''}`
		const list = groups.get(key) ?? []
		list.push(row)
		groups.set(key, list)
	}
	for (const [key, rows] of groups) {
		const [label, kind] = key.split('\u0000')
		lines.push('', `${oneLine(label ?? '')} (${kind})`)
		for (const row of rows) {
			lines.push(rowLine(row))
			for (const note of row.notes ?? []) lines.push(`    note: ${oneLine(note)}`)
		}
	}
	if (report.servers && report.servers.length > 0) {
		lines.push('', 'Tool servers from this folder’s settings')
		for (const server of report.servers) {
			const state = !report.folder.trusted
				? 'not loaded: the folder is not trusted'
				: server.approval.state === 'approved'
					? 'starts'
					: server.approval.state === 'off'
						? 'off: you turned it off'
						: 'not loaded: new or changed, waiting for your approval'
			lines.push(
				`  ${oneLine(server.name)} · ${oneLine(server.runs)} · ${oneLine(server.file)} · ${state} · id ${entryIdOf(server.approval)}`,
			)
		}
	}
	if (report.modules.length > 0) {
		lines.push('', 'JavaScript hook modules plugins list (named, not loaded here)')
		for (const module of report.modules) {
			lines.push(
				`  ${oneLine(module.origin.label)}: ${oneLine(module.module)} · ${stateWords(module)}`,
			)
		}
	}
	const waiting = [...report.hooks, ...(report.servers ?? [])].filter(
		(row) => report.folder.trusted && row.approval?.state === 'waiting',
	).length
	if (waiting > 0) {
		lines.push(
			'',
			`${waiting} waiting for your approval: namzu hooks approve <id>, or namzu hooks off <id>.`,
		)
	}
	if (report.hooks.length === 0 && report.modules.length === 0) {
		lines.push('', 'No hook runs by itself here.')
	}
	if (report.problems.length > 0) {
		lines.push('', 'Problems and notes')
		for (const problem of report.problems) {
			const where = [problem.origin.label, problem.event, problem.file]
				.filter((part): part is string => part !== undefined && part !== '')
				.map(oneLine)
				.join(', ')
			const inactive = problem.inactive ? ' (not applied until the folder is trusted)' : ''
			lines.push(
				`  ${problem.severity === 'problem' ? 'Not loaded' : 'Note'}: ${where}: ${oneLine(problem.message)}${inactive}`,
			)
		}
	}
	return lines.join('\n')
}

/** What `approve` and `off` can name: each entry of the folder's files once. */
function namedEntries(report: HooksReport) {
	const rows = [
		...report.hooks.map((row) => ({
			approval: row.approval,
			name: undefined as string | undefined,
			line: `${oneLine(row.origin.label)}: ${row.event} · ${oneLine(row.runs)}`,
		})),
		...(report.servers ?? []).map((server) => ({
			approval: server.approval,
			name: server.name as string | undefined,
			line: `${oneLine(server.file)}: tool server ${oneLine(server.name)} · ${oneLine(server.runs)}`,
		})),
	]
	// Two declarations may share a name and not what they run: each has its own id.
	const byReading = new Map<string, (typeof rows)[number] & { approval: EntryApproval }>()
	for (const row of rows) {
		if (row.approval)
			byReading.set(`${row.approval.key}\0${row.approval.fingerprint}`, {
				...row,
				approval: row.approval,
			})
	}
	return [...byReading.values()]
}

/** `namzu hooks approve` and `namzu hooks off`. */
export async function answerHooks(
	flags: HooksFlags,
	options: Parameters<typeof describeFolderHooks>[0],
	ctx: CommandContext,
	io: McpApproveIo = realApproveIo(),
): Promise<number> {
	// A running session, a model's shell included, must not answer for the person.
	if (io.insideSession?.() === true) {
		ctx.formatter.error({
			message:
				'namzu hooks approve and off decide what runs by itself and cannot be run from inside a session. Run them in your own terminal.',
		})
		return EXIT_USAGE
	}
	const report = await describeFolderHooks(options)
	if (!report.folder.trusted) {
		ctx.formatter.error({
			message: 'This folder is not trusted. Start namzu here and trust it first.',
		})
		return EXIT_USAGE
	}
	const all = namedEntries(report)
	const ids = flags.ids ?? []
	const names = (entry: (typeof all)[number], id: string) =>
		entryIdOf(entry.approval) === id || entry.name === id
	const unknown = ids.filter((id) => !all.some((entry) => names(entry, id)))
	if (unknown.length > 0) {
		ctx.formatter.error({
			message: `Nothing here has the id ${unknown.map(oneLine).join(', ')}. Run namzu hooks for the ids.`,
		})
		return EXIT_USAGE
	}
	// A server can be named like another entry's id: then neither is meant for sure.
	const ambiguous = ids.filter((id) => all.filter((entry) => names(entry, id)).length > 1)
	if (ambiguous.length > 0) {
		ctx.formatter.error({
			message: `${ambiguous.map(oneLine).join(', ')} names more than one thing here. Use the id from namzu hooks that names one.`,
		})
		return EXIT_USAGE
	}
	const chosen =
		ids.length > 0
			? all.filter((entry) => ids.some((id) => names(entry, id)))
			: all.filter((entry) => entry.approval.state === 'waiting')
	if (chosen.length === 0) {
		ctx.formatter.print({ changed: [], text: 'Nothing is waiting for your approval.' })
		return 0
	}
	const listing = chosen.map((entry) => `  ${entry.line}`).join('\n')
	if (flags.answer === 'run' && ids.length === 0 && !flags.yes) {
		const heading = `${chosen.length} would be approved. An approval covers what is listed, not the contents of a script it calls.\n${listing}`
		if (!io.isTTY || ctx.formatter.name !== 'text') {
			ctx.formatter.error({
				message: `${heading}\nNothing was approved. Name the ids to approve, or pass --yes to approve all of them.`,
			})
			return EXIT_USAGE
		}
		process.stderr.write(`${heading}\n`)
		const reply = (await io.ask('Approve these? [y/N] ')).trim().toLowerCase()
		if (reply !== 'y' && reply !== 'yes') {
			ctx.formatter.print({ changed: [], text: 'Nothing was approved.' })
			return 0
		}
	}
	const answer = flags.answer ?? 'run'
	answerFolderEntries(
		options,
		answer,
		chosen.map((entry) => entry.approval),
	)
	ctx.formatter.print({
		changed: chosen.map((entry) => entryIdOf(entry.approval)),
		text: `${answer === 'run' ? 'Approved' : 'Turned off'} ${chosen.length}:\n${listing}\nA conversation started from now on follows this.`,
	})
	return 0
}

export const hooksCommand: CommandDef = {
	name: 'hooks',
	description: 'Say what runs by itself in a folder: hooks, where from, and whether they are on',
	passThrough: true,
	help: HELP,
	handler: async ({ ctx, rawArgs }) => {
		const flags = parseHooksFlags(rawArgs)
		if (flags.error) {
			ctx.formatter.error({ message: flags.error })
			return EXIT_USAGE
		}
		const resolved = resolveWorkingDirectory(flags.cwd)
		if ('error' in resolved) {
			ctx.formatter.error({ message: resolved.error })
			return EXIT_USAGE
		}
		const options = { ...commandConfigOptions(ctx), cwd: resolved.cwd }
		if (flags.answer) return answerHooks(flags, options, ctx)
		const report = await describeFolderHooks(options)
		if (flags.json) {
			process.stdout.write(`${JSON.stringify(report)}\n`)
			return 0
		}
		ctx.formatter.print({ ...report, text: renderHooksReport(report) })
		return 0
	},
}
