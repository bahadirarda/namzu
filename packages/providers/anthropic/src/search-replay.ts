import { createHash } from 'node:crypto'
import type { ChatCompletionParams, ProviderRoute } from '@namzu/sdk'

type Block = Record<string, unknown>
type Assistant = Extract<ChatCompletionParams['messages'][number], { role: 'assistant' }>
const digest = (blocks: Block[]) =>
	createHash('sha256').update(JSON.stringify(blocks)).digest('hex')

/** Complete server-search blocks must round-trip, including encrypted results and citations. */
export function searchReplay(blocks: Block[], route: ProviderRoute, text: string) {
	return {
		kind: 'namzu-anthropic-search',
		version: 1,
		blocks,
		route,
		text,
		digest: digest(blocks),
	}
}
export function restoreSearch(msg: Assistant, route: ProviderRoute): Block[] | undefined {
	const source = msg.source
	if (
		!source ||
		source.type !== 'model' ||
		source.providerId !== route.providerId ||
		source.model !== route.model ||
		source.chainIndex !== route.chainIndex
	)
		return
	const state = source.replayState as ReturnType<typeof searchReplay> | undefined
	if (
		!state ||
		state.kind !== 'namzu-anthropic-search' ||
		state.version !== 1 ||
		JSON.stringify(state.route) !== JSON.stringify(route) ||
		!Array.isArray(state.blocks) ||
		state.blocks.some((b) => !b || typeof b !== 'object') ||
		state.digest !== digest(state.blocks) ||
		// A reply that wrote no text is recorded as '' here and as null in the history.
		state.text !== (msg.content ?? '')
	)
		return
	const calls = state.blocks.filter((b) => b.type === 'tool_use')
	if (calls.length !== (msg.toolCalls?.length ?? 0)) return
	try {
		if (
			calls.some((b, i) => {
				const call = msg.toolCalls?.[i]
				if (!call) return true
				return (
					b.id !== call.id ||
					b.name !== call.function.name ||
					JSON.stringify(b.input) !== JSON.stringify(JSON.parse(call.function.arguments))
				)
			})
		)
			return
	} catch {
		return
	}
	const thinking = state.blocks.filter(
		(b) => b.type === 'thinking' || b.type === 'redacted_thinking',
	)
	if (
		thinking.length !== (msg.reasoning?.length ?? 0) ||
		thinking.some((b, i) => {
			const r = msg.reasoning?.[i]
			if (!r) return true
			return (
				b.type !== r.type ||
				(b.type === 'thinking'
					? // The history holds no text for thinking whose text the service left out.
						b.thinking !== (r.text ?? '') || b.signature !== r.signature
					: b.data !== r.encrypted)
			)
		})
	)
		return
	const restored = structuredClone(state.blocks)
	// Thinking whose text the service left out is not sent back, with or without a search.
	return restored.some((b) => b.type === 'thinking' && !b.thinking)
		? restored.filter((b) => b.type !== 'thinking' && b.type !== 'redacted_thinking')
		: restored
}

/** A message as it goes on the wire, read only as far as pairing searches needs. */
interface Wire {
	role: 'user' | 'assistant'
	content: unknown
}

const listOf = (message: Wire): Block[] =>
	Array.isArray(message.content) ? (message.content as Block[]) : []

const resultsOf = (message: Wire): Block[] =>
	message.role === 'user' ? listOf(message).filter((b) => b.type === 'tool_result') : []

const resultIds = (blocks: Block[]) =>
	new Set(blocks.filter((b) => b.type === 'web_search_tool_result').map((b) => b.tool_use_id))

/** A result of tool references takes nothing else beside them. */
const takesText = (result: Block) =>
	!Array.isArray(result.content) ||
	!(result.content as Block[]).some((b) => b.type === 'tool_reference')

function withText(result: Block, text: string): Block {
	const content = result.content
	return {
		...result,
		content: Array.isArray(content)
			? [...content, { type: 'text', text }]
			: content
				? `${String(content)}\n\n${text}`
				: text,
	}
}

/**
 * A reply without one of its search results: the citations that point into it go
 * with it.
 */
function withoutResults(blocks: Block[], gone: Block[]): Block[] {
	const urls = new Set(
		gone.flatMap((b) =>
			Array.isArray(b.content) ? (b.content as Block[]).map((hit) => hit.url) : [],
		),
	)
	return blocks
		.filter((b) => !gone.includes(b))
		.map((b) => {
			if (!Array.isArray(b.citations)) return b
			const { citations, ...rest } = b
			const kept = (citations as Block[]).filter((c) => !urls.has(c.url))
			return kept.length > 0 ? { ...rest, citations: kept } : rest
		})
}

