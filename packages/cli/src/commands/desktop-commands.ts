/**
 * The person's own commands and skills in a conversation of the desktop app. One registry lists
 * them and runs them, so a row the menu offers is the line that runs. It is the terminal's: the
 * same files, precedence, reserved names, and rules for the shell lines a command holds.
 */

import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import { InlineShellError, expandPluginRootText } from '@namzu/sdk'

import { redactSecrets } from '../agents-screen/redact.js'
import type { SkillsConfig } from '../config/schema.js'
import type { PermissionMode } from '../permissions/mode.js'
import { type SkillInfo, parseSkillMarkdown, skillStateFields } from '../skills/store.js'
import { loadTypedCommand } from '../skills/typed-command-load.js'
import type { AgentSession } from '../tui/agent.js'
import {
	type UserCommand,
	type UserCommandSource,
	discoverUserCommands,
	expandCommand,
	findUserCommand,
	skillAsCommand,
} from '../user-commands/store.js'

/** One row of the desktop app's `/` menu. */
export interface DesktopCommandRow {
	readonly name: string
	readonly description: string
	readonly source: UserCommandSource
	readonly argumentHint?: string
	/** `plugin:command`, which also names a command of a plugin in the common layout. */
	readonly alias?: string
	/** Why it cannot run; such a row is counted and not offered. */
	readonly problem?: string
}

const MAX_ROWS = 500
const DESCRIPTION_MAX = 500

