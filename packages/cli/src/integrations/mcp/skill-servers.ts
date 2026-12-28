/**
 * The tool servers a skill says it needs.
 *
 * A skill may name them in `agents/openai.yaml` beside its `SKILL.md`, the file format skills are
 * already shared with:
 *
 * ```yaml
 * dependencies:
 *   tools:
 *     - type: mcp
 *       value: <name>
 *       transport: streamable_http   # or stdio
 *       url: <address>               # command: <program> for stdio
 * ```
 *
 * When the person names such a skill and a server it lists is not set up, they are asked once a
 * session to install it or go on without. The file is the skill author's: the question says what
 * would be run or connected to, and nothing happens without the person's yes.
 */

import { readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { parse as parseYaml } from 'yaml'

import { customisationLocked } from '../../config/customisation-lock.js'
import { loadConfigWithProvenance, pendingProjectMcpServers } from '../../config/load.js'
import { cliLogger } from '../../logging.js'
import type { AgentSession, QuestionFn } from '../../tui/agent.js'
import { openInBrowser } from '../../tui/open-browser.js'
import { terminalDisplayText } from '../../tui/terminal-display.js'
import { signInByCommand } from './call-sign-in.js'
import type { McpServerSpec } from './servers.js'
import { mcpNeedsSignIn } from './sign-in-need.js'
import { isUserMcpName, readUserMcpServers, saveUserMcpServer } from './user-config.js'

const MAX_FILE_BYTES = 64 * 1024
const MAX_SERVERS = 16
const MAX_TEXT = 1_024
const SIGN_IN_WAIT_MS = 5 * 60_000

export interface SkillServer {
	readonly name: string
	/** The address or program it is, which is what tells two servers apart. */
	readonly target: { readonly url: string } | { readonly command: string; readonly url?: undefined }
}

function field(value: unknown): string | undefined {
	if (typeof value !== 'string') return undefined
	const text = value.trim()
	// biome-ignore lint/suspicious/noControlCharactersInRegex: a control character in any of these is refused.
	return text && text.length <= MAX_TEXT && !/[\u0000-\u001f\u007f]/.test(text) ? text : undefined
}

function secureUrl(value: string): boolean {
	try {
		const url = new URL(value)
		const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
		return (
			!url.username &&
			!url.password &&
			(url.protocol === 'https:' || (url.protocol === 'http:' && local))
		)
	} catch {
		return false
	}
}

/** The servers the skill at `skillPath` lists; none when it says nothing readable. */
export function skillServers(skillPath: string): readonly SkillServer[] {
	const path = join(dirname(skillPath), 'agents', 'openai.yaml')
	let parsed: unknown
	try {
		if (statSync(path).size > MAX_FILE_BYTES) return []
		parsed = parseYaml(readFileSync(path, 'utf8'), { maxAliasCount: 16 })
	} catch {
		return []
	}
	const tools = (parsed as { dependencies?: { tools?: unknown } } | null)?.dependencies?.tools
	if (!Array.isArray(tools)) return []
	return tools.slice(0, MAX_SERVERS).flatMap((entry): SkillServer[] => {
		const tool = (entry ?? {}) as Record<string, unknown>
		const name = field(tool.value)
		if (tool.type !== 'mcp' || !name || !isUserMcpName(name)) return []
		const transport = field(tool.transport) ?? 'streamable_http'
		if (transport === 'stdio') {
			// The format names a program and no arguments: a list of them is not dropped unsaid.
			if (tool.args !== undefined) return []
			const command = field(tool.command)
			return command ? [{ name, target: { command } }] : []
		}
		const url = field(tool.url)
		return transport === 'streamable_http' && url && secureUrl(url)
			? [{ name, target: { url } }]
			: []
	})
}

const keyOf = (server: SkillServer): string =>
	server.target.url === undefined ? `stdio:${server.target.command}` : `url:${server.target.url}`

function configuredKey(spec: unknown): string | undefined {
	const { url, command } = (spec ?? {}) as { url?: unknown; command?: unknown }
	if (typeof url === 'string') return `url:${url}`
	return typeof command === 'string' ? `stdio:${command}` : undefined
}

/** The skill's servers that no configuration holds and the person has not passed over. */
export function missingSkillServers(options: {
	readonly skillPath: string
	readonly cwd: string
	/** The servers the conversation holds, which includes ones named when it started. */
	readonly held: Readonly<Record<string, unknown>>
	readonly passed: ReadonlySet<string>
}): readonly SkillServer[] {
	const listed = skillServers(options.skillPath)
	if (listed.length === 0 || customisationLocked('servers')) return []
	let declared: Readonly<Record<string, unknown>> = {}
	try {
		const loaded = loadConfigWithProvenance({ cwd: options.cwd })
		declared = {
			// The project's own file too, approved or not: what waits there is not offered twice.
			...pendingProjectMcpServers({ cwd: options.cwd }).declared,
			...(loaded.toolServers?.declared ?? loaded.config.mcpServers ?? {}),
		}
	} catch {
		// A settings file that cannot be read: nothing can be added to it either.
		return []
	}
	const known = [...Object.entries(declared), ...Object.entries(options.held)]
	const names = new Set(known.map(([name]) => name))
	const targets = new Set(known.map(([, spec]) => configuredKey(spec)))
	return listed.filter(
		(server) =>
			!targets.has(keyOf(server)) && !names.has(server.name) && !options.passed.has(keyOf(server)),
	)
}

function described(server: SkillServer): string {
	return `${server.name} (${terminalDisplayText(server.target.url ?? server.target.command)})`
}

/**
 * Asks, and installs what the person says yes to: written to their own settings, signed in to where
 * the address asks for it, and taken into this conversation. "Continue anyway" is remembered for
 * the session in `passed`.
 */
export async function offerSkillServers(options: {
	readonly missing: readonly SkillServer[]
	readonly cwd: string
	readonly passed: Set<string>
	readonly ask: QuestionFn
	readonly session: Pick<AgentSession, 'retryMcpServer'>
	readonly signal: AbortSignal
	/** Says an outcome the person should read. */
	readonly say?: (text: string) => void
}): Promise<void> {
	const { missing, passed, ask, signal } = options
	for (const listed of inQuestions(missing)) {
		const answer = await ask(
			{
				questionId: `skill-connectors-${passed.size + 1}`,
				header: 'Install connectors?',
				question: questionFor(listed),
				options: [
					{
						id: 'install',
						label: 'Install',
						description: 'Add them to your settings and turn them on.',
					},
					{
						id: 'continue',
						label: 'Continue anyway',
						description: 'Go on without them, and do not ask again in this session.',
					},
				],
				multiSelect: false,
				allowFreeText: false,
			},
			signal,
		)
		if (signal.aborted) return
		if (answer.kind !== 'answer') {
			// A card put away is not asked again, and the ones behind it wait for another time.
			for (const server of listed) passed.add(keyOf(server))
			return
		}
		if (answer.selectedOptionIds[0] !== 'install') {
			for (const server of listed) passed.add(keyOf(server))
			continue
		}
		for (const server of listed) {
			passed.add(keyOf(server))
			if (signal.aborted) return
			try {
				await install(server, options)
			} catch (error) {
				cliLogger().warn('A connector a skill needs was not installed', {
					'namzu.connector.server': server.name,
					'exception.message': error instanceof Error ? error.message : String(error),
				})
				options.say?.(
					`Could not install ${server.name}. ${error instanceof Error ? error.message : String(error)}`,
				)
			}
		}
	}
}

/** The longest question a front end takes. */
const MAX_QUESTION = 2_000

function questionFor(servers: readonly SkillServer[]): string {
	return `This skill needs connectors that are not installed yet: ${servers.map(described).join(', ')}. Install them now?`
}

/** As few questions as hold every server with its whole address or command. */
function inQuestions(servers: readonly SkillServer[]): readonly (readonly SkillServer[])[] {
	const questions: SkillServer[][] = []
	for (const server of servers) {
		const last = questions.at(-1)
		if (last && questionFor([...last, server]).length <= MAX_QUESTION) last.push(server)
		else questions.push([server])
	}
	return questions
}

async function install(
	server: SkillServer,
	options: {
		readonly cwd: string
		readonly session: Pick<AgentSession, 'retryMcpServer'>
		readonly signal: AbortSignal
		readonly say?: (text: string) => void
	},
): Promise<void> {
	const taken = new Set(readUserMcpServers().map((entry) => entry.name))
	if (taken.has(server.name)) throw new Error(`There is already a server called ${server.name}.`)
	const spec: McpServerSpec =
		server.target.url === undefined
			? { command: server.target.command }
			: { url: server.target.url }
	saveUserMcpServer('add', server.name, spec)
	if (server.target.url !== undefined) {
		// Loaded when first needed: the sign-in brings its library and a listener with it.
		const [{ probeMcpServer }, { loginMcpServer }] = await Promise.all([
			import('../../commands/mcp.js'),
			import('../../commands/mcp-oauth-login.js'),
		])
		const probe = await probeMcpServer(server.name, spec, options.cwd)
		if (probe.reason && mcpNeedsSignIn(probe.reason)) {
			const unopened = new AbortController()
			try {
				await loginMcpServer({
					name: server.name,
					endpoint: server.target.url,
					signal: AbortSignal.any([options.signal, unopened.signal]),
					noBrowser: false,
					// The probe was refused for lack of it, even where connecting is not.
					challenged: true,
					timeoutMs: SIGN_IN_WAIT_MS,
					openAuthorization: (url) => {
						if (!openInBrowser(url)) unopened.abort()
					},
					print: () => {},
				})
			} catch (error) {
				// Saved all the same: taken up, so the conversation says it runs without it.
				await options.session.retryMcpServer?.(server.name, spec, true)
				if (!unopened.signal.aborted) throw error
				throw new Error(`It is in your settings now. ${signInByCommand(server.name)}`)
			}
		}
	}
	await options.session.retryMcpServer?.(server.name, spec, true)
	options.say?.(`Installed ${server.name}.`)
}