/**
 * Keep each server search and its result together in one request.
 *
 * A search asked for beside a client tool call is not run in that reply. It goes
 * back unanswered, followed by a user message that holds the tool results and
 * nothing else, and the next reply opens with its result. So what of ours would
 * follow those tool results (`notes`) goes into the last of them; where the
 * message that follows is not ours to move, or the request cannot run the search
 * and no later reply holds its result, the unanswered call is left out. A result
 * whose call is not in the request is left out too.
 *
 * @param notes our own text per message: a runtime note's content, or what a
 * results message says beside its results.
 * @param volatile the messages this request alone carries; a message that takes
 * in text from one of them is added.
 */
export function pairServerSearches<M extends Wire>(
	messages: M[],
	notes: ReadonlyMap<M, string>,
	volatile: Set<M>,
	canSearch: boolean,
): M[] {
	const out = [...messages]
	const asked = new Set<unknown>()
	for (let i = 0; i < out.length; i++) {
		const message = out[i] as M
		if (message.role !== 'assistant') continue
		let blocks = listOf(message)
		if (!blocks.some((b) => b.type === 'server_tool_use' || b.type === 'web_search_tool_result'))
			continue
		const orphans: Block[] = []
		const here = new Set<unknown>()
		for (const block of blocks) {
			if (block.type === 'server_tool_use') here.add(block.id)
			else if (
				block.type === 'web_search_tool_result' &&
				!here.has(block.tool_use_id) &&
				!asked.has(block.tool_use_id)
			)
				orphans.push(block)
		}
		if (orphans.length > 0) blocks = withoutResults(blocks, orphans)

		const answered = resultIds(blocks)
		const open = blocks.filter((b) => b.type === 'server_tool_use' && !answered.has(b.id))
		let dropped: Block[] = []
		if (open.length > 0) {
			let end = i + 1
			while (end < out.length && out[end]?.role !== 'assistant') end++
			const between = out.slice(i + 1, end)
			const next = out[end]
			const results = between.flatMap(resultsOf)
			const ours = between.every((m) => resultsOf(m).length > 0 || notes.has(m))
			const later = next ? resultIds(listOf(next)) : undefined
			const runs = open.filter(
				(call) => results.length > 0 && ours && (later ? later.has(call.id) : canSearch),
			)
			const text = between
				.map((m) => notes.get(m))
				.filter(Boolean)
				.join('\n\n')
			let carrier = results.length - 1
			while (carrier >= 0 && !takesText(results[carrier] as Block)) carrier--
			const sendable = runs.length > 0 && (!text || carrier >= 0)
			dropped = open.filter((call) => !sendable || !runs.includes(call))
			if (sendable) {
				if (text) results[carrier] = withText(results[carrier] as Block, text)
				const merged = { role: 'user', content: results } as M
				if (between.some((m) => volatile.has(m))) volatile.add(merged)
				out.splice(i + 1, between.length, merged)
			}
		}
		if (dropped.length > 0) {
			// Thinking after a block that is left out was signed over it.
			const from = Math.min(...dropped.map((call) => blocks.indexOf(call)))
			blocks = blocks.filter(
				(b, at) =>
					!dropped.includes(b) &&
					!(at > from && (b.type === 'thinking' || b.type === 'redacted_thinking')),
			)
		}
		for (const block of blocks) if (block.type === 'server_tool_use') asked.add(block.id)
		if (blocks.length === 0) {
			out.splice(i, 1)
			i--
		} else out[i] = { ...message, content: blocks }
	}
	return out
}

/** Whether a request carries a search call that still waits to be run. */
export function carriesWaitingSearch(messages: readonly unknown[]): boolean {
	const blocks = (messages as Wire[]).flatMap(listOf)
	const answered = resultIds(blocks)
	return blocks.some((b) => b.type === 'server_tool_use' && !answered.has(b.id))
}

/** The searches a request carries without their result, by id, with what each asked for. */
export function unansweredSearches(messages: readonly unknown[]): Map<string, string> {
	const blocks = (messages as Wire[]).flatMap(listOf)
	const answered = resultIds(blocks)
	const open = new Map<string, string>()
	for (const block of blocks) {
		if (block.type !== 'server_tool_use' || answered.has(block.id)) continue
		const query = (block.input as { query?: unknown } | undefined)?.query
		if (typeof query === 'string' && query.trim()) open.set(String(block.id), query.trim())
	}
	return open
}

