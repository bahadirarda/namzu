/**
 * What a conversation's log says about its own context, read without an
 * engine. The desktop host (for a conversation it has not loaded) and the
 * terminal's resume both call this, so a reopened conversation shows the last
 * figures it had instead of "not counted yet".
 *
 * The log is the one owner of these figures: nothing here is copied anywhere
 * else, and a live notice from the engine always replaces what is read here.
 */

import {
	type Message,
	type SessionEvent,
	type SessionRecord,
	analyzeContextUsage,
	lookupContextWindow,
	stripModelWindowSuffix,
} from '@namzu/sdk'

import { createContextTracker } from '../../commands/desktop-context.js'
import { autoCompactModelKey } from '../compaction/auto-compact-choice.js'

export interface StoredContext {
	/** The conversation's size in tokens. */
	readonly tokens: number
	readonly windowTokens: number
	/** `provider` when the AI service counted it, `estimate` otherwise. */
	readonly measuredBy: 'provider' | 'estimate'
	readonly windowSource?: 'config' | 'provider' | 'model-table' | 'default'
	/** True when the figure was read from the log; false when it was estimated from the messages. */
	readonly fromRecord: boolean
	/** A shortening rewrote the history after the last count from the AI service. */
	readonly sizeOutOfDate?: boolean
	/** See `ContextFigures.providerCompactTokens`. */
	readonly providerCompactTokens?: number
}

/** The figure a history read carries so the context ring can be drawn before any reply. */
export function historyUsage(stored: StoredContext) {
	return {
		contextTokens: stored.tokens,
		contextWindowTokens: stored.windowTokens,
		measuredBy: stored.measuredBy,
		fromRecord: stored.fromRecord,
		...(stored.sizeOutOfDate ? { sizeOutOfDate: true } : {}),
	}
}

/**
 * What a log's records say about its context, reduced record by record, so it can be kept and
 * advanced over what a log appends instead of being worked out from byte 0 again. The one
 * reduction behind every figure below.
 */
export class StoredContextFold {
	readonly #tracker = createContextTracker()
	#model: string | undefined
	/** `settingsKey` of the usage records since the last turn started, the latest last. */
	#keys: string[] = []

	apply(record: SessionRecord): void {
		this.#tracker.observe(STORED, record as unknown as SessionEvent)
		if (record.type === 'turn_started') {
			this.#keys = []
			if (record.config.model) this.#model = record.config.model
		} else if (record.type === 'token_usage_updated') {
			const { settingsKey } = record as { settingsKey?: unknown }
			if (typeof settingsKey !== 'string') return
			this.#keys = this.#keys.filter((key) => key !== settingsKey)
			this.#keys.push(settingsKey)
		} else if (
			// A summary made between replies, by hand or while idle, reports no usage of its own:
			// the size is the last count less what it shed.
			record.type === 'compaction' &&
			record.turnId === undefined &&
			record.strategy !== 'fork'
		) {
			this.#tracker.shed(STORED, record.tokensBefore - record.tokensAfter, record.tokensAfter)
		}
	}

	/** The model the log last started a turn with, if any. */
	get model(): string | undefined {
		return this.#model
	}

