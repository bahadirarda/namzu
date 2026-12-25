import type {
	AutoCompactChoice,
	ContextCategory,
	ContextLists,
	ContextReport,
} from '../shared/context-protocol.js'

/**
 * What the context panel shows, worked out from the engine's answer. Pure: the panel only draws it.
 *
 * Words are plain. "Token" appears only in the footnote and in hover text, where a person who
 * looks for the unit finds it.
 */

/** A size for a row: 412, 19.6k, 889.3k, 1M. One decimal at most. */
export function formatSize(count: number): string {
	if (!Number.isFinite(count) || count <= 0) return '0'
	const scaled = (value: number, unit: string): string => {
		const text = value.toFixed(1)
		return `${text.endsWith('.0') ? text.slice(0, -2) : text}${unit}`
	}
	if (count < 1000) return String(Math.round(count))
	if (count < 1_000_000) {
		const thousands = count / 1000
		// 999.96k would round up to 1000k; say 1M instead.
		return thousands >= 999.95 ? '1M' : scaled(thousands, 'k')
	}
	return scaled(count / 1_000_000, 'M')
}

/** A share of the window: one decimal under 10%, whole from there, "<0.1%" for a sliver. */
export function formatShare(tokens: number, windowTokens: number): string {
	if (!(windowTokens > 0) || !(tokens > 0)) return '0%'
	const share = (tokens / windowTokens) * 100
	if (share < 0.1) return '<0.1%'
	return share < 10 ? `${share.toFixed(1)}%` : `${Math.round(share)}%`
}

/** The colour slots the panel draws with (`--context-c1` to `--context-c8`), by category. */
const SLOT: Record<string, number> = {
	messages: 1,
	'mcp-tools': 2,
	'system-tools': 3,
	'system-prompt': 4,
	skills: 5,
	memory: 6,
	agents: 7,
	'mcp-instructions': 8,
}

const NAME: Record<string, string> = {
	messages: 'Messages',
	'system-tools': 'Built-in tools',
	'mcp-tools': 'Connector tools',
	'system-prompt': 'Namzu’s instructions',
	skills: 'Skills',
	memory: 'Project notes',
	agents: 'Custom agents',
	'mcp-instructions': 'Connector notes',
	// Under "Loaded only when needed", so they do not read like the rows above that are in use.
	'deferred-tools': 'More built-in tools',
	'deferred-mcp-tools': 'More connector tools',
}

/** What each row is, for hover text. The engine's own name follows, for a person who looks for it. */
const HINT: Record<string, string> = {
	messages: 'What you and Namzu have said, and what tools returned.',
	'system-tools': 'The definitions of the tools built into Namzu.',
	'mcp-tools': 'The definitions of the tools your connectors offer.',
	'system-prompt': 'Namzu’s own standing instructions for this conversation.',
	skills: 'The short descriptions of the skills Namzu can use.',
	memory: 'Notes and instruction files from your project and your own folder.',
	agents: 'The custom agents Namzu can hand work to.',
	'mcp-instructions': 'What your connectors say about how to use them.',
}

export interface PanelRow {
	id: string
	name: string
	size: string
	share: string
	/** `--context-cN`, or undefined for a row with no colour of its own. */
	slot?: number
	/** The tooltip: what the row is, then the exact count; for a row that opens a list, "View …". */
	title: string
	/** The folded list below that pressing the row opens. */
	opens?: PanelListId
}

export interface PanelItem {
	name: string
	size: string
	/** A muted note after the name, such as where a skill comes from. */
	note?: string
}

export interface PanelSegment {
	id: string
	name: string
	/** Share of the bar, in percent. */
	width: number
	slot?: number
	kind: 'used' | 'reserve'
	title: string
}

export interface PanelServer {
	name: string
	count: number
	size: string
	tools: PanelItem[]
}

/** The folded lists at the bottom of the panel, in the order they are drawn. */
export type PanelListId = 'mcp-tools' | 'memory' | 'agents' | 'skills' | 'deferred-mcp-tools'

