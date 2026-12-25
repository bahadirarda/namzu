import {
	AUTO_COMPACT_WINDOW_MAX_TOKENS,
	AUTO_COMPACT_WINDOW_MIN_TOKENS,
	type SessionEvent,
	resolveTriggerThreshold,
} from '@namzu/sdk'

import type { AutoCompactChoice } from '../integrations/compaction/auto-compact-choice.js'
import type { ContextGathering } from '../integrations/sessions/context-gather.js'

/**
 * The desktop's context panel: where a conversation's window goes. The desktop
 * asks (it is not pushed), once when the panel opens and again on each usage
 * notice while it stays open.
 *
 * Absent means "the engine did not say". Sizes are whole numbers of tokens.
 * Nothing here carries file contents, and a file is named only by the short
 * label the terminal's `/context` already prints.
 */
export const CONTEXT_REQUEST = 'namzu/session/context'

/** Keeps the size a model's conversations are summarised at. */
export const SET_AUTO_COMPACT_REQUEST = 'namzu/session/set-auto-compact'

export interface SetAutoCompactRequest {
	readonly sessionId: string
	/** The provider and model the pick is for, as the report's `autoCompact.setting` named them. */
	readonly provider: string
	readonly model: string
	/** Tokens, from 100,000 to 1,000,000, or `auto` for the model's own window. */
	readonly value: AutoCompactChoice
}

export function readSetAutoCompactRequest(params: unknown): SetAutoCompactRequest {
	const wrong = 'Invalid summary size request.'
	if (!params || typeof params !== 'object' || Array.isArray(params)) throw new Error(wrong)
	const row = params as Record<string, unknown>
	if (Object.keys(row).some((key) => !['sessionId', 'provider', 'model', 'value'].includes(key)))
		throw new Error(wrong)
	const { sessionId, provider, model, value } = row
	if (typeof sessionId !== 'string' || sessionId.length === 0) throw new Error(wrong)
	if (typeof provider !== 'string' || provider.length === 0 || provider.length > 512)
		throw new Error(wrong)
	if (typeof model !== 'string' || model.length === 0 || model.length > 512) throw new Error(wrong)
	const size =
		typeof value === 'number' &&
		Number.isSafeInteger(value) &&
		value >= AUTO_COMPACT_WINDOW_MIN_TOKENS &&
		value <= AUTO_COMPACT_WINDOW_MAX_TOKENS
	if (value !== 'auto' && !size) throw new Error(wrong)
	return { sessionId, provider, model, value: value as AutoCompactChoice }
}

/** What decides where a conversation is summarised, beside the model's window. */
export interface ContextLimits {
	/** Whether the conversation summarises on its own. */
	readonly enabled: boolean
	/** `compaction.autoCompactPercent`, when set. */
	readonly percent?: number
	/** The size in force; absent for the model's own window. */
	readonly sizeTokens?: number
	/** What the model may write in one reply, where an engine knows it. */
	readonly maxOutputTokens?: number
}

/** The pick the panel offers for the conversation's model. */
export interface ContextAutoCompactSetting {
	readonly choice: AutoCompactChoice
	/** What `auto` summarises against. */
	readonly autoTokens: number
	/** The sizes beside `auto`, largest first. */
	readonly sizes: readonly number[]
	readonly provider: string
	readonly model: string
}

/** The window a conversation is measured against: the model's, or a smaller size in force. */
export function limitedWindow(modelWindow: number, sizeTokens: number | undefined): number {
	return sizeTokens === undefined ? modelWindow : Math.min(modelWindow, sizeTokens)
}

/** Where summarising starts, in tokens: the engine's rule, held to the provider's own limit. */
function summaryThreshold(
	modelWindow: number,
	limits: ContextLimits,
	providerCompactTokens: number | undefined,
	fixedTokens: number,
): number {
	const rule = Math.round(
		resolveTriggerThreshold(
			limits.percent === undefined ? undefined : limits.percent / 100,
			modelWindow,
			limits.maxOutputTokens,
			limits.sizeTokens,
			fixedTokens,
		) * modelWindow,
	)
	if (providerCompactTokens === undefined) return rule
	// Beside a size the provider's limit is a ceiling; with neither a size nor a percent it is
	// the trigger itself.
	if (limits.sizeTokens !== undefined) return Math.min(rule, providerCompactTokens)
	return limits.percent === undefined ? providerCompactTokens : rule
}

/** How many entries one list on the wire may hold. */
export const CONTEXT_LIST_LIMIT = 500

export type ContextDetail = 'summary' | 'full'

export interface ContextRequest {
	readonly sessionId: string
	readonly detail: ContextDetail
}

/** Reads the request's params, or says what was wrong in a sentence a person can read. */
export function readContextRequest(params: unknown): ContextRequest {
	const wrong = 'Invalid context request.'
	if (!params || typeof params !== 'object' || Array.isArray(params)) throw new Error(wrong)
	const row = params as Record<string, unknown>
	if (Object.keys(row).some((key) => key !== 'sessionId' && key !== 'detail'))
		throw new Error(wrong)
	if (typeof row.sessionId !== 'string' || row.sessionId.length === 0) throw new Error(wrong)
	if (row.detail !== undefined && row.detail !== 'summary' && row.detail !== 'full')
		throw new Error(wrong)
	return { sessionId: row.sessionId, detail: row.detail ?? 'summary' }
}

