import { describe, expect, it, vi } from 'vitest'

import { createToolPresenter } from '../../registry/tool/presentation.js'
import { fixtureId } from '../../test-support/ids.js'
import { ToolManager } from '../../toolsets/manager.js'
import type { SessionEvent } from '../../types/session/events.js'
import { toAcpSessionUpdate, toAcpStopReason, toAcpTurnFailure } from './update.js'

/**
 * The mapping, as a pure function over one event.
 *
 * Mirrors `bridge/sse/mapper.test.ts` and exists for the same reason: the
 * server's own tests reach this through a whole handshake, which proves the
 * two arms they happen to use and says nothing about the other eight. A
 * mapper is a table, and a table is tested entry by entry.
 */

const SID = fixtureId.session('acp')
const TID = fixtureId.turn('acp')
const MID = fixtureId.message('a')
const presenter = createToolPresenter(new ToolManager({ toolsets: [], messages: () => [] }))

describe('what this protocol has a word for', () => {
	it('maps a text delta to an assistant chunk', () => {
		expect(
			toAcpSessionUpdate(
				{
					type: 'text_delta',
					sessionId: SID,
					turnId: TID,
					iteration: 0,
					messageId: MID,
					text: 'hi',
				} as SessionEvent,
				presenter,
			),
		).toEqual({
			kind: 'agent_message_chunk',
			text: 'hi',
			messageId: MID,
			turnId: TID,
			iteration: 0,
		})
	})

	it('carries the sources of a completed message and omits an empty list', () => {
		const event = {
			type: 'message_completed',
			sessionId: SID,
			turnId: TID,
			iteration: 0,
			messageId: MID,
			stopReason: 'end_turn',
			content: 'It opens at nine.',
		} as SessionEvent
		const citation = {
			citedText: 'Opens at nine.',
			documentIndex: 0,
			sourceKind: 'web' as const,
			url: 'https://example.org/park',
			location: { kind: 'web' as const },
		}
		expect(
			toAcpSessionUpdate({ ...event, citations: [citation] } as SessionEvent, presenter),
		).toMatchObject({
			kind: 'agent_message',
			citations: [citation],
		})
		expect(
			toAcpSessionUpdate({ ...event, citations: [] } as SessionEvent, presenter),
		).not.toHaveProperty('citations')
	})

	it('maps a reasoning delta to a THOUGHT chunk, not an assistant one', () => {
		// Kept apart because a client renders them differently — folded, dimmed,
		// or not at all. Collapsing the two would put the model's scratch work
		// in the answer.
		expect(
			toAcpSessionUpdate(
				{
					type: 'reasoning_delta',
					sessionId: SID,
					turnId: TID,
					iteration: 0,
					messageId: MID,
					blockIndex: 0,
					text: 'weighing it',
				} as SessionEvent,
				presenter,
			),
		).toEqual({
			kind: 'agent_thought_chunk',
			text: 'weighing it',
			messageId: MID,
			turnId: TID,
			iteration: 0,
			blockId: `${MID}:0`,
		})
	})

	it('maps a tool call to pending, carrying the provider tool-use id', () => {
		const update = toAcpSessionUpdate(
			{
				type: 'tool_executing',
				sessionId: SID,
				turnId: TID,
				toolUseId: 'toolu_7',
				toolName: 'read_file',
				input: { path: 'a.txt' },
			} as SessionEvent,
			presenter,
		)
		expect(update).toMatchObject({
			kind: 'tool_call',
			toolCallId: 'toolu_7',
			status: 'pending',
		})
	})

	it('hands a write its whole content on the first update, and no other call', () => {
		const written = (toolName: string, input: unknown) =>
			(
				toAcpSessionUpdate(
					{
						type: 'tool_executing',
						sessionId: SID,
						turnId: TID,
						toolUseId: 'toolu_8',
						toolName,
						input,
					} as SessionEvent,
					presenter,
				) as { written?: string }
			).written
		expect(written('write', { path: 'a.txt', content: 'one\ntwo\n' })).toBe('one\ntwo\n')
		expect(written('write', { path: 'a.txt', newStr: 'alias' })).toBe('alias')
		expect(written('edit', { path: 'a.txt', content: 'x' })).toBeUndefined()
		// Too long to carry whole: left out, never cut.
		expect(written('write', { path: 'a.txt', content: 'x'.repeat(64 * 1024 + 1) })).toBeUndefined()
	})

	it('carries the addresses of a finished web search, and none before it finished', () => {
		const sources = [{ url: 'https://example.org/a', title: 'A' }, { url: 'not an address' }]
		const update = (status: 'running' | 'completed' | 'failed') =>
			toAcpSessionUpdate(
				{
					type: 'hosted_tool',
					sessionId: SID,
					turnId: TID,
					iteration: 0,
					tool: { id: 's1', name: 'web_search', status, query: 'q', results: 2, sources },
				} as SessionEvent,
				presenter,
			) as { sources?: unknown }
		expect(update('completed').sources).toEqual([{ url: 'https://example.org/a', title: 'A' }])
		expect(update('running').sources).toBeUndefined()
		expect(update('failed').sources).toBeUndefined()
	})

	it('bounds the addresses a search tool reports about itself', () => {
		const update = toAcpSessionUpdate(
			{
				type: 'tool_completed',
				sessionId: SID,
				turnId: TID,
				toolUseId: 'toolu_9',
				toolName: 'web_search',
				result: 'x',
				isError: false,
				facts: {
					kind: 'search_sources',
					sources: [{ url: 'https://example.org/a', title: 'A' }, { url: 'file:///etc/hosts' }],
				},
			} as SessionEvent,
			presenter,
		) as { facts?: unknown }
		expect(update.facts).toEqual({
			kind: 'search_sources',
			sources: [{ url: 'https://example.org/a', title: 'A' }],
		})
	})

	it('maps a completed tool call by isError, the field the event carries', () => {
		const ok = toAcpSessionUpdate(
			{
				type: 'tool_completed',
				sessionId: SID,
				turnId: TID,
				toolUseId: 'toolu_7',
				toolName: 'read_file',
				result: 'contents',
			} as SessionEvent,
			presenter,
		)
		const failed = toAcpSessionUpdate(
			{
				type: 'tool_completed',
				sessionId: SID,
				turnId: TID,
				toolUseId: 'toolu_8',
				toolName: 'read_file',
				result: 'nope',
				isError: true,
			} as SessionEvent,
			presenter,
		)
		expect(ok).toMatchObject({ status: 'completed' })
		expect(failed).toMatchObject({ status: 'failed' })
	})

	it("carries a finished call's facts beside its view and leaves them off when there are none", () => {
		const facts = { kind: 'command', exitCode: 3 } as const
		const withFacts = toAcpSessionUpdate(
			{
				type: 'tool_completed',
				sessionId: SID,
				turnId: TID,
				toolUseId: 'toolu_9',
				toolName: 'bash',
				result: 'STDERR:\nboom',
				isError: true,
				facts,
			} as SessionEvent,
			presenter,
		)
		const without = toAcpSessionUpdate(
			{
				type: 'tool_completed',
				sessionId: SID,
				turnId: TID,
				toolUseId: 'toolu_10',
				toolName: 'bash',
				result: 'ok',
			} as SessionEvent,
			presenter,
		)
		expect(withFacts).toMatchObject({ facts })
		expect(without).not.toHaveProperty('facts')
	})

	it('shows provider-hosted web activity without turning it into a local tool request', () => {
		const hosted = (tool: {
			id: string
			name: 'web_search'
			status: 'running' | 'completed' | 'failed'
			query?: string
			url?: string
			results?: number
		}) =>
			toAcpSessionUpdate(
				{ type: 'hosted_tool', sessionId: SID, turnId: TID, iteration: 0, tool },
				presenter,
			)
		const running = hosted({ id: 'hosted-search', name: 'web_search', status: 'running' })
		expect(running).toEqual({
			kind: 'tool_call',
			toolCallId: 'provider-hosted-web-search:0:hosted-search',
			title: 'Web search',
			status: 'pending',
			view: { kind: 'generic', label: '', presentation: 'activity' },
		})
		expect(
			hosted({
				id: 'hosted-search',
				name: 'web_search',
				status: 'completed',
				query: '  agent\n  runtime  ',
				results: 2,
			}),
		).toEqual({
			...running,
			status: 'completed',
			view: {
				kind: 'generic',
				label: 'Web search: agent runtime · 2 sources',
				presentation: 'activity',
			},
		})
		expect(
			hosted({
				id: 'hosted-page',
				name: 'web_search',
				status: 'failed',
				url: 'https://example.test/page',
			}),
		).toEqual({
			kind: 'tool_call',
			toolCallId: 'provider-hosted-web-search:0:hosted-page',
			title: 'Web fetch',
			status: 'failed',
			view: {
				kind: 'generic',
				label: 'Web fetch: https://example.test/page failed',
				presentation: 'activity',
			},
		})
		expect(hosted({ id: 'hosted-empty', name: 'web_search', status: 'completed' })).toHaveProperty(
			'view.label',
			'Web search',
		)
	})

	it('preserves a completed custom tool diff already presented with the real input and result', () => {
		const presentation = {
			kind: 'diff' as const,
			path: 'src/session.ts',
			before: 'old\n',
			after: 'new\n',
		}
		const fallback = vi.fn(presenter.presentResult)
		const update = toAcpSessionUpdate(
			{
				type: 'tool_completed',
				sessionId: SID,
				turnId: TID,
				toolUseId: 'custom-diff',
				toolName: 'plugin-change',
				result: 'Updated file',
				isError: false,
				presentation,
			},
			{ ...presenter, presentResult: fallback },
		)
		expect(update).toEqual({
			kind: 'tool_call',
			toolCallId: 'custom-diff',
			title: 'plugin-change',
			status: 'completed',
			view: presentation,
		})
		expect(fallback).not.toHaveBeenCalled()
	})

	it('renders a non-string tool result rather than dropping it', () => {
		// `result` is typed loosely enough to carry a non-string, and a mapper
		// that only handled the string case would hand a client an empty view
		// for a call that produced something.
		const update = toAcpSessionUpdate(
			{
				type: 'tool_completed',
				sessionId: SID,
				turnId: TID,
				toolUseId: 'toolu_9',
				toolName: 'count',
				result: 42,
			} as unknown as SessionEvent,
			presenter,
		)
		expect(JSON.stringify(update)).toContain('42')
	})

	it('renders a tool result of undefined as empty rather than the string "undefined"', () => {
		// A tool that returned nothing. `String(undefined)` puts the literal
		// word in front of the user, which reads as output the tool produced.
		const update = toAcpSessionUpdate(
			{
				type: 'tool_completed',
				sessionId: SID,
				turnId: TID,
				toolUseId: 'toolu_x',
				toolName: 'noop',
			} as unknown as SessionEvent,
			presenter,
		)
		expect(JSON.stringify(update)).not.toContain('undefined')
	})

	it('maps a completed turn to a turn boundary carrying the reason', () => {
		expect(
			toAcpSessionUpdate(
				{
					type: 'turn_completed',
					sessionId: SID,
					turnId: TID,
					stopReason: 'end_turn',
				} as SessionEvent,
				presenter,
			),
		).toEqual({ kind: 'turn_ended', stopReason: 'end_turn', reason: 'end_turn', turnId: TID })
	})

	it('keeps the panel report with its own settled turn only', () => {
		const event = {
			type: 'turn_completed',
			sessionId: SID,
			turnId: TID,
			stopReason: 'end_turn',
			result: 'App is in front.',
			panelReport: 'app',
		} as SessionEvent
		expect(toAcpSessionUpdate(event, presenter)).toMatchObject({
			kind: 'turn_ended',
			turnId: TID,
			panelReport: 'app',
			result: 'App is in front.',
		})
		for (const patch of [{ stopReason: 'cancelled' }, { turnId: undefined }]) {
			expect(
				toAcpSessionUpdate({ ...event, ...patch } as SessionEvent, presenter),
			).not.toHaveProperty('panelReport')
		}
	})

	it('only forwards field readback for one successful window operation', () => {
		const event = {
			type: 'turn_completed',
			sessionId: SID,
			turnId: TID,
			stopReason: 'end_turn',
			result: 'Draft inserted.',
			panelReport: 'window',
			panelDraftInserted: true,
		}
		expect(toAcpSessionUpdate(event as SessionEvent, presenter)).toMatchObject({
			panelDraftInserted: true,
		})
		for (const patch of [
			{ panelReport: 'app' },
			{ panelEffect: 'selected' },
			{ panelToggleOff: true },
			{ panelAppFrontmost: true },
			{ stopReason: 'cancelled' },
			{ turnId: undefined },
			{ error: 'broken' },
			{ result: '' },
		]) {
			const result = toAcpSessionUpdate({ ...event, ...patch } as SessionEvent, presenter)
			for (const key of [
				'panelDraftInserted',
				'panelToggleOff',
				'panelAppFrontmost',
				'panelEffect',
			])
				expect(result).not.toHaveProperty(key)
		}
	})

	it('forwards frontmost evidence only for a successful, unambiguous app report', () => {
		const event = {
			type: 'turn_completed',
			sessionId: SID,
			turnId: TID,
			stopReason: 'end_turn',
			result: 'OpenCode is in front.',
			panelReport: 'app',
			panelAppFrontmost: true,
			panelAppName: 'OpenCode',
		} as SessionEvent
		for (const patch of [{ panelEffect: 'selected' }, { panelToggleOff: true }]) {
			const mixed = toAcpSessionUpdate(
				{ ...event, panelReport: 'window', ...patch } as SessionEvent,
				presenter,
			)
			for (const key of ['panelAppFrontmost', 'panelAppName', 'panelEffect', 'panelToggleOff'])
				expect(mixed).not.toHaveProperty(key)
		}
		expect(toAcpSessionUpdate(event, presenter)).toMatchObject({
			kind: 'turn_ended',
			turnId: TID,
			panelReport: 'app',
			panelAppFrontmost: true,
			panelAppName: 'OpenCode',
		})
		for (const panelAppName of ['90s Studio', 'İş & Araçlar_1.2+-', 'A'.repeat(64)]) {
			const update = toAcpSessionUpdate({ ...event, panelAppName } as SessionEvent, presenter)
			expect(update).toMatchObject({ panelAppFrontmost: true, panelAppName })
		}
		for (const panelAppName of [
			undefined,
			null,
			23,
			'',
			' App',
			'App ',
			'App\n',
			'App\r\n',
			'App\u2028',
			'App\tName',
			'.Hidden',
			'App/Other',
			'A'.repeat(65),
		]) {
			const update = toAcpSessionUpdate({ ...event, panelAppName } as SessionEvent, presenter)
			expect(update).toHaveProperty('panelAppFrontmost', true)
			expect(update).not.toHaveProperty('panelAppName')
		}
		for (const patch of [
			{ stopReason: 'cancelled' },
			{ stopReason: undefined },
			{ turnId: undefined },
			{ turnId: '' },
			{ turnId: ' ' },
			{ panelReport: undefined },
			{ panelReport: 'window' },
			{ result: undefined },
			{ result: '' },
			{ result: '  ' },
			{ error: 'failed' },
			{ panelEffect: 'selected' },
			{ panelToggleOff: true },
			{ panelDraftInserted: true },
			{ panelAppFrontmost: false },
			{ panelAppFrontmost: undefined },
			{ panelAppFrontmost: 'true' },
			{ type: 'turn_failed', error: 'failed' },
			{ type: 'turn_paused', reason: 'paused' },
		]) {
			const update = toAcpSessionUpdate({ ...event, ...patch } as SessionEvent, presenter)
			expect(update).not.toHaveProperty('panelAppFrontmost')
			expect(update).not.toHaveProperty('panelAppName')
		}
	})

	it.each(['selected', 'opened'] as const)(
		'forwards a verified %s effect only for a completed window turn',
		(panelEffect) => {
			const event = {
				type: 'turn_completed',
				sessionId: SID,
				turnId: TID,
				stopReason: 'end_turn',
				result: 'Verified result',
				panelReport: 'window',
				panelEffect,
			} as SessionEvent
			expect(toAcpSessionUpdate(event, presenter)).toMatchObject({
				kind: 'turn_ended',
				turnId: TID,
				panelReport: 'window',
				panelEffect,
			})
			for (const patch of [
				{ stopReason: 'cancelled' },
				{ turnId: undefined },
				{ panelReport: undefined },
				{ panelReport: 'app' },
				{ panelEffect: undefined },
				{ panelEffect: 'delivered' },
			]) {
				expect(
					toAcpSessionUpdate({ ...event, ...patch } as SessionEvent, presenter),
				).not.toHaveProperty('panelEffect')
			}
		},
	)

	it('only forwards explicit off evidence for its completed, unambiguous window turn', () => {
		const event = {
			type: 'turn_completed',
			sessionId: SID,
			turnId: TID,
			stopReason: 'end_turn',
			result: 'Control turned off.',
			panelReport: 'window',
			panelToggleOff: true,
		} as SessionEvent
		expect(toAcpSessionUpdate(event, presenter)).toMatchObject({
			kind: 'turn_ended',
			panelReport: 'window',
			panelToggleOff: true,
		})
		for (const patch of [
			{ stopReason: 'cancelled' },
			{ turnId: undefined },
			{ panelReport: undefined },
			{ panelReport: 'app' },
			{ panelEffect: 'selected' },
			{ panelToggleOff: false },
			{ panelToggleOff: undefined },
			{ panelToggleOff: 'true' },
		]) {
			expect(
				toAcpSessionUpdate({ ...event, ...patch } as SessionEvent, presenter),
			).not.toHaveProperty('panelToggleOff')
		}
	})

	it('maps a failed turn to a turn boundary of error', () => {
		expect(
			toAcpSessionUpdate(
				{
					type: 'turn_failed',
					sessionId: SID,
					turnId: TID,
					error: 'boom',
				} as SessionEvent,
				presenter,
			),
		).toEqual({
			kind: 'turn_ended',
			stopReason: 'error',
			reason: 'error',
			turnId: TID,
			error: 'boom',
		})
	})
})

