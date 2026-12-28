import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DiskSessionLog, MockLLMProvider, query } from '@namzu/sdk'
import type { LLMProvider, QueryParams, SessionEvent } from '@namzu/sdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import {
	closeSessions,
	openSessions,
	startConversation,
} from '../../integrations/sessions/store.js'
import { decideHeadlessTrust } from '../../permissions/headless-trust.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'
import { createDesktopHostExtensions } from '../desktop-host.js'

/**
 * The app closes while a reply is on the screen. Closing the engine stops the turn where it
 * stands, whatever it was about to write; what was shown is there when the conversation is
 * opened again. The write the close arrives during is held, so nothing here depends on timing.
 */

let root: string
let cwd: string
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'namzu-closed-reply-'))
	cwd = join(root, 'project')
	mkdirSync(join(cwd, '.git'), { recursive: true })
	mkdirSync(join(root, 'state'))
	vi.stubEnv('NAMZU_HOME', join(root, 'state'))
})
afterEach(() => {
	vi.restoreAllMocks()
	vi.unstubAllEnvs()
	removeTempDir(root)
})

const ANSWER = 'The answer to your question is forty-two, as computed.'

async function fixture(provider: LLMProvider = new MockLLMProvider({ turns: [{ text: ANSWER }] })) {
	const runtime = createCliAcpRuntime(
		{ config: {}, formatter: { name: 'text', print() {}, info() {}, error() {} } },
		{
			decideTrust: decideHeadlessTrust,
			resolveSession: async (sessionId: string) => ({ sessionId }),
		} as unknown as AcpRuntimeDependencies,
	)
	const host = createDesktopHostExtensions(runtime, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const state = await openSessions(cwd)
	const sessionId = await startConversation(state)
	const log = DiskSessionLog.at(state.paths, { sessionId })
	const stop = new AbortController()
	const turn = query({
		provider,
		toolsets: [],
		resumeHandler: async () => ({ action: 'approve_tools' }),
		sessionLog: log,
		signal: stop.signal,
		agentId: 'reader',
		agentName: 'Reader',
		messages: [{ role: 'user', content: 'Ask.' }],
		workingDirectory: cwd,
		turnConfig: { model: 'mock', tokenBudget: 100_000, timeoutMs: 30_000, maxIterations: 4 },
		projectId: state.projectId,
		sessionId,
		topicId: state.topicId,
		tenantId: state.tenantId,
	} as unknown as QueryParams)
	const rows = async () =>
		(await host['namzu/conversations/history']({ sessionId })).messages.filter(
			(row: { role: string }) => row.role === 'assistant',
		)
	return {
		log,
		stop,
		turn,
		rows,
		replies: async () => (await rows()).map((row: { text: string }) => row.text),
		close: async () => {
			closeSessions(state)
			await runtime.close()
		},
	}
}

/** What closing the engine does to a turn: its signal is aborted and its stream is returned. */
function closeTurn(f: Awaited<ReturnType<typeof fixture>>) {
	f.stop.abort(new DOMException('Agent session closed.', 'AbortError'))
	return f.turn.return(undefined as never)
}

it('keeps a whole reply when the close arrives while its end is still being written', async () => {
	const f = await fixture()
	try {
		const append = f.log.append.bind(f.log)
		let reached!: () => void
		let release!: () => void
		const held = new Promise<void>((resolve) => {
			reached = resolve
		})
		const gate = new Promise<void>((resolve) => {
			release = resolve
		})
		vi.spyOn(f.log, 'append').mockImplementation(async (lease, draft) => {
			if (draft.type === 'message_completed') {
				reached()
				await gate
			}
			return append(lease, draft)
		})
		let shown = ''
		for (;;) {
			const next = f.turn.next()
			const event = await Promise.race([next, held.then(() => undefined)])
			if (event === undefined) {
				// The reply is all on the screen and its record is on the way to the disk.
				const closed = closeTurn(f)
				release()
				await next
				await closed
				break
			}
			const said = event.value as SessionEvent
			if (said.type === 'text_delta') shown += said.text
		}
		expect(shown).toBe(ANSWER)
		expect(await f.replies()).toEqual([ANSWER])
	} finally {
		await f.close()
	}
})

it('keeps the part of a reply that was shown when the close arrives between two pieces', async () => {
	const f = await fixture()
	try {
		let shown = ''
		while (!shown) {
			const event = (await f.turn.next()).value as SessionEvent
			if (event.type === 'text_delta') shown += event.text
		}
		await closeTurn(f)
		expect(shown.length).toBeLessThan(ANSWER.length)
		expect(await f.replies()).toEqual([shown])
	} finally {
		await f.close()
	}
})

const SOURCE = {
	sourceKind: 'web',
	url: 'https://example.com/a',
	citedText: 'forty-two',
	documentIndex: 0,
}

it('keeps the sources of a whole reply that was never recorded as a message', async () => {
	const f = await fixture({
		id: 'mock',
		name: 'Mock',
		async *chatStream() {
			yield { id: 'r', delta: { content: ANSWER } }
			yield {
				id: 'r',
				delta: { citation: SOURCE },
				finishReason: 'stop',
				usage: {
					promptTokens: 4,
					completionTokens: 2,
					totalTokens: 6,
					cachedTokens: 0,
					cacheWriteTokens: 0,
				},
			}
		},
	} as unknown as LLMProvider)
	try {
		for (;;) {
			const event = (await f.turn.next()).value as SessionEvent
			if (event.type === 'message_completed') break
		}
		await closeTurn(f)
		expect(await f.rows()).toMatchObject([{ text: ANSWER, citations: [SOURCE] }])
	} finally {
		await f.close()
	}
})

it('shows a finished turn’s reply once', async () => {
	const f = await fixture()
	try {
		while (!(await f.turn.next()).done) {}
		expect(await f.replies()).toEqual([ANSWER])
	} finally {
		await f.close()
	}
})