/** One folded list: connector tools are grouped by server, the others are plain items. */
export type PanelList = { id: PanelListId; name: string; count: number } & (
	| { servers: PanelServer[]; items?: never }
	| { items: PanelItem[]; servers?: never }
)

export interface PanelChoice {
	value: AutoCompactChoice
	label: string
	recommended?: true
	/** What is used has reached it, so it cannot be picked. */
	passed?: true
}

/** The "Summarise at" row. */
export interface PanelSetting {
	/** Sent back with a pick. */
	provider: string
	model: string
	selected: AutoCompactChoice
	label: string
	choices: PanelChoice[]
}

/** The "Summarise now" row. */
export interface PanelSummarise {
	/** How far the automatic summary is; absent when it is off. */
	hint?: string
}

export interface PanelModel {
	/** "8% used" or "about 8% used". */
	headline: string
	/** The same in two parts: the head line draws the figure larger than its words. */
	share: { about: boolean; percent: string }
	/** "77.7k / 1M", with a "~" in front of the total when Namzu counted it itself. */
	size: string
	/** Namzu counted the total itself, so the figure carries a "~" and a hint. */
	estimated: boolean
	/** The sentence is drawn while a summary runs, and past the window; else it is the bar's hover text. */
	showSentence: boolean
	/** A summary is running now. */
	compacting: boolean
	/** Absent where no size may be picked, and while a summary runs. */
	setting?: PanelSetting
	/** Absent under half the window, and while a summary runs. */
	summarise?: PanelSummarise
	/** What the deferred and reserve groups are, for hover text on their first row. */
	groupHints: { deferred: string; reserve: string }
	/** The small tag: the AI service counted it, or Namzu did. Absent when the engine did not say. */
	tag?: { text: string; title: string }
	/** The one sentence under the figures. */
	sentence: string
	tone: 'normal' | 'high' | 'full'
	bar: { label: string; segments: PanelSegment[] }
	used: PanelRow[]
	deferred: PanelRow[]
	deferredNote?: string
	reserve: PanelRow[]
	/** Empty until the lists are read; a list with nothing in it is left out. */
	lists: PanelList[]
	footnote: string
}

const describe = (tokens: number, label: string): string =>
	`${label}: ${tokens.toLocaleString('en-US')} tokens`

function listItems(id: string, lists: ContextLists | undefined): PanelItem[] | undefined {
	if (!lists) return undefined
	const sorted = <T extends { tokens: number }>(rows: T[]) =>
		[...rows].sort((a, b) => b.tokens - a.tokens)
	if (id === 'skills' && lists.skills.length > 0)
		return sorted(lists.skills).map((row) => ({
			name: row.name,
			size: formatSize(row.tokens),
			...(row.source ? { note: row.source } : {}),
		}))
	if (id === 'agents' && lists.agents.length > 0)
		return sorted(lists.agents).map((row) => ({
			name: row.name,
			size: formatSize(row.tokens),
			...(row.source ? { note: row.source } : {}),
		}))
	if (id === 'memory' && lists.memoryFiles.length > 0)
		return sorted(lists.memoryFiles).map((row) => ({
			name: row.label,
			size: formatSize(row.tokens),
		}))
	return undefined
}

/** Tools grouped by the server they come from, the largest server first. */
function toServers(
	tools: readonly { name: string; server: string; tokens: number }[],
	note?: string,
): PanelServer[] {
	const byServer = new Map<string, { tools: PanelItem[]; tokens: number }>()
	for (const tool of [...tools].sort((a, b) => b.tokens - a.tokens)) {
		const server = tool.server || 'Other'
		const entry = byServer.get(server) ?? { tools: [], tokens: 0 }
		entry.tools.push({ name: tool.name, size: formatSize(tool.tokens), ...(note ? { note } : {}) })
		entry.tokens += tool.tokens
		byServer.set(server, entry)
	}
	return [...byServer.entries()]
		.sort((a, b) => b[1].tokens - a[1].tokens)
		.map(([name, entry]) => ({
			name,
			count: entry.tools.length,
			size: formatSize(entry.tokens),
			tools: entry.tools,
		}))
}

