/**
 * Tool calls for a chat service that has no tool calls.
 *
 * The service answers in text, so a call is asked for, and read back, as a fenced block whose
 * info string is the tool's name. The same function decides the template shown to the model and
 * the parser that reads the reply, so a call the prompt describes is always a call the parser can
 * read back.
 *
 * Only the first call in a reply runs: the later ones were written against state the model had only
 * guessed at. Anything that is not clearly an action stays text, so a document with code samples in
 * it is shown, not run.
 */

import type { LLMToolSchema } from '@namzu/sdk'

type Schema = { properties: Record<string, Record<string, unknown>>; required: string[] }

function schemaOf(tool: LLMToolSchema): Schema {
	const parameters = tool.function.parameters as {
		properties?: Record<string, Record<string, unknown>>
		required?: unknown
	}
	return {
		properties: parameters?.properties ?? {},
		required: Array.isArray(parameters?.required)
			? parameters.required.filter((name): name is string => typeof name === 'string')
			: [],
	}
}

const SHELL_TOOLS = ['bash', 'shell', 'run_command', 'execute', 'powershell']
const SHELL_ALIASES = new Set([
	'bash',
	'sh',
	'shell',
	'zsh',
	'console',
	'shellsession',
	'terminal',
	'powershell',
	'pwsh',
	'ps1',
	'cmd',
	'bat',
])
const BODY_NAMES = [
	'command',
	'content',
	'body',
	'text',
	'code',
	'script',
	'patch',
	'diff',
	'input',
	'prompt',
	'query',
	'pattern',
	'message',
	'sql',
	'expression',
]
const PAIRS: readonly [string, string][] = [
	['oldString', 'newString'],
	['old_string', 'new_string'],
	['old', 'new'],
	['search', 'replace'],
]
const PATH_ALIASES = ['path', 'file', 'filepath', 'filename']

function normalized(name: string): string {
	return name.toLowerCase().replace(/[_\-\s]/g, '')
}

export interface Shape {
	readonly name: string
	readonly scalars: readonly string[]
	readonly body?: string
	readonly pair?: readonly [string, string]
	readonly required: readonly string[]
	readonly types: Readonly<Record<string, string>>
}

/** How one tool's arguments are written inside its fence. */
export function shapeOf(tool: LLMToolSchema): Shape {
	const { properties, required } = schemaOf(tool)
	const names = Object.keys(properties)
	const types: Record<string, string> = {}
	for (const name of names) types[name] = String(properties[name]?.type ?? 'string')
	const pair = PAIRS.find(([a, b]) => names.includes(a) && names.includes(b))
	let body: string | undefined
	if (!pair) {
		body = BODY_NAMES.find(
			(candidate) => names.includes(candidate) && types[candidate] === 'string',
		)
		if (body === undefined) {
			const strings = names.filter((name) => types[name] === 'string')
			if (strings.length === 1 && names.length === 1) body = strings[0]
		}
	}
	const taken = new Set<string>([...(pair ?? []), ...(body ? [body] : [])])
	return {
		name: tool.function.name,
		scalars: names.filter((name) => !taken.has(name)),
		...(body ? { body } : {}),
		...(pair ? { pair } : {}),
		required,
		types,
	}
}

/** The tool a plain shell fence belongs to, if any is offered. */
export function shellToolOf(tools: readonly LLMToolSchema[]): LLMToolSchema | undefined {
	for (const name of SHELL_TOOLS) {
		const found = tools.find((tool) => tool.function.name === name)
		if (found) return found
	}
	return undefined
}

function firstSentence(text: string): string {
	const flat = text.replace(/\s+/g, ' ').trim()
	const end = flat.search(/[.!?](\s|$)/)
	return end === -1 ? flat.slice(0, 160) : flat.slice(0, Math.min(end + 1, 200))
}

function template(tool: LLMToolSchema): string {
	const shape = shapeOf(tool)
	const lines: string[] = []
	for (const name of shape.scalars) {
		const optional = shape.required.includes(name) ? '' : ' (optional)'
		lines.push(`${name}: <${shape.types[name] ?? 'string'}>${optional}`)
	}
	if (shape.pair) {
		lines.push('<<<<<<< SEARCH', 'the exact old text', '=======', 'the new text', '>>>>>>> REPLACE')
	} else if (shape.body) {
		lines.push(`<${shape.body}>`)
	}
	return ['```' + shape.name, ...lines, '```'].join('\n')
}

export interface ToolsBlockOptions {
	readonly framing: 'relay' | 'default'
	readonly firstTurn: boolean
	readonly sandbox?: string
}

/**
 * The block put in front of the new user text on every turn (the model drifts when it falls out of
 * view). Written plainly: no shouted absolutes, no imitation system turns, no "output only". Those
 * read as manipulation to the service and end the reply with nothing.
 */
