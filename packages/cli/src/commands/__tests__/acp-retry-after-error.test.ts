import { mkdir, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MockLLMProvider, ProviderRegistry, asSessionId } from '@namzu/sdk'
import { afterEach, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { PROVIDER_REGISTRY } from '../../integrations/providers/index.js'
import { openSessions } from '../../integrations/sessions/store.js'
import { createAgentSession } from '../../tui/agent.js'
import { RETRY_AFTER_ERROR_NOTE } from '../acp-provider-retry.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'

const folders: string[] = []
const runtimes: { close(): Promise<void> }[] = []

afterEach(async () => {
	for (const runtime of runtimes.splice(0)) await runtime.close()
	for (const folder of folders.splice(0)) removeTempDir(folder)
	vi.unstubAllEnvs()
	vi.restoreAllMocks()
})

/** A conversation on the real session, with a model that writes a file and then answers or fails. */
async function conversation(steps: () => 'fail-before' | 'write-then-fail' | 'answer') {
	const cwd = await mkdtemp(join(tmpdir(), 'namzu-acp-retry-'))
	folders.push(cwd)
	await mkdir(join(cwd, 'state'))
	vi.stubEnv('NAMZU_HOME', join(cwd, 'state'))
	const sessionId = asSessionId('019a0000-0000-7000-8000-0000000000f4')
	const provider = new MockLLMProvider({
		nextTurn: ({ messages }) => {
			const step = steps()
			const wrote = messages.some(({ role }) => role === 'tool')
			if (step === 'write-then-fail' && !wrote)
				return {
					toolCalls: [{ name: 'write', args: { path: 'note.txt', content: 'x' } }],
				}
			if (step === 'answer') return { text: 'Done.' }
			// A refusal of the request itself: the reply fails and keeps no point to go on from.
			throw Object.assign(new Error('refused'), { status: 400 })
		},
	})
	vi.spyOn(ProviderRegistry, 'create').mockReturnValue({ provider } as never)
	const runtime = createCliAcpRuntime(
		{
			config: { sandbox: { enabled: false } },
			formatter: { name: 'text', print() {}, info() {}, error() {} },
		},
		{
			probe: async () => ({
				preferences: {
					version: 3,
					providers: [{ id: 'zen', model: 'mock-model' }],
					subagents: { active: [] },
				},
				detected: [
					{
						entry: PROVIDER_REGISTRY.zen,
						apiKey: 'synthetic',
						source: { kind: 'env', envName: 'SYNTHETIC' },
						alternatives: [],
					},
				],
				needsRepickReason: null,
			}),
			createSession: createAgentSession,
			decideTrust: ({ cwd }: { cwd: string }) => ({ allowed: true, cwd }),
			resolveProjectContext: (context: unknown) => context,
			resolveSession: async () => ({ sessionId }),
			openSessions,
		} as unknown as AcpRuntimeDependencies,
	)
	runtimes.push(runtime)
	const request = () => ({
		sessionId,
		cwd,
		history: [],
		filesystem: undefined,
		onEvent: () => {},
		signal: new AbortController().signal,
		ask: async () => ({ kind: 'approve' as const }),
	})
	/** How often the note stands in the last request the model was sent. */
	const notes = () =>
		JSON.stringify(provider.requests.at(-1)?.messages).split(
			JSON.stringify(RETRY_AFTER_ERROR_NOTE).slice(1, -1),
		).length - 1
	return {
		notes,
		send: (prompt: string) => runtime.gateway.prompt({ ...request(), prompt }),
		retry: async () => {
			const run = runtime.repeatFailedPrompt?.({ ...request(), prompt: '' })
			if (!run) throw new Error('This engine cannot try a message again.')
			return run
		},
	}
}

it('tells the model what was done stays done, when a reply that ran a step is tried again', async () => {
	let step: 'write-then-fail' | 'answer' = 'write-then-fail'
	const chat = await conversation(() => step)
	await expect(chat.send('Post the note.')).resolves.toMatchObject({
		stopReason: 'error',
	})
	expect(chat.notes()).toBe(0)

	// The attempt after the first one fails without a step of its own: the earlier step still counts.
	await expect(chat.retry()).resolves.toMatchObject({ stopReason: 'error' })
	expect(chat.notes()).toBe(1)

	step = 'answer'
	const retried = await chat.retry()
	expect(retried).toMatchObject({ stopReason: 'end_turn' })
	expect(chat.notes()).toBe(1)
	// The conversation holds the person's message once and never the note.
	const history = retried?.history ?? []
	expect(
		history.filter((message) => (message as { content?: unknown }).content === 'Post the note.'),
	).toHaveLength(1)
	expect(JSON.stringify(history)).not.toContain('earlier attempt')

	// The next message is an ordinary one.
	await expect(chat.send('And now?')).resolves.toMatchObject({
		stopReason: 'end_turn',
	})
	expect(chat.notes()).toBe(0)
})

it('adds nothing when the failed reply had run no step', async () => {
	let step: 'fail-before' | 'answer' = 'fail-before'
	const chat = await conversation(() => step)
	await expect(chat.send('Post the note.')).resolves.toMatchObject({
		stopReason: 'error',
	})
	step = 'answer'
	await expect(chat.retry()).resolves.toMatchObject({ stopReason: 'end_turn' })
	expect(chat.notes()).toBe(0)
})