/** The folded lists, those the next reply carries first and those it loads when needed last. */
function toLists(lists: ContextLists | undefined): PanelList[] {
	if (!lists) return []
	const out: PanelList[] = []
	const tools = (id: PanelListId, servers: PanelServer[]) => {
		const count = servers.reduce((n, server) => n + server.count, 0)
		if (count > 0) out.push({ id, name: NAME[id] ?? id, count, servers })
	}
	tools('mcp-tools', toServers(lists.mcpTools))
	for (const id of ['memory', 'agents', 'skills'] as const) {
		const items = listItems(id, lists)
		if (items) out.push({ id, name: NAME[id] ?? id, count: items.length, items })
	}
	tools(
		'deferred-mcp-tools',
		toServers(
			// A built-in tool that loads when needed has no server, and no list.
			lists.deferredTools.flatMap((row) =>
				row.server === undefined
					? []
					: [{ name: row.name, server: row.server, tokens: row.tokens }],
			),
			'loads when needed',
		),
	)
	return out
}

/** A size this close above what is used counts as passed. */
const PASSED_MARGIN = 50_000
/** `Auto` is marked as recommended on a window above this. */
const RECOMMENDED_ABOVE = 200_000

const bareModel = (model: string) => model.replace(/\[1m\]$/i, '')

function toSetting(report: ContextReport, route: PanelInput['route']): PanelSetting | undefined {
	const setting = report.autoCompact.setting
	if (!setting || route === null) return undefined
	if (
		route &&
		(route.provider !== setting.provider || bareModel(route.model) !== bareModel(setting.model))
	)
		return undefined
	const { choice, autoTokens, sizes, provider, model } = setting
	const reached = (size: number) => size - PASSED_MARGIN <= report.totalTokens
	const auto = `Auto (${formatSize(autoTokens)})`
	// The size in force is listed even when the engine's list does not have it.
	const fixed = [...new Set(choice === 'auto' ? sizes : [...sizes, choice])].sort((a, b) => b - a)
	return {
		provider,
		model,
		selected: choice,
		label: choice === 'auto' ? auto : formatSize(choice),
		choices: [
			{
				value: 'auto',
				label: auto,
				...(report.windowTokens > RECOMMENDED_ABOVE ? { recommended: true as const } : {}),
				...(choice !== 'auto' && reached(autoTokens) ? { passed: true as const } : {}),
			},
			...fixed.map((size) => ({
				value: size,
				label: formatSize(size),
				...(size !== choice && reached(size) ? { passed: true as const } : {}),
			})),
		],
	}
}

/** The row to summarise by hand is offered from this share of the window. */
const SUMMARISE_FROM = 0.5
/** Under this much left the hint names no figure. */
const SOON_UNDER = 30_000

/** Rounded down to two figures: 266,400 is 260,000. */
function twoFigures(count: number): number {
	const step = 10 ** (String(Math.floor(count)).length - 2)
	return Math.floor(count / step) * step
}

function toSummarise(report: ContextReport): PanelSummarise | undefined {
	if (report.totalTokens < report.windowTokens * SUMMARISE_FROM) return undefined
	const threshold = report.autoCompact.thresholdTokens
	if (!report.autoCompact.enabled || threshold === undefined) return {}
	const left = threshold - report.totalTokens
	return {
		hint:
			left < SOON_UNDER
				? 'Summarises soon'
				: `${formatSize(twoFigures(left))} until Namzu summarises`,
	}
}

export interface PanelInput {
	report: ContextReport
	/** Lists from an earlier full answer, kept while a short one refreshes the figures. */
	lists?: ContextLists | undefined
	/** A shortening is running now. */
	compacting?: boolean
	/** The model the next message goes to; null under Auto, absent where nothing says. */
	route?: { provider: string; model: string } | null | undefined
}

