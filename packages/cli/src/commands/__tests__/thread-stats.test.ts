import type { SessionRecord } from '@namzu/sdk'
import { describe, expect, it } from 'vitest'
import { threadStatsOf } from '../desktop-host.js'

const record = (fields: Record<string, unknown>) => fields as unknown as SessionRecord

describe('the totals a saved thread shows', () => {
	it('count each call once, however many times the log announced it', () => {
		const records = [
			record({ type: 'tool_executing', turnId: 't1', toolUseId: 'a' }),
			record({ type: 'tool_executing', turnId: 't1', toolUseId: 'a' }),
			record({ type: 'tool_completed', turnId: 't1', toolUseId: 'a' }),
			record({ type: 'tool_executing', turnId: 't1', toolUseId: 'b' }),
			record({ type: 'tool_completed', turnId: 't1', toolUseId: 'b' }),
			record({ type: 'turn_completed', turnId: 't1', settlement: { durationMs: 6000 } }),
		]
		expect(threadStatsOf(records, 100)).toEqual({ toolCalls: 2, tokens: 100, durationMs: 6000 })
	})
})
