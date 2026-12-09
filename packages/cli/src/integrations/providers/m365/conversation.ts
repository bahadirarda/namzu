/**
 * Conversations with a service that keeps its own.
 *
 * The service threads turns by a `ConversationId` the client invents, and it keeps the context:
 * only new messages are sent, because resending history confuses it and spends allowance. Namzu's
 * kernel is stateless per call (a request carries the whole history, and the provider may be built
 * again for each turn), so what was already sent lives in a module-level table, keyed by what the
 * conversation starts with and the account.
 *
 * A request whose earlier history matches what was sent continues the conversation and sends only
 * what is new. One that does not (compaction, an edited history, a restart) starts a new
 * conversation and sends everything once. A conversation also starts anew before the service's own
 * limit of 600 user messages.
 */

import { createHash, randomUUID } from 'node:crypto'

import type { LLMToolSchema, Message, ToolMessage } from '@namzu/sdk'

import { neutralizeMarkers, renderToolCall, wrapToolResult } from './tools.js'

/** A new conversation starts here, before the service's own limit of 600 messages. */
export const M365_ROLLOVER_TURNS = 550

/** How many of the newest messages carry into a fresh conversation. */
export const M365_ROLLOVER_KEEP = 40

/** One turn is never longer than this many UTF-8 bytes: a very long opening message is not kept. */
export const M365_MAX_TURN_BYTES = 400_000

export interface ConversationState {
	readonly conversationId: string
	readonly sessionId: string
	/** Non-system messages covered by `prefixHash`; the reply to the last one is not hashed. */
	baseCount: number
	prefixHash: string
	turns: number
	/** The conversation has had an empty ("disengaged") reply, so it is started again with fewer tools. */
	lean: boolean
	readonly startedAt: number
}

const table = new Map<string, ConversationState>()

/** Tests only. */
export function resetConversationsForTest(): void {
	table.clear()
	notes.clear()
}

function toolResultText(message: ToolMessage): string {
	if (typeof message.content === 'string') return message.content
	return message.content
		.map((block) => (block.type === 'text' ? block.text : `[${block.type}]`))
		.join('\n')
}

function digest(message: Message): string {
	if (message.role === 'tool') return `tool:${message.toolCallId}:${toolResultText(message)}`
	if (message.role === 'assistant') {
		const calls = (message.toolCalls ?? [])
			.map((call) => `${call.function.name}(${call.function.arguments})`)
			.join(';')
		return `assistant:${message.content ?? ''}:${calls}`
	}
	return `${message.role}:${typeof message.content === 'string' ? message.content : ''}`
}

function hashOf(messages: readonly Message[]): string {
	const hash = createHash('sha256')
	for (const message of messages) hash.update(digest(message)).update('\u0000')
	return hash.digest('hex')
}

function keyOf(messages: readonly Message[], account: string): string {
	const first = messages.find((message) => message.role !== 'system')
	return createHash('sha256')
		.update(first ? digest(first) : '')
		.update('\u0000')
		.update(account)
		.digest('hex')
}

export interface Plan {
	readonly state: ConversationState
	readonly isNew: boolean
	readonly isStartOfSession: boolean
	/** Messages to put in this turn's prompt, system messages excluded. */
	readonly send: readonly Message[]
	/** The system text, only on a conversation's first turn. */
	readonly system: string | undefined
	readonly key: string
	readonly nonSystem: readonly Message[]
	/** The last conversation had an empty reply: offer fewer tools in this one. */
	readonly lean: boolean
}

function systemText(messages: readonly Message[]): string {
	return messages
		.filter((message) => message.role === 'system')
		.map((message) => (typeof message.content === 'string' ? message.content : ''))
		.filter((text) => text !== '')
		.join('\n\n')
}

/** The window carried into a fresh conversation: it starts at a user message near the end. */
export function rolloverWindow(messages: readonly Message[]): readonly Message[] {
	for (let i = Math.max(0, messages.length - M365_ROLLOVER_KEEP); i < messages.length; i++) {
		if (messages[i]?.role === 'user') return messages.slice(i)
	}
	return messages.slice(-1)
}

/**
 * Decide what this request sends. Does not change the table: {@link commitTurn} does, after the
 * turn succeeded, so a failed attempt leaves the conversation as it was.
 */
export function planTurn(
	messages: readonly Message[],
	account: string,
	now: number,
	options: { readonly forceNew?: boolean } = {},
): Plan {
	const nonSystem = messages.filter((message) => message.role !== 'system')
	const key = keyOf(messages, account)
	const known = table.get(key)
	const matches =
		known !== undefined &&
		!options.forceNew &&
		!known.lean &&
		known.turns < M365_ROLLOVER_TURNS &&
		nonSystem.length > known.baseCount &&
		nonSystem[known.baseCount]?.role === 'assistant' &&
		hashOf(nonSystem.slice(0, known.baseCount)) === known.prefixHash
	if (matches && known) {
		return {
			state: known,
			isNew: false,
			isStartOfSession: false,
			send: nonSystem.slice(known.baseCount + 1),
			system: undefined,
			key,
			nonSystem,
			lean: false,
		}
	}
	const rolling = known !== undefined && known.turns >= M365_ROLLOVER_TURNS && !options.forceNew
	const fresh: ConversationState = {
		conversationId: randomUUID(),
		sessionId: randomUUID(),
		baseCount: 0,
		prefixHash: '',
		turns: 0,
		lean: false,
		startedAt: now,
	}
	return {
		state: fresh,
		isNew: true,
		isStartOfSession: true,
		send: rolling ? rolloverWindow(nonSystem) : nonSystem,
		system: systemText(messages),
		key,
		nonSystem,
		lean: known?.lean === true,
	}
}

