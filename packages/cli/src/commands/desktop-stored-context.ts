import type { Message, SessionRecord } from '@namzu/sdk'

import { loadConfig } from '../config/load.js'
import { fixedAutoCompactWindow } from '../config/setting-layers.js'
import { autoCompactChoice } from '../integrations/compaction/auto-compact-choice.js'
import { gatherContext } from '../integrations/sessions/context-gather.js'
import { storedContext } from '../integrations/sessions/stored-context.js'
import {
	type ContextAutoCompactSetting,
	type ContextDetail,
	type ContextLimits,
	type ContextReport,
	buildContextReport,
} from './desktop-context.js'

/**
 * What the settings say limits a window of `modelWindow` tokens, for a conversation no engine
 * holds. A config that cannot be read leaves the engine's defaults.
 */
export function savedContextLimits(input: {
	readonly cwd: string
	readonly modelKey: string | undefined
	readonly modelWindow: number
}): ContextLimits {
	try {
		const config = loadConfig({ cwd: input.cwd })
		const reading = autoCompactChoice({
			saved: config.compaction,
			byModel: config.autoCompactByModel,
			modelKey: input.modelKey,
			modelWindow: input.modelWindow,
			fixedTokens: fixedAutoCompactWindow({ env: process.env, cwd: input.cwd }),
		})
		const percent = config.compaction?.autoCompactPercent
		return {
			enabled: reading.enabled,
			...(percent !== undefined ? { percent } : {}),
			...(reading.sizeTokens !== undefined ? { sizeTokens: reading.sizeTokens } : {}),
			...(reading.byDefault ? { byDefault: true } : {}),
		}
	} catch {
		return { enabled: true }
	}
}

/**
 * The context panel's answer for a conversation no engine holds: the last count the log
 * recorded, or an estimate from the stored messages where the model's window is known.
 * Null when neither exists, so the panel says "not counted yet" instead of guessing.
 * The breakdown by part is empty (no system prompt or tool list is read without an engine);
 * only the total and the free room are drawn.
 */
export async function storedContextReport(input: {
	readonly sessionId: string
	readonly detail: ContextDetail
	readonly records: readonly SessionRecord[]
	readonly messages: readonly Message[]
	/** What holds for the conversation at a window of this size; absent means the engine's defaults. */
	readonly limitsAt?: (modelWindow: number) => {
		readonly limits: ContextLimits
		readonly setting?: ContextAutoCompactSetting
	}
}): Promise<ContextReport | null> {
	const stored = storedContext(input.records, input.messages)
	if (!stored) return null
	const { limits, setting } = input.limitsAt?.(stored.windowTokens) ?? {
		limits: { enabled: true },
		setting: undefined,
	}
	const gathering = await gatherContext({
		context: {
			tokens: stored.tokens,
			windowTokens: stored.windowTokens,
			measured: stored.measuredBy === 'provider',
			...(stored.windowSource ? { windowSource: stored.windowSource } : {}),
		},
		autoCompact: limits.enabled,
		tools: [],
		messages: [],
		instructionFiles: [],
		mcpInstructions: [],
		skills: [],
		agents: [],
		displayPath: (path) => path,
	})
	return buildContextReport({
		sessionId: input.sessionId,
		detail: input.detail,
		figures: {
			tokens: stored.tokens,
			windowTokens: stored.windowTokens,
			measuredBy: stored.measuredBy,
			...(stored.windowSource ? { windowSource: stored.windowSource } : {}),
			...(stored.sizeOutOfDate ? { sizeOutOfDate: true } : {}),
			...(stored.providerCompactTokens !== undefined
				? { providerCompactTokens: stored.providerCompactTokens }
				: {}),
			version: 0,
		},
		limits,
		...(setting ? { setting } : {}),
		gathering,
		stored: stored.fromRecord ? 'record' : 'estimate',
	})
}
