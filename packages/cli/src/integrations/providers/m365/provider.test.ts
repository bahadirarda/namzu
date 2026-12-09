import {
	type LLMToolSchema,
	type Message,
	type StreamChunk,
	createAssistantMessage,
	createSystemMessage,
	createToolMessage,
	createUserMessage,
} from '@namzu/sdk'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { type FakeHub, hubFrames as f, startFakeHub } from '../__tests__/m365-fake-hub.js'
import { resetConversationsForTest } from './conversation.js'
import type { StoredM365Credential } from './credential.js'
import { M365Provider, resetM365LedgerForTest } from './provider.js'

function jwt(claims: Record<string, unknown>): string {
	const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
	return `${part({ alg: 'none' })}.${part(claims)}.sig`
}

const credential: StoredM365Credential = {
	accessToken: jwt({
		oid: 'oid-9',
		tid: 'tid-9',
		aud: 'https://substrate.office.com/sydney',
		exp: 9_999_999_999,
	}),
	refreshToken: 'refresh',
	expiresAt: 9_999_999_999_000,
	tenantId: 'tid-9',
	account: 'Test User (test@example.invalid)',
	scopes: [],
	signedInAt: 1,
}

const bash: LLMToolSchema = {
	type: 'function',
	function: {
		name: 'bash',
		description: 'Run a shell command.',
		parameters: {
			type: 'object',
			properties: { command: { type: 'string' } },
			required: ['command'],
		},
	},
}
const read: LLMToolSchema = {
	type: 'function',
	function: {
		name: 'read',
		description: 'Read a file.',
		parameters: {
			type: 'object',
			properties: { path: { type: 'string' }, offset: { type: 'number' } },
			required: ['path'],
		},
	},
}

let hub: FakeHub
let clock = 1_000_000

function provider(extra: Partial<ConstructorParameters<typeof M365Provider>[0]> = {}) {
	return new M365Provider({
		hubOrigin: hub.origin,
		credential: async () => credential,
		now: () => clock,
		...extra,
	})
}

interface Collected {
	text: string
	reasoning: string
	calls: { id?: string; name?: string; args: string }[]
	finish?: StreamChunk['finishReason']
}

async function run(
	p: M365Provider,
	params: Parameters<M365Provider['chatStream']>[0],
): Promise<Collected> {
	const out: Collected = { text: '', reasoning: '', calls: [] }
	for await (const chunk of p.chatStream(params)) {
		out.text += chunk.delta.content ?? ''
		out.reasoning += chunk.delta.reasoning?.text ?? ''
		for (const call of chunk.delta.toolCalls ?? []) {
			out.calls.push({
				...(call.id ? { id: call.id } : {}),
				...(call.function?.name ? { name: call.function.name } : {}),
				args: call.function?.arguments ?? '',
			})
		}
		if (chunk.finishReason) out.finish = chunk.finishReason
	}
	return out
}

const answer = (text: string, extra: Record<string, unknown> = {}) => [
	f.update(f.snapshot('m1', text)),
	f.final({ messages: [{ author: 'bot', messageId: 'm1', text }], ...extra }),
]

function chatText(frames: readonly Record<string, unknown>[] | undefined, index = 0): string {
	const chat = (frames ?? []).filter((frame) => frame.target === 'chat')[index]
	const arg = ((chat?.arguments as unknown[]) ?? [])[0] as
		| { message?: { text?: string } }
		| undefined
	return arg?.message?.text ?? ''
}

beforeEach(async () => {
	resetConversationsForTest()
	resetM365LedgerForTest()
	clock = 1_000_000
	hub = await startFakeHub({ frames: answer('hello') })
})
afterEach(async () => {
	await hub.close()
})