describe('progress and failure details', () => {
	it('keeps progress on the existing call shape without widening the update vocabulary', () => {
		const update = toAcpSessionUpdate(
			{
				type: 'tool_progress',
				sessionId: SID,
				turnId: TID,
				toolUseId: 'p',
				toolName: 'custom-tool',
				message: 'Compiled 4 of 8 files',
				fraction: 0.5,
			} as SessionEvent,
			presenter,
		)
		expect(update).toMatchObject({
			kind: 'tool_call',
			toolCallId: 'p',
			status: 'pending',
			progress: { message: 'Compiled 4 of 8 files', fraction: 0.5 },
		})
		expect(update).not.toHaveProperty('progress.output')
	})
	it('caps each projected output stream', () => {
		const lines = Array.from({ length: 210 }, () => 'ğ界😀'.repeat(100))
		const update = toAcpSessionUpdate(
			{
				type: 'tool_progress',
				sessionId: SID,
				turnId: TID,
				toolUseId: 'p',
				toolName: 'bash',
				message: 'Running',
				output: { sequence: 3, stdout: { lines, omitted: 2 }, stderr: { lines, omitted: 0 } },
			} as SessionEvent,
			presenter,
		)
		if (update?.kind !== 'tool_call') throw new Error('Expected tool call')
		expect(update.progress?.output?.sequence).toBe(3)
		for (const stream of [update.progress?.output?.stdout, update.progress?.output?.stderr]) {
			expect(stream?.lines).toHaveLength(36)
			expect(Buffer.byteLength(stream?.lines.join('\n') ?? '')).toBeLessThanOrEqual(32768)
		}
		expect(update.progress?.output?.stdout.omitted).toBe(176)
		expect(Buffer.byteLength(JSON.stringify(update))).toBeLessThan(70 * 1024)
	})
	it('carries the actual turn failure to a peer', () => {
		expect(
			toAcpSessionUpdate(
				{
					type: 'turn_failed',
					sessionId: SID,
					turnId: TID,
					error: 'Provider is unavailable',
				} as SessionEvent,
				presenter,
			),
		).toEqual({
			kind: 'turn_ended',
			stopReason: 'error',
			reason: 'error',
			turnId: TID,
			error: 'Provider is unavailable',
		})
	})
})

