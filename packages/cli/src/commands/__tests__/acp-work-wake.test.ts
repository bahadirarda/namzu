/**
 * Owner decision (2026-12-07): background commands that end while nobody is reading wake an idle
 * Desktop conversation the way a workflow's end does, so the model says which finished, by the
 * title the person sees. The engine tells the app (`namzu/work/ended`); the app sends the wake
 * prompt; the turn's message is the jobs' own end notice, never the person's words. A wake with
 * nothing to report is refused, and a turn that is running delivers the notice itself.
 */
import { type BackgroundJob, type Message, asSessionId } from '@namzu/sdk'
import { describe, expect, it, vi } from 'vitest'
import { fixtureUuid } from '../../../../sdk/src/test-support/ids.js'
import { createMonitorInbox } from '../../integrations/monitors/inbox.js'
import type { Preferences } from '../../integrations/providers/index.js'
import {
	WORKFLOW_CAPABILITY,
	WORK_ENDED_NOTIFICATION,
	WORK_WAKE_PREFIX,
} from '../../integrations/workflows/desktop.js'
import type { SendOptions } from '../../tui/agent.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'

const job = (over: Partial<BackgroundJob> = {}): BackgroundJob =>
	({
		id: 'job_1',
		kind: 'command',
		command: 'sleep 3',
		description: 'Background command A: 3-second timed task',
		status: 'completed',
		exitCode: 0,
		startedAt: 1,
		completedAt: 2,
		owner: 'o',
		...over,
	}) as unknown as BackgroundJob

function fixture() {
	const sessionId = asSessionId(fixtureUuid('work-wake-owner'))
	const preferences: Preferences = {
		version: 3,
		providers: [{ id: 'zen', model: 'selected' }],
		allowCapabilityMismatch: true,
		subagents: { active: [] },
	}
	const inbox = createMonitorInbox()
	const sent: { messages: readonly Message[]; options: SendOptions }[] = []
	/** What happens while the next turn runs. */
	const during: { run?: () => void } = {}
	const send = vi.fn((messages: readonly Message[], options: SendOptions) =>
		(async function* () {
			sent.push({ messages, options })
			during.run?.()
			during.run = undefined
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
	return { runtime, prompt, inbox, sent, announce, sessionId, during }
}

const text = (message: Message | undefined): string =>
	typeof message?.content === 'string' ? message.content : JSON.stringify(message?.content ?? '')

describe('background commands wake an idle Desktop conversation', () => {
	it('tells the app when a command ends with nobody reading', async () => {
		const f = fixture()
		try {
			await f.prompt('Start the jobs')
			f.announce.mockClear()
			f.inbox.addExit(job())
			expect(f.announce).toHaveBeenCalledWith(WORK_ENDED_NOTIFICATION, { sessionId: f.sessionId })
		} finally {
			await f.runtime.close()
		}
	})

	it('does not wake for a stop the person asked for', async () => {
		const f = fixture()
		try {
			await f.prompt('Start the jobs')
			f.announce.mockClear()
			f.inbox.addExit(job({ status: 'killed' }))
			expect(f.announce).not.toHaveBeenCalled()
		} finally {
			await f.runtime.close()
		}
	})

	it('sends the end notice, with its title, as the wake turn message and nothing the person typed', async () => {
		const f = fixture()
		try {
			await f.prompt('Start the jobs')
			f.inbox.addExit(job())
			await f.prompt(WORK_WAKE_PREFIX)
			const wake = f.sent.at(-1)
			const last = wake?.messages.at(-1)
			expect(text(last)).toContain('Background command A: 3-second timed task')
			expect(text(last)).not.toContain(WORK_WAKE_PREFIX)
			expect(wake?.options.typedInput).toBe('')
		} finally {
			await f.runtime.close()
		}
	})

	it('refuses a wake with nothing to report', async () => {
		const f = fixture()
		try {
			await f.prompt('Start the jobs')
			await expect(f.prompt(WORK_WAKE_PREFIX)).rejects.toThrow('Nothing new to report.')
		} finally {
			await f.runtime.close()
		}
	})

	it('says nothing while a turn runs, and says it once when the turn did not carry it', async () => {
		const f = fixture()
		try {
			await f.prompt('Start the jobs')
			f.announce.mockClear()
			let saidDuring = -1
			f.during.run = () => {
				f.inbox.addExit(job())
				saidDuring = f.announce.mock.calls.length
			}
			await f.prompt('Keep going')
			expect(saidDuring).toBe(0)
			expect(f.announce.mock.calls).toEqual([[WORK_ENDED_NOTIFICATION, { sessionId: f.sessionId }]])
		} finally {
			await f.runtime.close()
		}
	})

	it('wakes no turn for an end the running turn carried to the model', async () => {
		const f = fixture()
		try {
			await f.prompt('Start the jobs')
			f.announce.mockClear()
			f.during.run = () => {
				f.inbox.addExit(job())
				f.inbox.take()
			}
			await f.prompt('Keep going')
			expect(f.announce).not.toHaveBeenCalled()
		} finally {
			await f.runtime.close()
		}
	})
})