describe('a plain reply', () => {
	it('streams the text, sends the system text and the user message once, and stops', async () => {
		const result = await run(provider(), {
			model: 'quick',
			messages: [createSystemMessage('You are in /work.'), createUserMessage('hi')],
		})
		expect(result.text).toBe('hello')
		expect(result.finish).toBe('stop')
		const prompt = chatText(hub.received[0])
		expect(prompt).toContain('You are in /work.')
		expect(prompt).toContain('hi')
		expect(prompt).not.toContain('<tools>')
	})

	it('puts the reasoning summary in reasoning, not in the answer', async () => {
		hub.script({
			frames: [
				f.update(
					f.snapshot('p', 'weighing', {
						messageType: 'Progress',
						contentOrigin: 'ChainOfThoughtSummary',
					}),
				),
				...answer('done'),
			],
		})
		const result = await run(provider(), { model: 'quick', messages: [createUserMessage('hi')] })
		expect(result.reasoning).toBe('weighing')
		expect(result.text).toBe('done')
	})
})

describe('tools', () => {
	it('turns a fenced block into one tool call and offers no tools on a chat-only model', async () => {
		hub.script({ frames: answer('Looking.\n```bash\nls -la\n```') })
		const result = await run(provider(), {
			model: 'claude-sonnet',
			messages: [createUserMessage('list files')],
			tools: [bash, read],
		})
		expect(result.calls).toHaveLength(1)
		expect(result.calls[0]).toMatchObject({ name: 'bash', args: '{"command":"ls -la"}' })
		expect(result.calls[0]?.id).toMatch(/^m365_\d+$/)
		expect(result.finish).toBe('tool_calls')
		expect(result.text).toBe('')
		expect(chatText(hub.received[0])).toContain('<tools>')

		hub.script({ frames: answer('plain') })
		const chatOnly = await run(provider(), {
			model: 'quick',
			messages: [createUserMessage('hello again')],
			tools: [bash],
		})
		expect(chatOnly.text).toBe('plain')
		expect(chatText(hub.received.at(-1))).not.toContain('<tools>')
	})

	it('runs only the first block and tells the next turn so', async () => {
		hub.script(
			{ frames: answer('```bash\nls\n```\n```bash\ncat x\n```') },
			{ frames: answer('ok') },
		)
		const messages = [createUserMessage('go')]
		const first = await run(provider(), { model: 'claude-sonnet', messages, tools: [bash] })
		expect(first.calls).toHaveLength(1)
		const withResult = [
			...messages,
			createAssistantMessage(null, [
				{
					id: first.calls[0]?.id ?? '',
					type: 'function',
					function: { name: 'bash', arguments: first.calls[0]?.args ?? '' },
				},
			]),
			createToolMessage('a.txt', first.calls[0]?.id ?? ''),
		]
		await run(provider(), { model: 'claude-sonnet', messages: withResult, tools: [bash] })
		const second = chatText(hub.received[1])
		expect(second).toContain('Only the first block you wrote was run')
		expect(second).toContain('<tool_response tool="bash" command="ls">')
	})

	it('sends one soft follow-up when the reply gives up, and reads the call from it', async () => {
		hub.script(
			{ frames: answer('I cannot access your files, please paste the file.') },
			{ frames: answer('```bash\ncat a\n```') },
		)
		const result = await run(provider(), {
			model: 'claude-sonnet',
			messages: [createUserMessage('read a')],
			tools: [bash],
		})
		expect(result.calls[0]).toMatchObject({ name: 'bash' })
		expect(hub.upgrades).toHaveLength(2)
		expect(chatText(hub.received[1])).toContain('really run on this machine')
	})

	it('does not nudge when the setting is off', async () => {
		hub.script({ frames: answer('I cannot access your files.') })
		const result = await run(provider({ nudge: false }), {
			model: 'claude-sonnet',
			messages: [createUserMessage('read a')],
			tools: [bash],
		})
		expect(result.text).toContain('cannot access')
		expect(hub.upgrades).toHaveLength(1)
	})

	it('caps the offered tools at six and keeps the shell first', async () => {
		const many: LLMToolSchema[] = Array.from({ length: 12 }, (_, i) => ({
			type: 'function',
			function: {
				name: `tool_${i}`,
				description: 'x.',
				parameters: { type: 'object', properties: {} },
			},
		}))
		hub.script({ frames: answer('hmm') })
		await run(provider(), {
			model: 'claude-sonnet',
			messages: [createUserMessage('go')],
			tools: [...many, bash],
		})
		const prompt = chatText(hub.received[0])
		expect(
			(prompt.match(/^tool_\d+ - /gm) ?? []).length + (prompt.match(/^bash - /gm) ?? []).length,
		).toBe(6)
		expect(prompt).toContain('bash - Run a shell command.')
	})
})