export interface ContextFigures {
	readonly tokens?: number
	readonly windowTokens?: number
	readonly measuredBy?: 'provider' | 'estimate'
	readonly windowSource?: 'config' | 'provider' | 'model-table' | 'default'
	/** A shortening rewrote the history after the last report from the AI service. */
	readonly sizeOutOfDate?: boolean
	/** What the provider's own limit holds the summary trigger to, when its service states one. */
	readonly providerCompactTokens?: number
	/** Moves each time a turn or a shortening ends: the lists are read again after that. */
	readonly version: number
}

type Writable<T> = { -readonly [K in keyof T]: T[K] }

const finite = (value: unknown): value is number =>
	typeof value === 'number' && Number.isFinite(value) && value >= 0

export interface ContextTracker {
	observe(sessionId: string, event: SessionEvent): void
	figures(sessionId: string): ContextFigures | undefined
	/**
	 * A summary made between replies reports no usage: `tokens` leave the last count, which is
	 * never taken under `atLeast`, and the size is out of date until the next one. The count stays
	 * what measured it, so the parts it covers are not added to it a second time.
	 */
	shed(sessionId: string, tokens: number, atLeast: number): void
	forget(sessionId: string): void
}

/** The last size figures per conversation, kept from the engine's own events. */
export function createContextTracker(): ContextTracker {
	const sessions = new Map<string, Writable<ContextFigures>>()
	const entry = (id: string) => {
		let found = sessions.get(id)
		if (!found) {
			found = { version: 0 }
			sessions.set(id, found)
		}
		return found
	}
	return {
		observe(sessionId, event) {
			if (event.type === 'token_usage_updated') {
				if (!finite(event.contextWindowTokens) || event.contextWindowTokens <= 0) return
				const figures = entry(sessionId)
				figures.windowTokens = event.contextWindowTokens
				if (finite(event.contextTokens)) figures.tokens = event.contextTokens
				if (event.contextMeasuredBy) figures.measuredBy = event.contextMeasuredBy
				if (event.windowSource) figures.windowSource = event.windowSource
				// Said with every count of a model whose provider states a limit, so absent means none.
				if (finite(event.providerCompactTokens))
					figures.providerCompactTokens = event.providerCompactTokens
				else delete figures.providerCompactTokens
				if (event.contextMeasuredBy === 'provider') delete figures.sizeOutOfDate
			} else if (event.type === 'compaction_completed') {
				const figures = entry(sessionId)
				if (finite(event.tokensAfter)) {
					figures.tokens = event.tokensAfter
					// What follows a pass is the kernel's own count of what is left.
					figures.measuredBy = 'estimate'
				}
				if (finite(event.contextWindowTokens) && event.contextWindowTokens > 0)
					figures.windowTokens = event.contextWindowTokens
				figures.sizeOutOfDate = true
				figures.version += 1
			} else if (
				event.type === 'turn_completed' ||
				event.type === 'turn_failed' ||
				event.type === 'turn_paused'
			) {
				const figures = sessions.get(sessionId)
				if (figures) figures.version += 1
			}
		},
		figures: (sessionId) => sessions.get(sessionId),
		shed(sessionId, tokens, atLeast) {
			const figures = sessions.get(sessionId)
			if (figures?.tokens === undefined || !(tokens > 0)) return
			figures.tokens = Math.max(atLeast, figures.tokens - tokens)
			figures.sizeOutOfDate = true
			figures.version += 1
		},
		forget: (sessionId) => {
			sessions.delete(sessionId)
		},
	}
}

export interface ContextReportCategory {
	readonly id: string
	readonly name: string
	readonly tokens: number
	readonly kind: 'used' | 'deferred' | 'buffer' | 'free'
}

export interface ContextReportList {
	readonly mcpTools: readonly { name: string; server: string; tokens: number }[]
	readonly deferredTools: readonly { name: string; server?: string; tokens: number }[]
	readonly skills: readonly { name: string; source: string; tokens: number }[]
	readonly agents: readonly { name: string; source: string; tokens: number }[]
	readonly memoryFiles: readonly { label: string; tokens: number }[]
}

export interface ContextReport {
	readonly sessionId: string
	readonly detail: ContextDetail
	readonly measuredBy?: 'provider' | 'estimate'
	readonly windowTokens: number
	readonly windowSource?: 'config' | 'provider' | 'model-table' | 'default'
	readonly totalTokens: number
	readonly percentage: number
	readonly autoCompact: {
		readonly enabled: boolean
		readonly bufferTokens: number
		readonly thresholdTokens?: number
		/** Present only where a size may be picked for the conversation's model. */
		readonly setting?: ContextAutoCompactSetting
	}
	readonly categories: readonly ContextReportCategory[]
	readonly lists?: ContextReportList
	readonly sizeOutOfDate?: boolean
	/** True when the total is the kernel's own count, or the history changed since the last count. */
	readonly approximate: boolean
	/**
	 * Present when no engine answered and the figure was read back from the stored conversation:
	 * `record` is the last count the log holds, `estimate` is a guess from the stored messages.
	 * Either way the breakdown by part is not known, only the total.
	 */
	readonly stored?: 'record' | 'estimate'
}

