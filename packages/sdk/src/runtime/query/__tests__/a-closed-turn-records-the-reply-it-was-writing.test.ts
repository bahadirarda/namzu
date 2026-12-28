import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { removeTempDirs } from '../../../__fixtures__/temp-dir.js'
import { MockLLMProvider } from '../../../provider/mock.js'
import type { LLMProvider, StreamChunk } from '../../../types/provider/index.js'
import type { SessionEvent } from '../../../types/session/index.js'
import { generateProjectId, generateTenantId, generateTopicId } from '../../../utils/id.js'
import { type QueryParams, query } from '../index.js'
import { memorySession, records } from './support/session.js'

/**
 * A host that closes a turn while a reply is being written has shown part of it. What was shown
 * goes on record as a reply cut short, the same as a stop leaves; without it the text is on no
 * record at all, the pieces of a reply never being written one by one.
 */

const dirs: string[] = []
afterEach(async () => {
	await removeTempDirs(dirs)
	dirs.length = 0
})

async function turn(provider?: LLMProvider) {
	const session = memorySession()
	const workingDirectory = await mkdtemp(join(tmpdir(), 'namzu-closed-turn-'))
	dirs.push(workingDirectory)
	const events = query({
		...session,
		provider: provider ?? new MockLLMProvider({ turns: [{ text: 'A reply in several pieces.' }] }),
		toolsets: [],
		agentId: 'agent_closed',
		agentName: 'Closed',
		messages: [{ role: 'user', content: 'go' }],
		workingDirectory,
		projectId: generateProjectId(),
		topicId: generateTopicId(),
		tenantId: generateTenantId(),
		turnConfig: { model: 'mock', tokenBudget: 100_000, timeoutMs: 30_000, maxIterations: 2 },
	} as unknown as QueryParams)
	const finished = async () =>
		(await records(session.sessionLog)).filter((record) => record.type === 'message_completed')
	const completed = async () =>
		(await finished()).map((record) => ({
			content: record.content,
			stopReason: record.stopReason,
		}))
	return { events, completed, records: finished }
}

describe('a turn closed while its reply is being written', () => {
	it('records the text that was shown as a reply cut short', async () => {
		const { events, completed } = await turn()
		let shown = ''
		while (!shown) {
			const event = (await events.next()).value as SessionEvent
			if (event.type === 'text_delta') shown += event.text
		}

		await events.return(undefined as never)

		expect(await completed()).toEqual([{ content: shown, stopReason: 'cancelled' }])
	})

	/** A provider whose stream is exactly these frames. */
	const streaming = (...frames: Record<string, unknown>[]) =>
		({
			id: 'mock',
			name: 'Mock',
			async *chatStream() {
				for (const frame of frames) yield { id: 'reply', ...frame } as unknown as StreamChunk
			},
		}) as unknown as LLMProvider

	async function closeAt(events: AsyncGenerator<SessionEvent, unknown>, type: string) {
		const seen: string[] = []
		for (;;) {
			const next = await events.next()
			if (next.done)
				throw new Error(
					`no ${type}: ${seen.join(' ')} ${JSON.stringify((next.value as { lastError?: unknown }).lastError)}`,
				)
			seen.push(next.value.type)
			if (next.value.type === type) break
		}
		await events.return(undefined as never)
	}

	it('keeps none of an attempt that was withdrawn as the notice of it is handed out', async () => {
		const { events, completed } = await turn(
			streaming(
				{
					delta: { content: 'Withdrawn words.' },
					usage: {
						promptTokens: 4,
						completionTokens: 2,
						totalTokens: 6,
						cachedTokens: 0,
						cacheWriteTokens: 0,
					},
				},
				{
					delta: {},
					retry: {
						attempt: 1,
						maxRetries: 2,
						delayMs: 0,
						code: 'rate_limit',
						serverDirected: false,
						restart: true,
					},
				},
				{ delta: { content: 'Again.' }, finishReason: 'stop' },
			),
		)

		await closeAt(events, 'provider_retry')

		expect(await completed()).toEqual([{ content: undefined, stopReason: 'cancelled' }])
	})

	it('records a declined reply as declined, closed as its text is handed out', async () => {
		const { events, completed } = await turn(
			streaming({ delta: { content: 'Declined words.' }, finishReason: 'content_filter' }),
		)

		await closeAt(events, 'text_delta')

		expect(await completed()).toEqual([{ content: 'Declined words.', stopReason: 'refusal' }])
	})

	it('closes the message of a turn closed as its start is handed out', async () => {
		const { events, completed } = await turn()

		await closeAt(events, 'message_started')

		expect(await completed()).toEqual([{ content: undefined, stopReason: 'cancelled' }])
	})

	it('keeps the sources that had arrived with a reply closed while it was written', async () => {
		const source = {
			sourceKind: 'web' as const,
			url: 'https://example.com/a',
			citedText: 'forty-two',
			documentIndex: 0,
		}
		const { events, records } = await turn(
			streaming(
				{ delta: { content: 'Forty', citation: source } },
				{ delta: { content: '-two.' }, finishReason: 'stop' },
			),
		)

		await closeAt(events, 'text_delta')

		expect(await records()).toMatchObject([{ content: 'Forty', citations: [source] }])
	})

	it('records a finished reply once', async () => {
		const { events, completed } = await turn()
		while (!(await events.next()).done) {}

		expect(await completed()).toEqual([
			{ content: 'A reply in several pieces.', stopReason: 'end_turn' },
		])
	})
})