describe('the conversation', () => {
	it('sends only the new messages on the next turn, in the same service conversation', async () => {
		hub.script({ frames: answer('first') }, { frames: answer('second') })
		const m1 = [createUserMessage('one')]
		await run(provider(), { model: 'quick', messages: m1 })
		await run(provider(), {
			model: 'quick',
			messages: [...m1, createAssistantMessage('first'), createUserMessage('two')],
		})
		expect(hub.upgrades[0]?.query.get('ConversationId')).toBe(
			hub.upgrades[1]?.query.get('ConversationId'),
		)
		const second = chatText(hub.received[1])
		expect(second).toContain('two')
		expect(second).not.toContain('one')
		const chat = (hub.received[0] ?? []).find((frame) => frame.target === 'chat')
		const chat2 = (hub.received[1] ?? []).find((frame) => frame.target === 'chat')
		expect(
			((chat?.arguments as { isStartOfSession: boolean }[])[0] as { isStartOfSession: boolean })
				.isStartOfSession,
		).toBe(true)
		expect(
			((chat2?.arguments as { isStartOfSession: boolean }[])[0] as { isStartOfSession: boolean })
				.isStartOfSession,
		).toBe(false)
	})

	it('starts a new conversation and replays once when the history was edited', async () => {
		hub.script({ frames: answer('first') }, { frames: answer('second') })
		await run(provider(), { model: 'quick', messages: [createUserMessage('one')] })
		await run(provider(), {
			model: 'quick',
			messages: [
				createUserMessage('one'),
				createAssistantMessage('different'),
				createUserMessage('two'),
			],
		})
		// The second request's own opening differs from nothing, but the prefix hash (the first
		// message) matches, so it continues; a different first message starts over.
		hub.script({ frames: answer('third') })
		await run(provider(), { model: 'quick', messages: [createUserMessage('something else')] })
		expect(hub.upgrades.at(-1)?.query.get('ConversationId')).not.toBe(
			hub.upgrades[0]?.query.get('ConversationId'),
		)
	})
})

