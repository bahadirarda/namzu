/**
 * What the repair of refused thinking learned stays with the conversation: a later turn, in another
 * run, is sent once. The service here has no setting that drops the old thinking, as a cloud host or
 * a relaying service may not, so the request itself has to leave it out.
 */

import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { removeTempDirs } from '../../../__fixtures__/temp-dir.js'
import { ProviderRequestError } from '../../../provider/errors.js'
import { testToolset } from '../../../test-support/toolset.js'
import type { SessionId, TenantId } from '../../../types/ids/index.js'
import { createUserMessage } from '../../../types/message/index.js'
import type { Message } from '../../../types/message/index.js'
import type {
	ChatCompletionParams,
	LLMProvider,
	StreamChunk,
} from '../../../types/provider/index.js'
import type { ProjectId, TopicId } from '../../../types/session/ids.js'
import { drainQuery } from '../index.js'

const REFUSAL =
	'messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation.'

const signaturesIn = (params: ChatCompletionParams): string[] =>
	params.messages.flatMap((m) =>
		m.role === 'assistant' ? (m.reasoning ?? []).map((block) => block.signature ?? '') : [],
	)

/**
 * Refuses every request that holds thinking in `stale`; each reply thinks under its own number.
 * While `down` holds, a request it would take fails instead.
 */
function service(id = 'fake', sign = 's') {
	const stale = new Set<string>()
	const requests: ChatCompletionParams[] = []
	const state = { down: false }
	let replies = 0
	const provider: LLMProvider = {
		id,
		name: id,
		async *chatStream(params): AsyncIterable<StreamChunk> {
			requests.push(params)
			if (signaturesIn(params).some((signature) => stale.has(signature)))
				throw new ProviderRequestError({
					kind: 'bad_request',
					providerId: id,
					status: 400,
					detail: REFUSAL,
				})
			if (state.down) throw Object.assign(new Error('HTTP 401'), { status: 401 })
			replies += 1
			yield {
				id: 'a',
				delta: {
					reasoning: { index: 0, type: 'thinking', text: 'so', signature: `${sign}${replies}` },
				},
			}
			yield { id: 'a', delta: { content: `reply ${replies}` } }
			yield {
				id: 'a',
				delta: {},
				finishReason: 'stop',
				usage: {
					promptTokens: 1,
					completionTokens: 1,
					totalTokens: 2,
					cachedTokens: 0,
					cacheWriteTokens: 0,
				},
			}
		},
	}
	return { provider, requests, stale, state }
}

describe('thinking a changed conversation left behind, in later runs', () => {
	/** One conversation's place: its record lives there from run to run. */
	let dir = ''

	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), 'namzu-kept-'))
	})
	afterEach(() => removeTempDirs([dir]))

	/** One run of the conversation, as a host starts one for each message: from what it stored. */
	async function turn(
		provider: LLMProvider,
		history: Message[],
		said: string,
		model = 'm1',
		fallback?: LLMProvider,
	): Promise<Message[]> {
		const run = await drainQuery({
			provider,
			...(fallback ? { fallbackProviders: [{ provider: fallback, model: 'm2' }] } : {}),
			toolsets: [testToolset()],
			turnConfig: {
				model,
				timeoutMs: 5_000,
				tokenBudget: 100_000,
				maxIterations: 1,
				maxResponseTokens: 256,
			},
			agentId: 'agent_test',
			agentName: 'Test Agent',
			workingDirectory: dir,
			sessionId: '18fe0b4d-cd86-423d-9b00-e709b6efa589' as SessionId,
			topicId: 'dbd57d77-2561-4479-ba2d-a40dcabba50a' as TopicId,
			projectId: '6acb743e-51a9-4fb3-832d-98677433e5e7' as ProjectId,
			tenantId: 'c5878328-de67-437d-a680-3a114e3ba9d5' as TenantId,
			retry: false,
			messages: [...history, createUserMessage(said)],
		})
		expect(run.status).toBe('completed')
		// As a store would give it back after a restart.
		return JSON.parse(JSON.stringify(run.messages.filter((m) => m.role !== 'system')))
	}

	it('is left out from the first request of every later run, and newer thinking is not', async () => {
		const { provider, requests, stale } = service()
		let history = await turn(provider, [], 'one')
		// The conversation changes under the first reply's thinking.
		stale.add('s1')
		history = await turn(provider, history, 'two')
		expect(requests).toHaveLength(3)

		history = await turn(provider, history, 'three')
		expect(requests).toHaveLength(4)
		expect(signaturesIn(requests[3] as ChatCompletionParams)).toEqual(['s2'])

		history = await turn(provider, history, 'four')
		expect(requests).toHaveLength(5)
		expect(signaturesIn(requests[4] as ChatCompletionParams)).toEqual(['s2', 's3'])
		// What is stored keeps all of it.
		expect(history.filter((m) => m.role === 'assistant' && m.reasoning)).toHaveLength(4)
	})

	it('records a second change of the same conversation too', async () => {
		const { provider, requests, stale } = service()
		let history = await turn(provider, [], 'one')
		stale.add('s1')
		history = await turn(provider, history, 'two')
		stale.add('s2')
		history = await turn(provider, history, 'three')
		expect(requests).toHaveLength(5)

		await turn(provider, history, 'four')
		expect(requests).toHaveLength(6)
		expect(signaturesIn(requests[5] as ChatCompletionParams)).toEqual(['s3'])
	})

	it('says nothing about requests to another model', async () => {
		const { provider, requests, stale } = service()
		let history = await turn(provider, [], 'one')
		stale.add('s1')
		history = await turn(provider, history, 'two')
		stale.clear()

		await turn(provider, history, 'three', 'm2')
		expect(signaturesIn(requests.at(-1) as ChatCompletionParams)).toEqual(['s1', 's2'])
	})

	it('is not recorded against the next provider of the chain, which refused nothing', async () => {
		const first = service()
		const second = service('other', 'o')
		const say = (history: Message[], said: string) =>
			turn(first.provider, history, said, 'm1', second.provider)
		first.state.down = true
		let history = await say([], 'one')
		first.state.down = false
		history = await say(history, 'two')
		// The first refuses its own earlier thinking and then fails, so the second answers.
		first.stale.add('s1')
		first.state.down = true
		history = await say(history, 'three')
		expect(second.requests).toHaveLength(2)

		// The conversation goes on with the second alone, and it gets its own thinking back.
		await turn(second.provider, history, 'four', 'm2')
		expect(signaturesIn(second.requests[2] as ChatCompletionParams)).toEqual(['o1', 's1', 'o2'])
	})
})