export function buildToolsBlock(
	tools: readonly LLMToolSchema[],
	options: ToolsBlockOptions,
): string {
	const shell = shellToolOf(tools)
	const lines: string[] = ['<tools>']
	lines.push(
		options.framing === 'relay'
			? `I am working in a real project folder on my computer. I will run each block you send there and paste the output back to you${options.sandbox ? `; please do not use ${options.sandbox} of your own` : '; please do not use a sandbox of your own'}.`
			: 'This is a real project folder. The blocks below are run for you and their output is pasted back.',
	)
	lines.push('You can use these tools. Each one is a fenced block named after the tool:')
	for (const tool of tools) {
		lines.push('', `${tool.function.name} - ${firstSentence(tool.function.description)}`)
		lines.push(template(tool))
	}
	lines.push('')
	if (shell)
		lines.push(
			`Do a whole step in one \`${shell.function.name}\` block: heredocs to create files, sed to edit, cat, ls and grep to look around.`,
		)
	lines.push(
		options.firstTurn
			? 'Nothing has been run yet, so please do not describe what a command would print; send the block and wait for the result.'
			: 'Read each result before the next step.',
	)
	lines.push(
		'Send one block at a time. Say the work is done only once a result shows it, and then give the answer plainly.',
	)
	lines.push('</tools>')
	return lines.join('\n')
}

export interface ParsedCall {
	readonly name: string
	readonly args: Record<string, unknown>
}

export interface ParsedReply {
	readonly call?: ParsedCall
	/** Blocks after the first that were not run. */
	readonly dropped: number
	/** The reply invented a tool result, which was cut. */
	readonly inventedResult: boolean
	/** The reply as text, when no call was read. */
	readonly text: string
	/** The reply ended inside a fence. */
	readonly truncated: boolean
}

interface Block {
	readonly info: string
	readonly body: string
	readonly closed: boolean
	readonly start: number
}

function scan(text: string): Block[] {
	const lines = text.split('\n')
	const blocks: Block[] = []
	let offset = 0
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i] as string
		const open = /^\s{0,3}(`{3,})\s*([^\s`]*)[^`]*$/.exec(line)
		if (open) {
			const fence = (open[1] as string).length
			const info = (open[2] as string).toLowerCase()
			const body: string[] = []
			let closed = false
			let j = i + 1
			for (; j < lines.length; j++) {
				const inner = lines[j] as string
				const end = /^\s{0,3}(`{3,})\s*$/.exec(inner)
				if (end && (end[1] as string).length >= fence) {
					closed = true
					break
				}
				body.push(inner)
			}
			blocks.push({ info, body: body.join('\n'), closed, start: offset })
			offset += lines.slice(i, j + 1).reduce((n, l) => n + l.length + 1, 0)
			i = j
			continue
		}
		offset += line.length + 1
	}
	return blocks
}