/**
 * A block's input for the replay record: what the runtime will record as the
 * call's arguments, which is `{}` when they were empty or could not be read.
 *
 * This parse used to throw. It runs on every `content_block_stop`, client
 * tool calls included, so a tool call the output limit cut off — or one whose
 * JSON the model got wrong — failed the whole stream as "malformed data"
 * before its block-close reached the runtime, and the runtime, seeing a
 * stream error instead of a finish reason, reported every such call as cut
 * off. Reading the arguments is the runtime's job; this record only has to
 * agree with it.
 */
function replayInput(json: string): unknown {
	if (!json) return {}
	try {
		return JSON.parse(json)
	} catch {
		return {}
	}
}

/** Accumulate native content separately from locally executable tool calls. */
export class SearchBlocks {
	private readonly blocks = new Map<number, Block>()
	private readonly json = new Map<number, string>()
	private readonly active = new Set<number>()
	private readonly seams = new Map<number, { at: number; text: string }>()
	readonly sources = new Set<string>()
	hasSearch = false
	start(index: number, block: Block) {
		this.blocks.set(index, structuredClone(block))
		this.active.add(index)
		if (block.type === 'server_tool_use' || block.type === 'web_search_tool_result')
			this.hasSearch = true
		for (const citation of Array.isArray(block.citations) ? block.citations : [])
			this.cite(citation)
	}
	private cite(value: unknown) {
		const c = value as { url?: unknown } | undefined
		if (typeof c?.url === 'string' && /^https?:\/\//.test(c.url)) this.sources.add(c.url)
	}
	delta(
		index: number,
		delta: {
			type?: string
			text?: string
			thinking?: string
			signature?: string
			partial_json?: string
			citation?: unknown
		},
	) {
		const b = this.blocks.get(index)
		if (!b) return
		if (delta.type === 'text_delta') b.text = String(b.text ?? '') + (delta.text ?? '')
		if (delta.type === 'thinking_delta')
			b.thinking = String(b.thinking ?? '') + (delta.thinking ?? '')
		if (delta.type === 'signature_delta')
			b.signature = String(b.signature ?? '') + (delta.signature ?? '')
		if (delta.type === 'input_json_delta')
			this.json.set(index, (this.json.get(index) ?? '') + (delta.partial_json ?? ''))
		if (delta.type === 'citations_delta' && delta.citation) {
			b.citations = [...(Array.isArray(b.citations) ? b.citations : []), delta.citation]
			this.cite(delta.citation)
		}
	}
	/**
	 * What the reply put into this block's text, `fromEnd` characters before what has arrived of it,
	 * so the record reads as the reply does.
	 */
	seam(index: number, text: string, fromEnd: number) {
		const block = this.blocks.get(index)
		if (text && block)
			this.seams.set(index, { at: String(block.text ?? '').length - fromEnd, text })
	}
	stop(index: number) {
		const b = this.blocks.get(index)
		if (b && this.json.has(index)) b.input = replayInput(this.json.get(index) ?? '')
		this.active.delete(index)
	}
	/**
	 * The content received so far, as the service sent it, for sending back to
	 * continue a paused turn. Complete blocks only, in order; server tool use
	 * and result blocks are carried intact.
	 */
	content(): Block[] {
		if (this.active.size)
			throw new Error('Anthropic search stream paused with incomplete content blocks.')
		return structuredClone([...this.blocks.entries()].sort(([a], [b]) => a - b).map(([, b]) => b))
	}
	/** `listedByHost`: the reply's citations are shown as a list, so none is written into its text. */
	complete(route: ProviderRoute, listedByHost = false) {
		if (!this.hasSearch) return
		if (this.active.size)
			throw new Error('Anthropic search stream ended with incomplete content blocks.')
		const ordered = [...this.blocks.entries()].sort(([a], [b]) => a - b)
		const blocks = ordered.map(([, b]) => b)
		const text = ordered
			.filter(([, b]) => b.type === 'text')
			.map(([index, b]) => {
				const text = String(b.text ?? '')
				const seam = this.seams.get(index)
				return seam ? text.slice(0, seam.at) + seam.text + text.slice(seam.at) : text
			})
			.join('')
		const missing = listedByHost ? [] : [...this.sources].filter((url) => !text.includes(url))
		const appendix = missing.length
			? `\n\nSources:\n${missing.map((url) => `- ${url}`).join('\n')}`
			: ''
		return { appendix, replay: searchReplay(blocks, route, text + appendix) }
	}
}