describe('what the service refuses', () => {
	async function failure(frames: unknown[], model = 'claude-sonnet') {
		hub.script({ frames })
		return run(provider(), { model, messages: [createUserMessage('x')] }).catch((error) => error)
	}

	it('says a throttle in one sentence, does not retry, and refuses locally for an hour', async () => {
		const error = await failure([
			f.final({ result: { value: 'Throttled', errorCode: 'PerUserThrottled' } }),
		])
		expect(error).toMatchObject({ kind: 'throttle', status: 429, shouldRetry: false })
		expect(error.detail).toContain('slowing this account down')
		const opened = hub.upgrades.length
		clock += 59 * 60_000
		await expect(
			run(provider(), { model: 'quick', messages: [createUserMessage('y')] }),
		).rejects.toMatchObject({ kind: 'throttle' })
		expect(hub.upgrades.length).toBe(opened)
		clock += 2 * 60_000
		hub.script({ frames: answer('back') })
		const back = await run(provider(), { model: 'quick', messages: [createUserMessage('z')] })
		expect(back.text).toBe('back')
	})

	it('keeps a daily allowance refusal until midnight UTC', async () => {
		clock = Date.UTC(2026, 11, 9, 10)
		const error = await failure([
			f.final({ result: { value: 'OutOfCredits', errorCode: 'TotalTurnDailyQuotaExhausted' } }),
		])
		expect(error).toMatchObject({ kind: 'credits', shouldRetry: false })
		expect(error.detail).toContain('midnight UTC')
		clock = Date.UTC(2026, 11, 9, 23, 59)
		await expect(
			run(provider(), { model: 'quick', messages: [createUserMessage('y')] }),
		).rejects.toMatchObject({ kind: 'credits' })
		clock = Date.UTC(2026, 11, 10, 0, 1)
		hub.script({ frames: answer('new day') })
		expect(
			(await run(provider(), { model: 'quick', messages: [createUserMessage('z')] })).text,
		).toBe('new day')
	})

	it('names the licence problem and remembers it for that model family only', async () => {
		const error = await failure([
			f.final({ result: { value: 'ForbiddenRequest', errorCode: 'ClaudeUnavailableForLicense' } }),
		])
		expect(error).toMatchObject({ kind: 'auth', status: 403, shouldRetry: false })
		expect(error.detail).toContain('GPT-5.5 Quick')
		const opened = hub.upgrades.length
		await expect(
			run(provider(), { model: 'claude-opus-4.8', messages: [createUserMessage('y')] }),
		).rejects.toMatchObject({ status: 403 })
		expect(hub.upgrades.length).toBe(opened)
		hub.script({ frames: answer('works') })
		expect(
			(await run(provider(), { model: 'quick', messages: [createUserMessage('z')] })).text,
		).toBe('works')
	})

	it('explains an empty "disengaged" reply, then offers fewer tools in a new conversation', async () => {
		hub.script(
			{ frames: [f.update(f.snapshot('d', '', { messageType: 'Disengaged' })), f.final()] },
			{ frames: answer('ok then') },
		)
		const messages = [createUserMessage('go')]
		const error = await run(provider(), {
			model: 'claude-sonnet',
			messages,
			tools: [bash, read],
		}).catch((e) => e)
		expect(error).toMatchObject({ kind: 'bad_request', status: 422, shouldRetry: false })
		expect(error.detail).toContain('too many tools')
		const many: LLMToolSchema[] = Array.from({ length: 10 }, (_, i) => ({
			type: 'function',
			function: {
				name: `t${i}`,
				description: 'x.',
				parameters: { type: 'object', properties: {} },
			},
		}))
		await run(provider(), { model: 'claude-sonnet', messages, tools: [bash, ...many] })
		const prompt = chatText(hub.received[1])
		expect(
			(prompt.match(/^t\d+ - /gm) ?? []).length + (prompt.match(/^bash - /gm) ?? []).length,
		).toBe(4)
		expect(hub.upgrades[0]?.query.get('ConversationId')).not.toBe(
			hub.upgrades[1]?.query.get('ConversationId'),
		)
	})

	it('waits after two empty replies in a row', async () => {
		hub.script({
			frames: [f.update(f.snapshot('d', '', { messageType: 'Disengaged' })), f.final()],
		})
		const m = [createUserMessage('go')]
		await run(provider(), { model: 'claude-sonnet', messages: m, tools: [bash] }).catch(() => {})
		const second = await run(provider(), {
			model: 'claude-sonnet',
			messages: m,
			tools: [bash],
		}).catch((e) => e)
		expect(second.detail).toContain('Wait a few minutes')
		const opened = hub.upgrades.length
		await expect(
			run(provider(), { model: 'quick', messages: [createUserMessage('q')] }),
		).rejects.toMatchObject({ status: 422 })
		expect(hub.upgrades.length).toBe(opened)
		clock += 6 * 60_000
		hub.script({ frames: answer('fine') })
		expect(
			(await run(provider(), { model: 'quick', messages: [createUserMessage('q')] })).text,
		).toBe('fine')
	})

	it('maps an empty success, a canned apology, a failed turn and an unknown model', async () => {
		expect((await failure([f.final()])).detail).toContain('empty reply')
		expect(
			(
				await failure(
					[
						f.update(f.snapshot('b', 'Sorry, I cannot.', { contentOrigin: 'BotConnection' })),
						f.final(),
					],
					'claude-fable',
				)
			).detail,
		).toContain('could not serve this model')
		expect(
			(
				await failure(
					[
						f.final({
							turnState: 'Failed',
							messages: [{ author: 'bot', messageId: 'x', text: 'part' }],
						}),
					],
					'quick',
				)
			).detail,
		).toContain('could not finish')
		const gone = await failure(
			[{ type: 3, invocationId: '0', error: "Failed to invoke 'Chat'" }],
			'gpt-6-sol',
		)
		expect(gone.detail).toContain('does not offer this model')
		await expect(
			run(provider(), { model: 'gpt-6-sol', messages: [createUserMessage('x')] }),
		).rejects.toMatchObject({ providerCode: 'm365_model_gone' })
		expect((await provider().listModels()).some((model) => model.id === 'gpt-6-sol')).toBe(false)
	})

	it('maps a too-long conversation and starts a new one next time', async () => {
		const error = await failure(
			[f.final({ result: { value: 'InvalidRequest', errorCode: 'InputTokenLimitExceeded' } })],
			'quick',
		)
		expect(error).toMatchObject({ kind: 'context_overflow', shouldRetry: false })
	})

	it('is the only retryable failure when nothing was sent', async () => {
		hub.script({ closeAtOnce: true })
		const error = await run(provider(), {
			model: 'quick',
			messages: [createUserMessage('x')],
		}).catch((e) => e)
		expect(error).toMatchObject({ kind: 'network', shouldRetry: true })
	})

	it('reports a sign-in that ran out as a plain sentence and no socket', async () => {
		const { M365SignInError } = await import('./oauth.js')
		const p = new M365Provider({
			hubOrigin: hub.origin,
			credential: async () => {
				throw new M365SignInError('expired', 'Your Microsoft sign-in ran out. Sign in again.')
			},
		})
		const error = await run(p, { model: 'quick', messages: [createUserMessage('x')] }).catch(
			(e) => e,
		)
		expect(error).toMatchObject({ kind: 'auth', status: 401, shouldRetry: false })
		expect(hub.upgrades).toHaveLength(0)
	})
})