	/** The key the last turn's own usage records name for that model, if the engine wrote one. */
	loggedModelKey(): string | undefined {
		if (!this.#model) return undefined
		const suffix = `/${stripModelWindowSuffix(this.#model)}`
		for (let index = this.#keys.length - 1; index >= 0; index--) {
			const key = this.#keys[index]
			if (key?.endsWith(suffix)) return key
		}
		return undefined
	}

	/** The last figures the log itself holds; `null` when it holds no count to stand on. */
	recorded(): StoredContext | null {
		const figures = this.#tracker.figures(STORED)
		if (!figures?.windowTokens || !(figures.windowTokens > 0) || figures.tokens === undefined) {
			return null
		}
		return {
			tokens: figures.tokens,
			windowTokens: figures.windowTokens,
			measuredBy: figures.measuredBy ?? 'estimate',
			...(figures.windowSource ? { windowSource: figures.windowSource } : {}),
			fromRecord: true,
			...(figures.sizeOutOfDate ? { sizeOutOfDate: true } : {}),
			...(figures.providerCompactTokens !== undefined
				? { providerCompactTokens: figures.providerCompactTokens }
				: {}),
		}
	}

	/** The window the usage records named, with or without a count beside it. */
	window(): Pick<StoredContext, 'windowSource'> & { readonly windowTokens?: number } {
		const figures = this.#tracker.figures(STORED)
		return {
			...(figures?.windowTokens ? { windowTokens: figures.windowTokens } : {}),
			...(figures?.windowSource ? { windowSource: figures.windowSource } : {}),
		}
	}
}

/** The one conversation a fold's tracker knows. */
const STORED = 'stored'

function foldOf(records: readonly SessionRecord[]): StoredContextFold {
	const fold = new StoredContextFold()
	for (const record of records) fold.apply(record)
	return fold
}

/** The model the log last started a turn with, if any. */
export function lastStoredModel(records: readonly SessionRecord[]): string | undefined {
	for (let index = records.length - 1; index >= 0; index--) {
		const record = records[index]
		if (record?.type === 'turn_started' && record.config.model) return record.config.model
	}
	return undefined
}

/**
 * `provider/model` of the last turn: as its usage records name it, else, for a log written before
 * they did, from the reply that names its provider; undefined where no reply of that model is in
 * the history.
 */
export function lastStoredModelKey(
	records: readonly SessionRecord[],
	messages: readonly Message[],
): string | undefined {
	const fold = foldOf(records)
	const logged = fold.loggedModelKey()
	if (logged) return logged
	const model = fold.model
	for (let index = messages.length - 1; index >= 0; index--) {
		const message = messages[index]
		if (message?.role !== 'assistant' || message.source?.type !== 'model') continue
		const { providerId, model: answered } = message.source
		if (model && stripModelWindowSuffix(model) !== stripModelWindowSuffix(answered))
			return undefined
		return autoCompactModelKey(providerId, answered)
	}
	return undefined
}

/**
 * The last context figures the log holds. With none, an estimate from the
 * stored messages, but only where the model's window is known; otherwise
 * `null`, so a caller says "not counted yet" rather than guessing.
 */
export function storedContext(
	records: readonly SessionRecord[],
	messages: readonly Message[],
): StoredContext | null {
	const fold = foldOf(records)
	const recorded = fold.recorded()
	if (recorded) return recorded
	if (messages.length === 0) return null
	const named = fold.window()
	const windowTokens = named.windowTokens ?? lookupContextWindow(fold.model)
	if (!windowTokens || windowTokens <= 0) return null
	const breakdown = analyzeContextUsage({
		windowTokens,
		windowSource: 'auto',
		autoCompact: true,
		messages,
	})
	return {
		tokens: Math.round(breakdown.totalTokens),
		windowTokens,
		measuredBy: 'estimate',
		windowSource: named.windowTokens ? (named.windowSource ?? 'model-table') : 'model-table',
		fromRecord: false,
	}
}

export type StoredTurnStatus = 'completed' | 'cancelled' | 'failed' | 'paused' | 'interrupted'

/**
 * How the conversation's last turn ended. A log that stops inside a turn (no
 * completion, no failure, no pause after its start) is `interrupted`: the
 * process that wrote it is gone, which is what a crash or a kill leaves.
 * `undefined` when no turn ever started.
 */
export function lastTurnStatus(records: readonly SessionRecord[]): StoredTurnStatus | undefined {
	let status: StoredTurnStatus | undefined
	for (const record of records) {
		if (record.type === 'turn_started' || record.type === 'turn_resuming') status = 'interrupted'
		else if (record.type === 'turn_paused') status = 'paused'
		else if (record.type === 'turn_failed') status = 'failed'
		else if (record.type === 'turn_completed')
			status = record.settlement.status === 'cancelled' ? 'cancelled' : 'completed'
	}
	return status
}
