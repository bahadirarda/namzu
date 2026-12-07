import { describe, expect, it } from 'vitest'

import {
	DEFAULT_ASSUMED_CONTEXT_WINDOW,
	lookupContextWindow,
	resolveContextWindow,
	resolveTriggerThreshold,
} from '../context-window.js'

const trigger = (window: number, fixed?: number, maxOutput?: number) =>
	Math.round(window * resolveTriggerThreshold(undefined, window, maxOutput, undefined, fixed))

describe('the trigger leaves the conversation room after the fixed prompt', () => {
	it('is unchanged when nothing says how large the fixed prompt is', () => {
		expect(trigger(64_000)).toBe(32_000)
		expect(trigger(200_000)).toBe(167_000)
		expect(trigger(1_000_000)).toBe(967_000)
	})

	it('keeps half of what is left after the fixed prompt for the conversation', () => {
		// 64k window, 23k fixed (a system prompt and 21 tool definitions): 23k + half of 41k.
		expect(trigger(64_000, 23_000)).toBe(43_500)
		// The old trigger left 9k tokens of conversation; this one leaves 20.5k.
		expect(trigger(64_000, 23_000) - 23_000).toBeGreaterThan(2 * (32_000 - 23_000))
	})

	it('never reaches into the room the reply needs', () => {
		// 60k window, 50k fixed: half of what is left would be 55k; the reply keeps its 20k.
		expect(trigger(60_000, 50_000)).toBe(40_000)
	})

	it('leaves a large window alone: its own rule is already past the floor', () => {
		expect(trigger(1_000_000, 23_000)).toBe(967_000)
		expect(trigger(200_000, 23_000)).toBe(167_000)
	})

	it('is not asked of a trigger the host set', () => {
		expect(resolveTriggerThreshold(0.8, 64_000, undefined, undefined, 23_000)).toBe(0.8)
	})

	it('scales with an auto-compact window the same way', () => {
		// A 100k auto-compact window on a 1M model, 60k fixed: 60k + 20k = 80k of the 100k, as a 1M fraction.
		const fraction = resolveTriggerThreshold(undefined, 1_000_000, 8_000, 100_000, 60_000)
		expect(Math.round(fraction * 1_000_000)).toBe(80_000)
	})
})

describe('a model the table half-knows is no longer a tiny window', () => {
	it('gives a Qwen id 128k, not 32k', () => {
		expect(lookupContextWindow('qwen3-coder-480b')).toBe(131_072)
	})

	it('gives an unknown id the 128k default, never less', () => {
		expect(resolveContextWindow(undefined, 'a-model-no-table-knows')).toEqual({
			tokens: DEFAULT_ASSUMED_CONTEXT_WINDOW,
			source: 'default',
		})
		expect(DEFAULT_ASSUMED_CONTEXT_WINDOW).toBeGreaterThanOrEqual(128_000)
	})

	it('lets what the provider stated beat the table, and a host setting beat both', () => {
		expect(resolveContextWindow(undefined, 'deepseek-chat', 262_144)).toEqual({
			tokens: 262_144,
			source: 'provider',
		})
		expect(resolveContextWindow(500_000, 'deepseek-chat', 262_144)).toEqual({
			tokens: 500_000,
			source: 'config',
		})
	})
})
