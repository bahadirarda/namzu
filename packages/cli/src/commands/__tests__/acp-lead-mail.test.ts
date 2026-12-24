/**
 * A thread's or teammate's report to the lead belongs to the lead's conversation, whatever the
 * window shows. A Desktop engine has no terminal listening, so the engine session collects the
 * message itself, tells the app so an idle conversation starts a turn, and gives the text to that
 * turn as its message; it is told once.
 */
import { type Message, asSessionId } from '@namzu/sdk'
import { describe, expect, it, vi } from 'vitest'
import { fixtureUuid } from '../../../../sdk/src/test-support/ids.js'
import { createMonitorInbox } from '../../integrations/monitors/inbox.js'
import type { Preferences } from '../../integrations/providers/index.js'
import type { SubagentMessage } from '../../integrations/subagents/runtime.js'
import {
	WORKFLOW_CAPABILITY,
	WORK_ENDED_NOTIFICATION,
	WORK_WAKE_PREFIX,
} from '../../integrations/workflows/desktop.js'
import type { SendOptions } from '../../tui/agent.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'

function fixture() {
	const sessionId = asSessionId(fixtureUuid('lead-mail-owner'))
	const preferences: Preferences = {
		version: 3,
		providers: [{ id: 'zen', model: 'selected' }],
		allowCapabilityMismatch: true,
		subagents: { active: [] },
	}
	const inbox = createMonitorInbox()
	const listeners: ((message: SubagentMessage) => void)[] = []
	const sent: { messages: readonly Message[]; options: SendOptions }[] = []
	const send = vi.fn((messages: readonly Message[], options: SendOptions) =>
		(async function* () {
			sent.push({ messages, options })
			options.onConversationMessages?.(messages)
			yield { kind: 'done', stopReason: 'end_turn' } as const
		})(),
	)
	const monitors = {
		...inbox,
		get size() {
			return inbox.size
		},
		jobs: () => ({ commands: 0, monitors: 0 }),
		stopRunning: async () => {},
		stats: () => ({ stdoutChars: 0 }),
	}
	const createSession = vi.fn(async () => ({
		hasProvider: true,
		errorHint: null,
		mcpFailed: [],
		close: vi.fn(async () => {}),
		reasoningEffortLevels: ['low'] as const,
		reasoningEffortDefault: 'low' as const,
		jobs: () => [],
		monitors,
		send,
		onSubagentMessage: (listener: (message: SubagentMessage) => void) => {
			listeners.push(listener)
			return () => {}
		},
	}))
	const announce = vi.fn()
	const runtime = createCliAcpRuntime(
		{
			config: {},
			formatter: { name: 'text', print: () => {}, info: () => {}, error: () => {} },
		},
		{
			probe: async () => ({
				preferences,
				detected: [
					{ entry: { id: 'zen', label: 'Zen', defaultModel: 'selected' }, apiKey: 'synthetic' },
				],
				needsRepickReason: null,
			}),
			createSession,
			describeReasoning: async () => ({ effortLevels: ['low'] as const, effortDefault: 'low' }),
			readPlugins: async () => ({ plugins: [], live: false, canChange: false }),
			decideTrust: ({ cwd }: { cwd: string }) => ({ allowed: true, cwd }),
			resolveProjectContext: (ctx: unknown) => ctx,
			resolveSession: async (wire: string) => ({ sessionId: asSessionId(wire) }),
		} as unknown as AcpRuntimeDependencies,
		{ clientOffers: (name: string) => name === WORKFLOW_CAPABILITY, announce },
	)
	const prompt = (text: string) =>
		runtime.gateway.prompt({
			sessionId,
			prompt: text,
			cwd: '/project',
			history: [],
			filesystem: undefined,
			signal: new AbortController().signal,
			onEvent: () => {},
			ask: async () => ({ kind: 'approve' }),
			options: { permissionMode: 'prompt' },
		})
	return { runtime, prompt, inbox, sent, announce, sessionId, listeners }
}

const text = (message: Message | undefined): string =>
	typeof message?.content === 'string' ? message.content : JSON.stringify(message?.content ?? '')

const report: SubagentMessage = {
	parentSessionId: 'lead',
	viewId: 'view_1',
	agentId: 'herb-poem',
	description: 'herb poem',
	text: 'The herb poem is done',
	teammate: { team: 'team-1', name: 'herb-poem' },
}

describe('a report to the lead reaches the conversation with no window showing it', () => {
	it('tells the app, and the wake turn carries the report once', async () => {
		const f = fixture()
		try {
			await f.prompt('Start the threads')
			expect(f.listeners).toHaveLength(1)
			f.announce.mockClear()
			f.listeners[0]?.(report)
			// Named for the application's notice: who wrote, not what.
			expect(f.announce).toHaveBeenCalledWith(WORK_ENDED_NOTIFICATION, {
				sessionId: f.sessionId,
				news: { title: 'herb-poem', event: 'note' },
			})
			await f.prompt(WORK_WAKE_PREFIX)
			const last = f.sent.at(-1)?.messages.at(-1)
			expect(text(last)).toContain('The herb poem is done')
			expect(text(last)).toContain('herb-poem')
			expect(text(last)).not.toContain(WORK_WAKE_PREFIX)
			// Told once: a second wake has nothing to report.
			await expect(f.prompt(WORK_WAKE_PREFIX)).rejects.toThrow('Nothing new to report.')
		} finally {
			await f.runtime.close()
		}
	})

	it('keeps a report that arrives mid-turn for the next turn', async () => {
		const f = fixture()
		try {
			await f.prompt('Start the threads')
			f.listeners[0]?.(report)
			await f.prompt('What is new?')
			expect(JSON.stringify(f.sent.at(-1)?.options.hostContext?.())).toContain(
				'The herb poem is done',
			)
			await f.prompt('And now?')
			expect(f.sent.at(-1)?.options.hostContext).toBeUndefined()
		} finally {
			await f.runtime.close()
		}
	})
})
