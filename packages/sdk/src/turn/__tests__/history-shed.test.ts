import { describe, expect, it } from 'vitest'
import { compactedImageMarker } from '../../compaction/retained-images.js'
import { clearToolResult } from '../../compaction/tool-result-editing.js'
import { createAssistantMessage, createUserMessage } from '../../types/message/index.js'
import type { Message } from '../../types/message/index.js'
import { ANSWER_FROM_VISIBLE_HISTORY, historyContentShed } from '../history-shed.js'

const picture = { type: 'image' as const, mediaType: 'image/png', data: 'aW1n' }

describe('historyContentShed', () => {
	it('is false while every message is still in view', () => {
		const messages: Message[] = [
			createUserMessage('hi'),
			createAssistantMessage('hello'),
			{ role: 'tool', toolCallId: 'c', content: 'ordinary output' },
		]
		expect(historyContentShed(messages)).toBe(false)
	})

	it('is true once a compaction left a summary in place of messages', () => {
		expect(
			historyContentShed([
				{
					role: 'system',
					content: 'summary',
					source: { type: 'compaction-summary' },
				},
				createUserMessage('hi'),
			]),
		).toBe(true)
	})

	it('is true once a tool result was cleared', () => {
		expect(
			historyContentShed([{ role: 'tool', toolCallId: 'c', content: '[tool output cleared] x' }]),
		).toBe(true)
	})

	it('is true once a tool result was cut at storage and points at the file holding the rest', () => {
		expect(
			historyContentShed([
				{
					role: 'tool',
					toolCallId: 'c',
					content: 'head\n[... omitted ...]\nThe full output was written to: /tmp/x/out.txt\ntail',
				},
			]),
		).toBe(true)
	})

	it('is true for any message marked as holding less than it did', () => {
		expect(historyContentShed([{ ...createUserMessage('hi'), contentShed: true }])).toBe(true)
	})

	it.each<[string, Message]>([
		[
			'a picture a compaction took out of a result',
			{
				role: 'tool',
				toolCallId: 'c',
				content: [{ type: 'text', text: compactedImageMarker(picture, 'capture') }],
			},
		],
		[
			'a picture a compaction took off a message',
			createUserMessage(`look ${compactedImageMarker(picture, 'you')}`),
		],
	])('finds what an earlier version left unmarked: %s', (_name, message) => {
		expect(historyContentShed([message])).toBe(true)
	})

	it('marks a result when it is cleared', () => {
		const { message } = clearToolResult(
			{ role: 'tool', toolCallId: 'c', content: 'a long output '.repeat(50) },
			'bash',
		)
		expect(message.contentShed).toBe(true)
	})

	it('has one rule about history, worded the same everywhere it is used', () => {
		expect(ANSWER_FROM_VISIBLE_HISTORY).toBe(
			'If the answer is in your own earlier messages or tool results that are visible now, answer from them; do not search. Use the history tools only for something no longer visible (after compaction or a restart).',
		)
	})
})
