/**
 * What the Namzu host says about where a conversation's window goes, read before
 * anything trusts it. The desktop half of `packages/cli/src/commands/desktop-context.ts`:
 * the request is `namzu/session/context`, and every field the engine did not say is absent.
 */
export const CONTEXT_REQUEST = 'namzu/session/context'
/** Keeps the size a model's conversations are summarised at; the answer is a fresh report. */
export const SET_AUTO_COMPACT_REQUEST = 'namzu/session/set-auto-compact'

/** Tokens, or `auto` for the size the model gets with none picked. */
export type AutoCompactChoice = 'auto' | number

/** The pick the engine offers for the conversation's model. */
export interface ContextAutoCompactSetting {
	choice: AutoCompactChoice
	/** What `auto` summarises against. */
	autoTokens: number
	/** The sizes beside `auto`, largest first. */
	sizes: number[]
	/** The provider and model the pick is for; sent back with it. */
	provider: string
	model: string
}

export type ContextDetail = 'summary' | 'full'
export type ContextKind = 'used' | 'deferred' | 'buffer' | 'free'

export interface ContextCategory {
	/** The engine's own name for the row; the panel words it itself. */
	id: string
	name: string
	tokens: number
	kind: ContextKind
}

export interface ContextLists {
	mcpTools: { name: string; server: string; tokens: number }[]
	deferredTools: { name: string; server?: string; tokens: number }[]
	skills: { name: string; source: string; tokens: number }[]
	agents: { name: string; source: string; tokens: number }[]
	memoryFiles: { label: string; tokens: number }[]
}

export interface ContextReport {
	detail: ContextDetail
	measuredBy?: 'provider' | 'estimate'
	windowTokens: number
	windowSource?: 'config' | 'provider' | 'model-table' | 'default'
	totalTokens: number
	percentage: number
	autoCompact: {
		enabled: boolean
		bufferTokens: number
		thresholdTokens?: number
		/** Absent where no size may be picked, and from an older engine. */
		setting?: ContextAutoCompactSetting
	}
	categories: ContextCategory[]
	lists?: ContextLists
	sizeOutOfDate?: boolean
	approximate: boolean
	/** Set when no engine answered: `record` is the log's last count, `estimate` a guess from the stored messages. */
	stored?: 'record' | 'estimate'
}

const MAX_COUNT = 1e12
const MAX_ROWS = 600
const MAX_TEXT = 300

function count(value: unknown): number | undefined {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_COUNT
		? Math.round(value)
		: undefined
}

function text(value: unknown): string | undefined {
	return typeof value === 'string' && value.length > 0 && value.length <= MAX_TEXT
		? value
		: undefined
}

function record(value: unknown): Record<string, unknown> | undefined {
	return value !== null && typeof value === 'object' && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined
}

function rows<T>(value: unknown, read: (row: Record<string, unknown>) => T | undefined): T[] {
	if (!Array.isArray(value)) return []
	const out: T[] = []
	for (const item of value.slice(0, MAX_ROWS)) {
		const row = record(item)
		const read1 = row ? read(row) : undefined
		if (read1 !== undefined) out.push(read1)
	}
	return out
}

/** The whole pick, or nothing: a part that does not read would offer a choice that is not there. */
function readSetting(value: unknown): ContextAutoCompactSetting | undefined {
	const raw = record(value)
	if (!raw) return undefined
	const choice = raw.choice === 'auto' ? raw.choice : count(raw.choice)
	const autoTokens = count(raw.autoTokens)
	const provider = text(raw.provider)
	const model = text(raw.model)
	if (!choice || !autoTokens || !provider || !model || !Array.isArray(raw.sizes)) return undefined
	const sizes = raw.sizes.slice(0, MAX_ROWS).map(count)
	if (!sizes.every((size): size is number => size !== undefined && size > 0)) return undefined
	return { choice, autoTokens, sizes, provider, model }
}

/** Admit only the known fields; a row that does not read is left out. Null when there is no window. */
export function readContextReport(value: unknown): ContextReport | null {
	const raw = record(value)
	if (!raw) return null
	const windowTokens = count(raw.windowTokens)
	const totalTokens = count(raw.totalTokens)
	const percentage = count(raw.percentage)
	if (windowTokens === undefined || windowTokens === 0) return null
	if (totalTokens === undefined || percentage === undefined) return null
	const categories = rows(raw.categories, (row): ContextCategory | undefined => {
		const id = text(row.id)
		const name = text(row.name)
		const tokens = count(row.tokens)
		const kind = row.kind
		if (!id || !name || tokens === undefined) return undefined
		if (kind !== 'used' && kind !== 'deferred' && kind !== 'buffer' && kind !== 'free')
			return undefined
		return { id, name, tokens, kind }
	})
	const auto = record(raw.autoCompact)
	const bufferTokens = count(auto?.bufferTokens)
	const threshold = count(auto?.thresholdTokens)
	const setting = readSetting(auto?.setting)
	const listsRaw = record(raw.lists)
	const lists: ContextLists | undefined = listsRaw
		? {
				mcpTools: rows(listsRaw.mcpTools, (row) => {
					const name = text(row.name)
					const tokens = count(row.tokens)
					return name && tokens !== undefined
						? { name, server: text(row.server) ?? '', tokens }
						: undefined
				}),
				deferredTools: rows(listsRaw.deferredTools, (row) => {
					const name = text(row.name)
					const tokens = count(row.tokens)
					const server = text(row.server)
					return name && tokens !== undefined
						? { name, ...(server ? { server } : {}), tokens }
						: undefined
				}),
				skills: rows(listsRaw.skills, (row) => {
					const name = text(row.name)
					const tokens = count(row.tokens)
					return name && tokens !== undefined
						? { name, source: text(row.source) ?? '', tokens }
						: undefined
				}),
				agents: rows(listsRaw.agents, (row) => {
					const name = text(row.name)
					const tokens = count(row.tokens)
					return name && tokens !== undefined
						? { name, source: text(row.source) ?? '', tokens }
						: undefined
				}),
				memoryFiles: rows(listsRaw.memoryFiles, (row) => {
					const label = text(row.label)
					const tokens = count(row.tokens)
					return label && tokens !== undefined ? { label, tokens } : undefined
				}),
			}
		: undefined
	const source = raw.windowSource
	return {
		detail: raw.detail === 'full' ? 'full' : 'summary',
		...(raw.measuredBy === 'provider' || raw.measuredBy === 'estimate'
			? { measuredBy: raw.measuredBy }
			: {}),
		windowTokens,
		...(source === 'config' ||
		source === 'provider' ||
		source === 'model-table' ||
		source === 'default'
			? { windowSource: source }
			: {}),
		totalTokens,
		percentage,
		autoCompact: {
			enabled: auto?.enabled === true,
			bufferTokens: bufferTokens ?? 0,
			...(threshold === undefined ? {} : { thresholdTokens: threshold }),
			...(setting ? { setting } : {}),
		},
		categories,
		...(lists ? { lists } : {}),
		...(raw.sizeOutOfDate === true ? { sizeOutOfDate: true } : {}),
		approximate: raw.approximate !== false,
		...(raw.stored === 'record' || raw.stored === 'estimate' ? { stored: raw.stored } : {}),
	}
}