export function contextPanelModel(input: PanelInput): PanelModel {
	const { report } = input
	const lists = report.lists ?? input.lists
	const window = report.windowTokens
	const total = report.totalTokens
	const about = report.measuredBy === 'provider' && !report.sizeOutOfDate ? '' : 'about '
	const rawPercent = window > 0 ? (total / window) * 100 : 0
	const percent = total > 0 && Math.round(rawPercent) === 0 ? '<1' : String(Math.round(rawPercent))
	const tone = rawPercent >= 90 ? 'full' : rawPercent >= 75 ? 'high' : 'normal'

	// A count read back from the log is one total: it is not split into parts, so calling it
	// "Messages" would say the instructions and tools are not in it.
	const wholeCount = report.stored === 'record'
	const folded = toLists(lists)
	/** The rows above a list that open it, and what hovering them says. */
	const view: Partial<Record<string, { opens: PanelListId; title: string }>> = {
		skills: { opens: 'skills', title: 'View skills' },
		memory: { opens: 'memory', title: 'View project notes' },
		agents: { opens: 'agents', title: 'View custom agents' },
	}
	const nameOf = (category: ContextCategory) =>
		wholeCount && category.id === 'messages' ? 'Used so far' : (NAME[category.id] ?? category.name)
	const byTokens = (a: ContextCategory, b: ContextCategory) => b.tokens - a.tokens
	const rowOf = (category: ContextCategory, deferred: boolean): PanelRow => {
		const name = nameOf(category)
		const hint =
			wholeCount && category.id === 'messages'
				? 'Everything in the conversation at the last count: messages, tool results and Namzu’s own instructions.'
				: HINT[category.id]
		const slot = deferred ? undefined : SLOT[category.id]
		const link = deferred ? undefined : view[category.id]
		const list = link && folded.find((entry) => entry.id === link.opens)
		return {
			id: category.id,
			name,
			size: formatSize(category.tokens),
			share: deferred ? '-' : formatShare(category.tokens, window),
			...(slot === undefined ? {} : { slot }),
			title:
				link && list
					? link.title
					: [
							hint,
							describe(category.tokens, category.name),
							deferred ? 'Not in the conversation yet. Namzu loads it if it needs it.' : undefined,
						]
							.filter(Boolean)
							.join(' '),
			...(link && list ? { opens: link.opens } : {}),
		}
	}
	const used = report.categories.filter((c) => c.kind === 'used' && c.tokens > 0).sort(byTokens)
	const deferred = report.categories
		.filter((c) => c.kind === 'deferred' && c.tokens > 0)
		.sort(byTokens)
	const buffer = report.categories.find((c) => c.kind === 'buffer' && c.tokens > 0)
	const free = report.categories.find((c) => c.kind === 'free')

	const reserve: PanelRow[] = []
	if (buffer)
		reserve.push({
			id: 'buffer',
			name: report.autoCompact.enabled ? 'Kept free for the next answer' : 'Kept free to shorten',
			size: formatSize(buffer.tokens),
			share: formatShare(buffer.tokens, window),
			title: describe(
				buffer.tokens,
				report.autoCompact.enabled
					? 'Room Namzu keeps so it can answer and shorten the conversation'
					: 'Room kept so you can shorten the conversation yourself',
			),
		})
	if (free)
		reserve.push({
			id: 'free',
			name: 'Free space',
			size: formatSize(free.tokens),
			share: formatShare(free.tokens, window),
			title: describe(free.tokens, 'Free space'),
		})

	// The bar is the window; if the conversation overflows it, the bar is the conversation.
	const usedTotal = used.reduce((n, c) => n + c.tokens, 0)
	const span = Math.max(window, usedTotal + (buffer?.tokens ?? 0))
	const width = (tokens: number) => (span > 0 ? (tokens / span) * 100 : 0)
	const segments: PanelSegment[] = used.map((category) => {
		const slot = SLOT[category.id]
		return {
			id: category.id,
			name: nameOf(category),
			width: width(category.tokens),
			...(slot === undefined ? {} : { slot }),
			kind: 'used',
			title: `${nameOf(category)} · ${formatSize(category.tokens)} · ${formatShare(category.tokens, window)}`,
		}
	})
	if (buffer)
		segments.push({
			id: 'buffer',
			name: 'Kept free',
			width: width(buffer.tokens),
			kind: 'reserve',
			title: `Kept free · ${formatSize(buffer.tokens)} · ${formatShare(buffer.tokens, window)}`,
		})

	const label = `${about}${percent}% used: ${used
		.map((c) => `${nameOf(c).toLowerCase()} ${formatShare(c.tokens, window)}`)
		.join(', ')}`

	let sentence: string
	let pastWindow = false
	const threshold = report.autoCompact.thresholdTokens
	if (input.compacting) sentence = 'Namzu is shortening this conversation…'
	else if (rawPercent >= 90 && report.autoCompact.enabled)
		sentence = 'Namzu will shorten this conversation soon.'
	else if (report.autoCompact.enabled && threshold !== undefined)
		sentence =
			total >= threshold
				? 'Namzu will shorten this conversation soon.'
				: `About ${formatSize(threshold - total)} left before Namzu shortens this conversation.`
	else if (window > total)
		sentence = `About ${formatSize(window - total)} left in this conversation.`
	else {
		sentence = 'This conversation is past what Namzu can read at once.'
		pastWindow = true
	}

	let footnote: string
	// An out-of-date size is said first: it is the most important thing the footnote can say.
	if (report.sizeOutOfDate)
		footnote =
			'Namzu shortened this conversation, so these sizes are out of date until your next message. Sizes are Namzu’s own count (about 4 characters to a token).'
	else if (report.stored === 'record' && report.measuredBy === 'provider')
		footnote =
			'From the last reply. Namzu counts again, with the full breakdown, after your next message.'
	else if (report.stored === 'record')
		footnote =
			'Namzu’s own estimate at the last reply. Namzu counts again, with the full breakdown, after your next message.'
	else if (report.stored === 'estimate')
		footnote = 'Estimated from this conversation. Namzu counts it exactly after your next message.'
	else if (report.measuredBy === 'provider')
		footnote =
			'The total comes from your AI service. The rows are Namzu’s own estimates (about 4 characters to a token) and add up to it.'
	else
		footnote =
			'Sizes are Namzu’s own count (about 4 characters to a token). They may be off by a few percent until your next message.'

	const tag =
		report.stored === 'record' && report.measuredBy === 'provider' && !report.sizeOutOfDate
			? { text: 'Last count', title: 'Your AI service counted this at the last reply.' }
			: report.measuredBy === 'provider' && !report.sizeOutOfDate && !report.stored
				? { text: 'Exact total', title: 'Your AI service counted this.' }
				: report.measuredBy
					? {
							text: 'Estimate',
							title: 'Namzu counted this itself. It may be off by a few percent.',
						}
					: undefined

	const setting = input.compacting ? undefined : toSetting(report, input.route)
	const summarise = input.compacting ? undefined : toSummarise(report)
	return {
		headline: `${about}${percent}% used`,
		share: { about: about !== '', percent: `${percent}%` },
		size: `${about ? '~' : ''}${formatSize(total)} / ${formatSize(window)}`,
		estimated: about !== '',
		showSentence: pastWindow || Boolean(input.compacting),
		compacting: Boolean(input.compacting),
		...(setting ? { setting } : {}),
		...(summarise ? { summarise } : {}),
		groupHints: {
			deferred: 'Not in the conversation yet. Namzu loads them when it needs them.',
			reserve: 'Room Namzu keeps free so it can answer and shorten the conversation.',
		},
		...(tag ? { tag } : {}),
		sentence,
		tone,
		bar: { label, segments },
		used: used.map((c) => rowOf(c, false)),
		deferred: deferred.map((c) => rowOf(c, true)),
		...(deferred.length > 0
			? { deferredNote: 'These aren’t in the conversation yet. Namzu loads them if it needs them.' }
			: {}),
		reserve,
		lists: folded,
		footnote,
	}
}