/** A tool server's tool as a person names it: the part after the server's own prefix. */
function toolLabel(name: string, server: string): string {
	const prefix = `mcp__${server}__`
	return name.startsWith(prefix) ? name.slice(prefix.length) : name
}

const bySize = <T extends { tokens: number }>(rows: readonly T[]): T[] =>
	[...rows].sort((a, b) => b.tokens - a.tokens).slice(0, CONTEXT_LIST_LIMIT)

/** Shapes what the shared gathering found into the wire answer. */
export function buildContextReport(input: {
	readonly sessionId: string
	readonly detail: ContextDetail
	readonly figures: ContextFigures
	readonly limits: ContextLimits
	readonly setting?: ContextAutoCompactSetting
	/** The breakdown of the model's whole window; the limits are applied here. */
	readonly gathering: ContextGathering
	readonly stored?: 'record' | 'estimate'
}): ContextReport {
	const { breakdown, mcp, deferredBuiltIn, deferredMcp, memory, skillSizes, agentSizes } =
		input.gathering
	const { figures } = input
	const modelWindow = breakdown.windowTokens
	const windowTokens = limitedWindow(modelWindow, input.limits.sizeTokens)
	// What is sent whatever the conversation holds, which the trigger leaves room around.
	const others = breakdown.categories.reduce(
		(sum, row) => sum + (row.kind === 'used' && row.id !== 'messages' ? row.tokens : 0),
		0,
	)
	const threshold = input.limits.enabled
		? summaryThreshold(modelWindow, input.limits, figures.providerCompactTokens, others)
		: undefined
	// Off, the breakdown keeps its small reserve for a summary asked for by hand.
	const bufferTokens =
		threshold === undefined ? breakdown.bufferTokens : Math.max(0, windowTokens - threshold)
	// The breakdown held the messages under its own reserve. Where less is in force, they get that
	// room back, or what is left would read as free while it is full.
	const clipped = breakdown.categories.find((row) => row.id === 'messages')?.tokens ?? 0
	const messages = Math.max(
		clipped,
		Math.min(
			breakdown.totalTokens - others,
			modelWindow - others - Math.min(bufferTokens, breakdown.bufferTokens),
		),
	)
	const free = Math.max(0, windowTokens - others - messages - bufferTokens)
	const windowSource = windowTokens < modelWindow ? 'config' : figures.windowSource
	const lists: ContextReportList | undefined =
		input.detail === 'full'
			? {
					mcpTools: bySize(
						mcp.map((tool) => ({
							name: toolLabel(tool.name, tool.server ?? ''),
							server: tool.server ?? '',
							tokens: tool.tokens,
						})),
					),
					deferredTools: bySize(
						[...deferredBuiltIn, ...deferredMcp].map((tool) => ({
							name: tool.server === undefined ? tool.name : toolLabel(tool.name, tool.server),
							...(tool.server === undefined ? {} : { server: tool.server }),
							tokens: tool.tokens,
						})),
					),
					skills: bySize(
						skillSizes.map(({ skill, tokens }) => ({
							name: skill.name,
							source: skill.source,
							tokens,
						})),
					),
					agents: bySize(
						agentSizes.map(({ agent, tokens }) => ({
							name: agent.name,
							source: agent.source,
							tokens,
						})),
					),
					memoryFiles: bySize(memory.map((file) => ({ label: file.label, tokens: file.tokens }))),
				}
			: undefined
	const approximate =
		input.stored !== undefined ||
		figures.measuredBy !== 'provider' ||
		figures.sizeOutOfDate === true
	return {
		sessionId: input.sessionId,
		detail: input.detail,
		...(figures.measuredBy ? { measuredBy: figures.measuredBy } : {}),
		windowTokens,
		...(windowSource ? { windowSource } : {}),
		totalTokens: breakdown.totalTokens,
		percentage: windowTokens > 0 ? Math.round((breakdown.totalTokens / windowTokens) * 100) : 0,
		autoCompact: {
			enabled: input.limits.enabled,
			bufferTokens,
			...(threshold !== undefined ? { thresholdTokens: threshold } : {}),
			...(input.setting ? { setting: input.setting } : {}),
		},
		categories: breakdown.categories
			.filter(({ kind }) => kind !== 'buffer' || bufferTokens > 0)
			.map(({ id, name, tokens, kind }) => ({
				id,
				name,
				tokens: Math.round(
					kind === 'buffer'
						? bufferTokens
						: kind === 'free'
							? free
							: id === 'messages'
								? messages
								: tokens,
				),
				kind,
			})),
		...(lists ? { lists } : {}),
		...(figures.sizeOutOfDate ? { sizeOutOfDate: true } : {}),
		approximate,
		...(input.stored ? { stored: input.stored } : {}),
	}
}