/** Record a finished turn: what was covered, and one more counted message. */
export function commitTurn(plan: Plan, serverCount: number | undefined, extraTurns = 0): void {
	const turns = Math.max(plan.state.turns + 1 + extraTurns, serverCount ?? 0)
	table.set(plan.key, {
		...plan.state,
		baseCount: plan.nonSystem.length,
		prefixHash: hashOf(plan.nonSystem),
		turns,
	})
}

/** Mark a conversation so that its next request starts a new one with fewer tools. */
export function markLean(key: string): void {
	const known = table.get(key)
	if (known) table.set(key, { ...known, lean: true })
	else
		table.set(key, {
			conversationId: randomUUID(),
			sessionId: randomUUID(),
			baseCount: 0,
			prefixHash: '',
			turns: 0,
			lean: true,
			startedAt: 0,
		})
}

/** Whether a conversation was marked lean. */
export function isLean(key: string): boolean {
	return table.get(key)?.lean === true
}

/** The count of counted messages in a conversation, for the limits readout. */
export function turnsIn(key: string): number {
	return table.get(key)?.turns ?? 0
}

interface RenderContext {
	readonly tools: readonly LLMToolSchema[]
	/** Every message of the request, to find the call a result answers. */
	readonly all: readonly Message[]
}

function callOf(
	id: string,
	all: readonly Message[],
): { name: string; args: Record<string, unknown> } | undefined {
	for (const message of all) {
		if (message.role !== 'assistant') continue
		for (const call of message.toolCalls ?? []) {
			if (call.id !== id) continue
			try {
				const parsed: unknown = JSON.parse(call.function.arguments)
				return {
					name: call.function.name,
					args:
						typeof parsed === 'object' && parsed !== null
							? (parsed as Record<string, unknown>)
							: {},
				}
			} catch {
				return { name: call.function.name, args: {} }
			}
		}
	}
	return undefined
}

/** A message as text for the prompt. Replayed calls are shown as the block the model would have written. */
export function renderMessage(message: Message, context: RenderContext): string {
	if (message.role === 'tool') {
		const call = callOf(message.toolCallId, context.all)
		return wrapToolResult(
			call?.name ?? 'tool',
			call?.args ?? {},
			toolResultText(message),
			message.isError === true,
		)
	}
	if (message.role === 'assistant') {
		const parts: string[] = []
		if (message.content) parts.push(neutralizeMarkers(message.content))
		for (const call of message.toolCalls ?? []) {
			let args: Record<string, unknown> = {}
			try {
				const parsed: unknown = JSON.parse(call.function.arguments)
				if (typeof parsed === 'object' && parsed !== null) args = parsed as Record<string, unknown>
			} catch {
				// keep empty arguments
			}
			parts.push(renderToolCall(call.function.name, args, context.tools))
		}
		return `Assistant:\n${parts.join('\n')}`
	}
	return typeof message.content === 'string' ? neutralizeMarkers(message.content) : ''
}

/** Split text into pieces of at most `maxBytes` UTF-8 bytes, on line breaks where possible. */
export function chunkText(text: string, maxBytes: number = M365_MAX_TURN_BYTES): string[] {
	if (Buffer.byteLength(text, 'utf8') <= maxBytes) return [text]
	const chunks: string[] = []
	let current = ''
	let size = 0
	for (const line of text.split('\n')) {
		let rest = `${line}\n`
		// A line over the limit is cut by characters; three bytes per UTF-16 unit is the worst case.
		const piece = Math.max(1, Math.floor(maxBytes / 3))
		while (Buffer.byteLength(rest, 'utf8') > maxBytes) {
			if (current) {
				chunks.push(current)
				current = ''
				size = 0
			}
			chunks.push(rest.slice(0, piece))
			rest = rest.slice(piece)
		}
		const bytes = Buffer.byteLength(rest, 'utf8')
		if (size + bytes > maxBytes) {
			chunks.push(current)
			current = ''
			size = 0
		}
		current += rest
		size += bytes
	}
	if (current) chunks.push(current)
	return chunks
}

/** The next request starts a new conversation with the newest window (the service said this one is too long). */
export function markRollover(key: string): void {
	const known = table.get(key)
	if (known) table.set(key, { ...known, turns: M365_ROLLOVER_TURNS })
}

const notes = new Map<string, string[]>()

/** A line to put ahead of the next turn's messages. */
export function pushNote(key: string, text: string): void {
	notes.set(key, [...(notes.get(key) ?? []), text])
}

export function takeNotes(key: string): string[] {
	const taken = notes.get(key) ?? []
	notes.delete(key)
	return taken
}