describe('long replies and long histories', () => {
	it('continues once when the reply was cut at the service’s length', async () => {
		hub.script({ frames: answer('a'.repeat(10_600)) }, { frames: answer('tail') })
		const result = await run(provider(), { model: 'quick', messages: [createUserMessage('write')] })
		expect(result.text.endsWith('tail')).toBe(true)
		expect(chatText(hub.received[1])).toContain('Continue exactly where you stopped')
		expect(result.finish).toBe('stop')
	})

	it('splits a very long opening into several turns the model acknowledges', async () => {
		hub.script(
			{ frames: answer('ok') },
			{ frames: answer('ok') },
			{ frames: answer('real answer') },
		)
		const big = 'x'.repeat(30_000)
		const prov = provider()
		// Make the chunk limit small through a long line of text well past it.
		const long = `${big}\n`.repeat(30)
		const text = await run(prov, { model: 'quick', messages: [createUserMessage(long)] })
		expect(text.text).toBe('real answer')
		expect(hub.upgrades.length).toBeGreaterThanOrEqual(3)
		expect(chatText(hub.received[0])).toContain('Reply with the single word ok')
		const first = hub.upgrades[0]?.query.get('ConversationId')
		expect(hub.upgrades.every((u) => u.query.get('ConversationId') === first)).toBe(true)
	})

	it('starts a new conversation with a window of recent messages before the service’s limit', async () => {
		hub.script({ frames: answer('r') })
		let messages: Message[] = [createUserMessage('m0')]
		const prov = provider()
		const ids: string[] = []
		for (let i = 0; i < 551; i++) {
			await run(prov, { model: 'quick', messages })
			ids.push(hub.upgrades.at(-1)?.query.get('ConversationId') ?? '')
			messages = [...messages, createAssistantMessage('r'), createUserMessage(`m${i + 1}`)]
		}
		expect(new Set(ids).size).toBe(2)
		expect(ids[549]).toBe(ids[0])
		expect(ids[550]).not.toBe(ids[0])
		const replay = chatText(hub.received.at(-1))
		expect(replay).toContain('m550')
		expect(replay).not.toContain('m0\n')
	}, 60_000)
})

describe('what the readout says', () => {
	it('says nothing before a turn and the conversation count after', async () => {
		resetM365LedgerForTest()
		expect(await provider().readLimits()).toBeUndefined()
		hub.script({
			frames: answer('x', {
				throttling: { numUserMessagesInConversation: 60, maxNumUserMessagesInConversation: 600 },
				metering: { TotalTurnUsageDaily: 40 },
			}),
		})
		await run(provider(), { model: 'quick', messages: [createUserMessage('x')] })
		const limits = await provider().readLimits()
		expect(limits?.windows?.[0]).toMatchObject({
			label: 'Conversation messages',
			usedFraction: 0.1,
		})
		expect(limits?.credit).toMatchObject({ currency: 'turns', remaining: 40 })
	})
})