describe('public message and reasoning lifecycle', () => {
	it('preserves actual public text-part identities and phases without inventing one', () => {
		const event = {
			type: 'text_delta' as const,
			sessionId: SID,
			turnId: TID,
			iteration: 2,
			messageId: MID,
			text: 'checking',
			textPart: { id: 'commentary-1', phase: 'commentary' as const },
		}
		expect(toAcpSessionUpdate(event, presenter)).toEqual({
			kind: 'agent_message_chunk',
			messageId: MID,
			turnId: TID,
			iteration: 2,
			text: 'checking',
			textPart: { id: 'commentary-1', phase: 'commentary' },
			phase: 'commentary',
		})
		const unphased = toAcpSessionUpdate({ ...event, textPart: { id: 'unphased' } }, presenter)
		expect(unphased).not.toHaveProperty('phase')
		expect(unphased).toHaveProperty('textPart', { id: 'unphased' })
	})

	it('carries settled final text and ordered original public items independently of raw commentary', () => {
		const commentary = { id: 'progress', phase: 'commentary' as const, text: 'I will check.' }
		const textParts = [
			commentary,
			{ id: 'answer', phase: 'final_answer' as const, text: 'Verified answer.' },
		]
		const update = toAcpSessionUpdate(
			{
				type: 'message_completed',
				sessionId: SID,
				turnId: TID,
				iteration: 2,
				messageId: MID,
				stopReason: 'end_turn',
				content: 'Verified answer.',
				textParts,
			},
			presenter,
		)
		expect(update).toEqual({
			kind: 'agent_message',
			status: 'completed',
			messageId: MID,
			turnId: TID,
			iteration: 2,
			stopReason: 'end_turn',
			content: 'Verified answer.',
			textParts,
		})
		commentary.text = 'mutated after mapping'
		expect(update).toHaveProperty('textParts.0.text', 'I will check.')
	})

	it('keeps a redacted reasoning block visible through boundaries without copying replay material', () => {
		const start = toAcpSessionUpdate(
			{
				type: 'reasoning_started',
				sessionId: SID,
				turnId: TID,
				iteration: 1,
				messageId: MID,
				blockIndex: 3,
				reasoningType: 'redacted_thinking',
				encrypted: 'private-encrypted',
			} as unknown as SessionEvent,
			presenter,
		)
		const end = toAcpSessionUpdate(
			{
				type: 'reasoning_completed',
				sessionId: SID,
				turnId: TID,
				iteration: 1,
				messageId: MID,
				blockIndex: 3,
				signed: true,
				text: 'private-completion',
				signature: 'private-signature',
				encrypted: 'private-encrypted',
			} as unknown as SessionEvent,
			presenter,
		)
		expect(start).toEqual({
			kind: 'agent_thought',
			status: 'pending',
			messageId: MID,
			turnId: TID,
			iteration: 1,
			blockId: `${MID}:3`,
		})
		expect(end).toEqual({ ...start, status: 'completed' })
		expect(JSON.stringify([start, end])).not.toContain('private')
	})

	it.each([
		['guardrail_rewritten', 'Corrected answer.', 'end_turn', 'end_turn'],
		['guardrail_blocked', '', 'output_guardrail', 'refused'],
	])(
		'carries authoritative %s output, including an empty blocked answer',
		(_source, result, reason, coarse) => {
			const update = toAcpSessionUpdate(
				{
					type: 'turn_completed',
					sessionId: SID,
					turnId: TID,
					result,
					stopReason: reason,
				} as SessionEvent,
				presenter,
			)
			expect(update).toEqual({
				kind: 'turn_ended',
				turnId: TID,
				stopReason: coarse,
				reason,
				result,
			})
		},
	)

	it('distinguishes a parked segment from an attributed cancellation', () => {
		expect(
			toAcpSessionUpdate(
				{
					type: 'turn_paused',
					sessionId: SID,
					turnId: TID,
					checkpointId: fixtureId.checkpoint('acp'),
					reason: 'awaiting_review',
				},
				presenter,
			),
		).toEqual({ kind: 'turn_ended', turnId: TID, stopReason: 'cancelled', reason: 'paused' })
	})

	it.each([
		{
			fault: {
				failure: {
					code: 'provider_error',
					message: 'zen — could not reach the provider: model "glm-5.3-flash": request timed out',
					retryable: true,
				},
			},
			typed: { retryable: true },
		},
		{
			fault: {
				providerError: {
					providerId: 'zen',
					kind: 'network',
					detail: 'request timed out',
				},
			},
			typed: { kind: 'network', providerId: 'zen', retryable: false },
		},
	])(
		'preserves a checkpointed provider failure explanation without calling the turn cancelled',
		({ fault, typed }) => {
			const reason = 'zen — could not reach the provider: model "glm-5.3-flash": request timed out'
			expect(
				toAcpSessionUpdate(
					{
						type: 'turn_paused',
						sessionId: SID,
						turnId: TID,
						checkpointId: fixtureId.checkpoint('acp'),
						reason,
						...fault,
					} as SessionEvent,
					presenter,
				),
			).toEqual({
				kind: 'turn_ended',
				turnId: TID,
				stopReason: 'cancelled',
				reason: 'paused',
				error: reason,
				failure: typed,
			})
		},
	)

	it('keeps an ordinary user cancellation free of a manufactured provider error', () => {
		expect(
			toAcpSessionUpdate(
				{
					type: 'turn_completed',
					sessionId: SID,
					turnId: TID,
					stopReason: 'cancelled',
					result: '',
				} as SessionEvent,
				presenter,
			),
		).toEqual({
			kind: 'turn_ended',
			turnId: TID,
			stopReason: 'cancelled',
			reason: 'cancelled',
			result: '',
		})
	})

	it('identifies the actual settled message rather than guessing from the last chunk', () => {
		expect(
			toAcpSessionUpdate(
				{
					type: 'turn_completed',
					sessionId: SID,
					turnId: TID,
					result: 'Corrected answer.',
					stopReason: 'end_turn',
					settlement: { resultMessageId: MID },
				} as SessionEvent,
				presenter,
			),
		).toHaveProperty('messageId', MID)
	})

	it('maps a provider retry to a wait a client can show, with no provider body', () => {
		expect(
			toAcpSessionUpdate(
				{
					type: 'provider_retry',
					sessionId: SID,
					turnId: TID,
					iteration: 1,
					attempt: 2,
					maxRetries: 5,
					delayMs: 6000,
					code: 'rate_limit',
					status: 429,
					serverDirected: true,
				} as SessionEvent,
				presenter,
			),
		).toEqual({
			kind: 'provider_retry',
			attempt: 2,
			maxRetries: 5,
			delayMs: 6000,
			status: 429,
			serverDirected: true,
			turnId: TID,
		})
	})

	it('says a try that waits for a connection is one', () => {
		expect(
			toAcpSessionUpdate(
				{
					type: 'provider_retry',
					sessionId: SID,
					turnId: TID,
					iteration: 1,
					attempt: 1,
					maxRetries: 10,
					delayMs: 30_000,
					code: 'network',
					serverDirected: false,
					waiting: 'connection',
				} as SessionEvent,
				presenter,
			),
		).toHaveProperty('waiting', 'connection')
	})

	it('says a retry made to resume a paused turn is one', () => {
		expect(
			toAcpSessionUpdate(
				{
					type: 'provider_retry',
					sessionId: SID,
					turnId: TID,
					iteration: 0,
					attempt: 1,
					maxRetries: 5,
					delayMs: 0,
					code: 'network',
					serverDirected: false,
				} as SessionEvent,
				presenter,
			),
		).toHaveProperty('resumed', true)
	})

	it('does not present a skipped call with the words of a call that ran', () => {
		expect(
			toAcpSessionUpdate(
				{
					type: 'tool_completed',
					sessionId: SID,
					turnId: TID,
					toolUseId: 'call',
					toolName: 'bash',
					result: 'skipped by a hook',
					skipped: true,
					presentation: { kind: 'generic', label: 'Ran the command' },
				} as unknown as SessionEvent,
				presenter,
			),
		).toMatchObject({ skipped: true, view: { kind: 'generic', label: 'Skipped bash' } })
	})

	it('says a connection lost part way cut the reply, and drops an impossible reset time', () => {
		const failed = (providerError: Record<string, unknown>) =>
			toAcpTurnFailure({ providerError: providerError as never })
		expect(failed({ providerId: 'p', kind: 'network', textShown: true })).toHaveProperty(
			'cutOff',
			true,
		)
		expect(failed({ providerId: 'p', kind: 'network' })).not.toHaveProperty('cutOff')
		expect(failed({ providerId: 'p', kind: 'throttle', retryAfterMs: 60_000 })).toHaveProperty(
			'retryAfterMs',
			60_000,
		)
		expect(failed({ providerId: 'p', kind: 'throttle', retryAfterMs: 4e12 })).not.toHaveProperty(
			'retryAfterMs',
		)
		expect(toAcpTurnFailure({})).toBeUndefined()
	})

	it('preserves a measured zero duration rather than treating it as missing', () => {
		expect(
			toAcpSessionUpdate(
				{
					type: 'tool_completed',
					sessionId: SID,
					turnId: TID,
					toolUseId: 'fast',
					toolName: 'read_file',
					result: 'done',
					durationMs: 0,
				} as SessionEvent,
				presenter,
			),
		).toHaveProperty('durationMs', 0)
	})
})