export async function conversationCommands(options: {
	readonly cwd: string
	readonly skills?: SkillsConfig
	readonly pluginCommandDirs?: AgentSession['pluginCommandDirs']
	readonly pluginSkillDirs?: AgentSession['pluginSkillDirs']
}): Promise<UserCommand[]> {
	// The terminal's names, read when first asked: its module is large.
	const { hostCommandNames } = await import('../tui/slashCommands.js')
	const reserved = new Set(hostCommandNames())
	// A file under a built-in's name is not used: that line stays what the person wrote.
	const found = discoverUserCommands({
		cwd: options.cwd,
		...(options.skills ? { skills: options.skills } : {}),
		...(options.pluginCommandDirs ? { pluginCommandDirs: options.pluginCommandDirs } : {}),
		skillCommands: 'all',
	})
	// A command file of the same name shadows a plugin's skill, as it does any other.
	const taken = new Set(found.map((command) => command.name))
	const skills = pluginSkillCommands(options.pluginSkillDirs ?? [], options.skills).filter(
		(command) => !taken.has(command.name),
	)
	return [...found, ...skills]
		.filter((command) => !reserved.has(command.name))
		.sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * A plugin's skills that the person may call, named `<plugin>__<skill>` as the session names them
 * and under the same switches as any other skill.
 */
function pluginSkillCommands(
	dirs: NonNullable<AgentSession['pluginSkillDirs']>,
	config: SkillsConfig | undefined,
): UserCommand[] {
	return dirs.flatMap((source) => {
		const path = join(source.dir, 'SKILL.md')
		let parsed: ReturnType<typeof parseSkillMarkdown>
		try {
			parsed = parseSkillMarkdown(readFileSync(path, 'utf8'), path)
		} catch {
			// The session could not load it either, and says so.
			return []
		}
		if (parsed.invocation === 'model' || parsed.userInvocable === false) return []
		const found: SkillInfo = {
			name: parsed.name ?? basename(source.dir),
			description: parsed.description ?? '(no description)',
			path,
			source: 'user',
			tier: 'user',
			...(parsed.argumentHint ? { argumentHint: parsed.argumentHint } : {}),
			...(parsed.hooksSource !== undefined ? { hooksSource: parsed.hooksSource } : {}),
		}
		const name = `${source.plugin}__${found.name}`
		const overrides = config?.overrides ?? {}
		// Its own hooks guard it as when the model loads it, and its shell lines run as a plugin's.
		const command = skillAsCommand({
			...found,
			name,
			...skillStateFields(
				Object.hasOwn(overrides, name) ? overrides[name] : undefined,
				config?.disabled?.includes(name) === true,
				found,
			),
		})
		return [
			{
				...command,
				// As the session's own loading of the skill does.
				...(source.root !== undefined && command.template
					? { template: expandPluginRootText(command.template, source.root) }
					: {}),
				shellOrigin: 'plugin' as const,
				...(source.commonLayout ? { commonLayout: true as const } : {}),
			},
		]
	})
}

export function commandRows(commands: readonly UserCommand[]): DesktopCommandRow[] {
	return commands.slice(0, MAX_ROWS).map((command) => ({
		name: command.name,
		description: command.description.slice(0, DESCRIPTION_MAX),
		source: command.source,
		...(command.argumentHint
			? { argumentHint: command.argumentHint.slice(0, DESCRIPTION_MAX) }
			: {}),
		...(command.commonLayout && command.name.includes('__')
			? { alias: command.name.replace('__', ':') }
			: {}),
		...(command.problem ? { problem: command.problem.slice(0, DESCRIPTION_MAX) } : {}),
	}))
}

/** A reason inside one of the sentences below: one line, short, and nothing that closes its quotes. */
function quoted(reason: string): string {
	const line = reason.replace(/\s+/g, ' ').replace(/[“”]/g, '"').trim()
	return `“${line.length > 150 ? `${line.slice(0, 149)}…` : line}”`
}

/** Someone else's words, redacted before they are shortened. */
function because(reason: string): string {
	return quoted(redactSecrets(reason))
}

/**
 * Why a command's shell lines stopped its load, without the lines or what they printed: either can
 * hold a credential.
 */
function shellFailure(error: InlineShellError): string {
	const why = error.detail ? `: ${because(error.detail)}` : ''
	switch (error.reason) {
		case 'permission':
			return `one of its shell commands was not allowed${why}.`
		case 'stopped':
			return `a hook stopped it${why}.`
		case 'failed':
			return 'one of its shell commands failed. Run that command in a terminal to see why.'
		case 'interrupted':
			return 'one of its shell commands was interrupted.'
		default:
			return `${because(error.message)}.`
	}
}

/** What asking for a summary of the conversation came to. */
export interface CompactOutcome {
	readonly outcome: 'done' | 'nothing' | 'refused'
	readonly tokensBefore?: number
	readonly tokensAfter?: number
	/** Why a hook refused it, in the hook's own words. */
	readonly reason?: string
}

export interface TypedCommandRun {
	/** What the model reads after the typed line. */
	readonly commandText: string
	/** The skill's own hooks, attached for it; take them off if the message is never sent. */
	readonly hooks?: { readonly remove: () => void }
}

/**
 * `/init`, the one of the terminal's own commands the app offers: the line stays what was sent and
 * the model reads the terminal's words for writing AGENTS.md. The app sends it where there is none;
 * sent again, or delivered after the file came to be, the words say not to write over it.
 */
export async function initCommand(folder: string): Promise<TypedCommandRun> {
	const { initPrompt } = await import('../tui/slashCommands.js')
	const file = join(folder, 'AGENTS.md')
	return { commandText: initPrompt(existsSync(file) ? [file] : []) }
}

/**
 * Runs the command a submitted line names: its expansion hooks, the skill's own hooks and then
 * the shell lines its text holds, as in the terminal. Every refusal throws a sentence for the
 * person and leaves nothing sent.
 */
export async function runTypedCommand(options: {
	readonly line: string
	readonly commands: readonly UserCommand[]
	readonly session: Pick<AgentSession, 'skillShell' | 'skillHooks' | 'lifecycleHooks'>
	readonly mode: () => PermissionMode
	readonly signal: AbortSignal
}): Promise<TypedCommandRun> {
	const { session } = options
	const [, typed = '', rest = ''] = /^\/(\S*)([\s\S]*)$/.exec(options.line) ?? []
	const command = findUserCommand(options.commands, typed)
	const called = quoted(`/${typed}`)
	if (!command)
		throw new Error(`The command ${called} is no longer there. Send again to send it as a message.`)
	const args = rest.trim()
	const expanded = expandCommand(command, args)
	if (!expanded.ok)
		throw new Error(`The command ${called} cannot run: ${because(expanded.reason)}.`)
	if (!expanded.prompt.trim()) throw new Error(`The command ${called} has nothing in it.`)
	const shell = expanded.shell
	const skillShell = session.skillShell
	if (shell && !skillShell)
		throw new Error(`The command ${called} runs shell lines, which this conversation cannot run.`)

	const lifecycle = session.lifecycleHooks
	const skillHooks = session.skillHooks
	const carried =
		command.source === 'skill' && command.hooksSource !== undefined
			? {
					name: command.name,
					dirPath: dirname(command.path),
					hooksSource: command.hooksSource,
					...(command.shellOrigin ? { source: command.shellOrigin } : {}),
				}
			: undefined
	// A guard of the skill's that did not attach leaves its `allowed-tools` approving nothing.
	let guarded = carried === undefined
	const loaded = await loadTypedCommand({
		...(lifecycle
			? {
					expansion: () =>
						lifecycle.userPromptExpansion(
							{
								expansionType: 'slash_command',
								commandName: command.name,
								commandArgs: args,
								commandSource: command.source,
							},
							expanded.prompt,
						),
				}
			: {}),
		...(shell && skillShell
			? {
					...(carried && skillHooks
						? {
								attachHooks: () => {
									const used = skillHooks.use(carried)
									guarded = !used.withholdGrants
									return used
								},
							}
						: {}),
					expand: () =>
						skillShell.expand({
							text: expanded.prompt,
							name: shell.name,
							origin: shell.origin,
							invokedBy: 'user',
							...(shell.allowedTools && guarded ? { allowedTools: shell.allowedTools } : {}),
							...(shell.directory ? { directory: shell.directory } : {}),
							mode: options.mode,
							signal: options.signal,
						}),
				}
			: {}),
	})
	if (loaded.kind === 'blocked')
		throw new Error(`A hook stopped the command ${called}: ${because(loaded.reason)}.`)
	if (loaded.kind === 'failed') {
		options.signal.throwIfAborted()
		const { error } = loaded
		throw new Error(
			`The command ${called} did not load: ${
				error instanceof InlineShellError
					? shellFailure(error)
					: `${because(error instanceof Error ? error.message : String(error))}.`
			}`,
		)
	}
	const hooks = loaded.hooks ?? (carried && skillHooks ? skillHooks.use(carried) : undefined)
	const text = [
		`The person ran their command /${command.name}. Its instructions are below; carry them out.`,
		loaded.text ?? expanded.prompt,
		...(loaded.context ? [loaded.context] : []),
	].join('\n\n')
	return { commandText: text, ...(hooks ? { hooks } : {}) }
}