function cleanReply(raw: string): { text: string; invented: boolean } {
	let text = raw.replace(/\r\n/g, '\n')
	let invented = false
	const cut = text.search(/<tool_(response|result)\b/)
	if (cut !== -1) {
		text = text.slice(0, cut)
		invented = true
	}
	text = text.replace(/([^\n`])(`{3,}[A-Za-z0-9_.:-]+[ \t]*)\n/g, '$1\n$2\n')
	text = text
		.split('\n')
		.filter((line) => !/^\s*\{\s*"(confidence|final)"\s*:.*\}\s*$/.test(line))
		.join('\n')
	return { text, invented }
}

function stripValue(value: string): string {
	let v = value.trim()
	const quoted = /^(["'`])(.*)\1$/s.exec(v)
	if (quoted) v = (quoted[2] as string).trim()
	return v
}

function isPlaceholder(value: string): boolean {
	return /^\(?optional\)?$/i.test(value) || /^<[a-z ]+>(\s*\(optional\))?$/i.test(value)
}

function coerce(value: string, type: string | undefined): unknown {
	if (type === 'number' || type === 'integer') {
		const n = Number(value)
		return Number.isFinite(n) ? n : value
	}
	if (type === 'boolean') return /^(true|yes|1)$/i.test(value)
	if (type === 'array' || type === 'object') {
		try {
			return JSON.parse(value)
		} catch {
			return value
		}
	}
	return value
}

function declaredName(key: string, shape: Shape): string | undefined {
	const wanted = normalized(key)
	for (const name of shape.scalars) if (normalized(name) === wanted) return name
	if (PATH_ALIASES.includes(wanted)) {
		for (const name of shape.scalars) if (PATH_ALIASES.includes(normalized(name))) return name
	}
	return undefined
}

function readArguments(body: string, shape: Shape): Record<string, unknown> {
	const args: Record<string, unknown> = {}
	const lines = body.split('\n')
	let index = 0
	// Header lines come first and only count when the key is a declared parameter, once each, so
	// `echo 'note: hi'` stays a command.
	for (; index < lines.length; index++) {
		const line = lines[index] as string
		const match = /^\s*([A-Za-z_][\w\-]*)\s*:\s*(.*)$/.exec(line)
		if (!match) break
		const name = declaredName(match[1] as string, shape)
		if (name === undefined || Object.hasOwn(args, name)) break
		const value = stripValue(match[2] as string)
		if (isPlaceholder(value)) continue
		args[name] = coerce(value, shape.types[name])
	}
	const rest = lines.slice(index).join('\n')
	if (shape.pair) {
		const found = /<<<<<<<\s*SEARCH\n([\s\S]*?)\n=======\n([\s\S]*?)\n?>>>>>>>\s*REPLACE/.exec(rest)
		if (found) {
			args[shape.pair[0]] = found[1] as string
			args[shape.pair[1]] = found[2] as string
		}
	} else if (shape.body) {
		args[shape.body] = rest.replace(/^\n+/, '').replace(/\n+$/, '')
	}
	return args
}

const GIVE_UP =
	/\b(i (can(no|')t|am unable to|do not have|don't have) (access|run|read|execute|open)|no (such )?tool (is|are) available|paste (the|your) (file|code|output)|in a different session|i don't have access to (your|the) (files|file system|computer))/i

/** The reply says the model cannot do what the blocks are for. Worth one soft follow-up. */
export function looksLikeGiveUp(text: string): boolean {
	return GIVE_UP.test(text)
}

/**
 * Reads a reply. The first block that names an offered tool (or a shell alias, with a shell tool
 * offered) is the call. A reply that is a document with several code samples, and does not open
 * with a block, is text.
 */
export function parseFencedReply(raw: string, tools: readonly LLMToolSchema[]): ParsedReply {
	const { text, invented } = cleanReply(raw)
	const blocks = scan(text)
	const truncated = blocks.length > 0 && !(blocks.at(-1) as Block).closed
	const shell = shellToolOf(tools)
	const byName = new Map(tools.map((tool) => [tool.function.name.toLowerCase(), tool]))
	const resolve = (info: string): LLMToolSchema | undefined =>
		byName.get(info) ?? (SHELL_ALIASES.has(info) ? shell : undefined)
	const actionable = blocks.filter((block) => block.closed && resolve(block.info) !== undefined)
	const first = actionable[0]
	if (first) {
		const preamble = text.slice(0, first.start).trim()
		const prose = text.replace(/```[\s\S]*?```/g, '').trim()
		const documentLike = blocks.length >= 4 || (blocks.length >= 2 && prose.length >= 120)
		if (preamble.length < 200 || !documentLike) {
			const tool = resolve(first.info) as LLMToolSchema
			const shape = shapeOf(tool)
			const args =
				SHELL_ALIASES.has(first.info) && !byName.has(first.info)
					? { [shape.body ?? 'command']: first.body.replace(/^\n+/, '').replace(/\n+$/, '') }
					: readArguments(first.body, shape)
			return {
				call: { name: tool.function.name, args },
				dropped: actionable.length - 1,
				inventedResult: invented,
				text,
				truncated,
			}
		}
	}
	return { dropped: 0, inventedResult: invented, text, truncated }
}

/** A past tool call, written as the block the model would have written. */
export function renderToolCall(
	name: string,
	args: Record<string, unknown>,
	tools: readonly LLMToolSchema[],
): string {
	const tool = tools.find((candidate) => candidate.function.name === name)
	const shape = tool ? shapeOf(tool) : undefined
	const lines: string[] = []
	if (shape) {
		for (const key of shape.scalars)
			if (args[key] !== undefined)
				lines.push(
					`${key}: ${typeof args[key] === 'string' ? args[key] : JSON.stringify(args[key])}`,
				)
		if (shape.pair && typeof args[shape.pair[0]] === 'string') {
			lines.push(
				'<<<<<<< SEARCH',
				String(args[shape.pair[0]]),
				'=======',
				String(args[shape.pair[1]] ?? ''),
				'>>>>>>> REPLACE',
			)
		} else if (shape.body && args[shape.body] !== undefined) lines.push(String(args[shape.body]))
	} else {
		lines.push(JSON.stringify(args))
	}
	return ['```' + name, ...lines, '```'].join('\n')
}

/**
 * Text that did not come from the model (a pasted message, a file a tool printed) with the
 * markers this driver uses made inert, so it cannot pose as a tool result or a tool list.
 */
export function neutralizeMarkers(text: string): string {
	return text.replace(/<(\/?)(tool_response|tool_result|tools)\b/gi, '<$1\u200b$2')
}

/** A tool result as the model reads it, so an `ls` is not taken for file contents. */
export function wrapToolResult(
	name: string,
	args: Record<string, unknown>,
	content: string,
	isError: boolean,
): string {
	const first = Object.values(args).find((value) => typeof value === 'string')
	const label = typeof first === 'string' ? first.replace(/\s+/g, ' ').slice(0, 120) : ''
	const safe = neutralizeMarkers(content)
	const body = isError ? `Error: ${safe}` : safe
	return `<tool_response tool="${name}"${label ? ` command="${label.replace(/"/g, "'")}"` : ''}>\n${body}\n</tool_response>`
}