describe('what it has no word for', () => {
	it.each([
		'iteration_started',
		'iteration_completed',
		'token_usage_updated',
		'message_started',
		'compaction_completed',
		'plan_ready',
		'activity_created',
	])('returns null for %s rather than inventing a shape', (type) => {
		// `null`, not a throw: a turn emits far more than any one peer surface
		// renders, and "this protocol does not carry that" is an ordinary
		// answer. Forwarding them as a generic blob would put text on a
		// client's screen that nothing there knows how to lay out.
		expect(
			toAcpSessionUpdate(
				{ type, sessionId: SID, turnId: TID } as unknown as SessionEvent,
				presenter,
			),
		).toBeNull()
	})
})

describe('the stop-reason table', () => {
	it.each([
		['end_turn', 'end_turn'],
		['stop_condition', 'end_turn'],
		['max_iterations', 'max_turns'],
		['max_tokens', 'max_turns'],
		['token_budget', 'max_turns'],
		['cost_limit', 'max_turns'],
		['cost_unmeasurable', 'error'],
		['timeout', 'error'],
		['cancelled', 'cancelled'],
		['canceled', 'cancelled'],
		['aborted', 'cancelled'],
		['paused', 'cancelled'],
		['guardrail_blocked', 'refused'],
		['input_guardrail', 'refused'],
		['output_guardrail', 'refused'],
		['step_refused', 'refused'],
		['plan_rejected', 'refused'],
		['answer_rejected', 'refused'],
		['structured_output_failed', 'error'],
		['error', 'error'],
		['provider_error', 'error'],
	])('maps %s to %s', (from, to) => {
		expect(toAcpStopReason(from)).toBe(to)
	})

	it('maps an unrecognised reason to error rather than forwarding it', () => {
		// A peer receiving a word its own union does not contain cannot render
		// it, so forwarding is worse than admitting this bridge does not know.
		expect(toAcpStopReason('something_new')).toBe('error')
	})

	it('treats an absent reason as a normal end', () => {
		// A turn that settled without naming a reason ended normally; calling
		// that `error` would report a failure that did not happen.
		expect(toAcpStopReason(undefined)).toBe('end_turn')
	})

	it('never maps a cancellation spelling to error', () => {
		// Both spellings exist in this tree and a bridge that knew only one
		// would report a user's own cancel as a fault.
		for (const spelling of ['cancelled', 'canceled']) {
			expect(toAcpStopReason(spelling)).toBe('cancelled')
		}
	})
})

it('projects bounded child identity and status on tool updates', () => {
	const childSessionId = fixtureId.session('delegated-child')
	const event = {
		sessionId: SID,
		turnId: TID,
		toolUseId: 'delegation',
		toolName: 'Agent',
	}
	expect(
		toAcpSessionUpdate(
			{
				...event,
				type: 'tool_progress',
				message: 'Running read',
				childSessionId,
				childStatus: 'running',
			},
			presenter,
		),
	).toMatchObject({ childSessionId, childStatus: 'running' })
	expect(
		toAcpSessionUpdate(
			{
				...event,
				type: 'tool_completed',
				result: '',
				isError: true,
				facts: { kind: 'delegate', childSessionId, childStatus: 'canceled' },
			},
			presenter,
		),
	).toMatchObject({ childSessionId, childStatus: 'canceled' })
	expect(
		toAcpSessionUpdate(
			{
				...event,
				type: 'tool_progress',
				message: 'Running read',
				childSessionId: 'x'.repeat(4_000),
			},
			presenter,
		),
	).not.toHaveProperty('childSessionId')
})

describe('tool result views', () => {
	const completion = {
		type: 'tool_completed',
		sessionId: SID,
		turnId: TID,
		toolUseId: 'result-view',
		toolName: 'fixture',
		result: 'Finished',
		isError: false,
	} satisfies SessionEvent

	it('caps image descriptors and strips embedded bytes, oversized images and computer frames', () => {
		const attachments = [
			...Array.from({ length: 6 }, (_, index) => ({
				index,
				mediaType: 'image/png' as const,
				size: index === 0 ? 3 * 1024 * 1024 : 12,
				data: 'x'.repeat(1024),
			})),
		]
		const event = { ...completion, attachments }
		const update = toAcpSessionUpdate(event, presenter)
		expect(update).toMatchObject({
			attachments: [1, 2, 3].map((index) => ({
				index,
				mediaType: 'image/png',
				size: 12,
			})),
		})
		expect(JSON.stringify(update)).not.toContain('data')
		expect(Buffer.byteLength(JSON.stringify(update))).toBeLessThan(1024)
		expect(
			toAcpSessionUpdate({ ...event, toolName: 'computer_use' }, presenter),
		).not.toHaveProperty('attachments')
	})

	it('keeps a search completion under 4 KiB even with long multibyte samples', () => {
		const update = toAcpSessionUpdate(
			{
				...completion,
				toolName: 'grep',
				result: 'match result\n'.repeat(500),
				facts: {
					kind: 'search',
					pattern: 'match',
					matches: 30,
					sample: [
						{ path: '../outside.txt' },
						...Array.from({ length: 20 }, (_, line) => ({
							path: 'inside.txt',
							line: line + 1,
							text: '😀'.repeat(160),
						})),
					],
				},
			},
			presenter,
		)
		expect(update).toMatchObject({
			facts: {
				sample: [
					{ path: 'inside.txt', line: 1 },
					{ path: 'inside.txt', line: 2 },
					{ path: 'inside.txt', line: 3 },
				],
			},
		})
		const wire = { jsonrpc: '2.0', method: 'session/update', params: { sessionId: SID, update } }
		expect(Buffer.byteLength(JSON.stringify(wire))).toBeLessThan(4096)
	})
})

describe('a hook that runs when a reply ends', () => {
	const executing = {
		type: 'plugin_hook_executing',
		sessionId: SID,
		turnId: TID,
		pluginId: 'config:hooks',
		hookEvent: 'turn_end',
		statusMessage: 'Running the secret check',
	} as unknown as SessionEvent
	const completed = {
		type: 'plugin_hook_completed',
		sessionId: SID,
		turnId: TID,
		pluginId: 'config:hooks',
		hookEvent: 'turn_end',
		result: { action: 'continue', notice: 'what the hook printed' },
	} as unknown as SessionEvent

	it('says that it began and that it ended, and nothing of the hook', () => {
		expect(toAcpSessionUpdate(executing, presenter)).toEqual({
			kind: 'stop_hook',
			running: true,
			turnId: TID,
		})
		expect(toAcpSessionUpdate(completed, presenter)).toEqual({
			kind: 'stop_hook',
			running: false,
			turnId: TID,
		})
	})

	it('says nothing of another event, or of a delegated agent', () => {
		for (const hookEvent of ['subagent_stop', 'pre_tool_use', 'turn_start'])
			expect(
				toAcpSessionUpdate({ ...executing, hookEvent } as unknown as SessionEvent, presenter),
			).toBeNull()
		expect(
			toAcpSessionUpdate(
				{ ...executing, lineage: { depth: 1 } } as unknown as SessionEvent,
				presenter,
			),
		).toBeNull()
	})
})
