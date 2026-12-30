/**
 * What a session held in the background tells its holder, and what it does with a message handed to
 * it, against a rendered `<App>` with a fake holder line and a fake provider.
 */

import { render } from 'ink-testing-library'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Preferences } from '../../integrations/providers/index.js'
import type { KeptProgram, Said } from '../../keep/program.js'
import type { SaidMessage } from '../../keep/protocol.js'
import { genericPresenter } from '../__fixtures__/generic-presenter.js'
import type { AgentEvent, AgentSession } from '../agent.js'
import type { TuiContext } from '../types.js'

const PREFS: Preferences = { version: 3, providers: [{ id: 'openai' }], subagents: { active: [] } }

const held = vi.hoisted(() => ({
	reports: [] as Said[],
	say: undefined as ((said: SaidMessage) => void) | undefined,
}))
/** What each turn was sent. */
const sent: unknown[] = []
/** What a turn yields, by the text it was sent. */
let reply: (text: unknown) => AsyncIterable<AgentEvent>

vi.mock('../../keep/program.js', () => {
	const program: KeptProgram = {
		id: 'ab12cd34',
		watched: () => false,
		onViewers: () => () => {},
		onSay: (listener) => {
			held.say = listener
			return () => {}
		},
		onWaiting: () => () => {},
		report: (said) => void held.reports.push(said),
		printing: () => {},
		drawn: () => {},
		detach: async () => {},
	}
	return { keptProgram: () => program, takeKeptProgram: () => program }
})
vi.mock('../../integrations/trust/store.js', () => ({ isTrusted: () => true, trustDir: () => {} }))
vi.mock('../../integrations/updates.js', () => ({ checkUpdates: async () => [] }))
vi.mock('../../user-commands/store.js', () => ({ discoverUserCommands: () => [] }))
vi.mock('../../integrations/sessions/store.js', () => ({
	activeConversationTurn: async () => undefined,
	openSessions: async () => ({ tenantId: 't' }),
	startConversation: async () => 'conv',
	requireWritableConversation: async () => {},
	appendMessages: async () => {},
	listRecent: async () => [],
	loadConversation: async () => [],
}))
vi.mock('../agent.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../agent.js')>()
	return {
		...actual,
		probeAgentSession: async () => ({ preferences: PREFS, needsRepickReason: null, detected: [] }),
		createAgentSession: async (): Promise<AgentSession> => ({
			hasProvider: true,
			sandbox: { unconfined: true, enforced: [], required: [] },
			compact: async () => null,
			providerSummary: 'a-provider',
			modelSummary: 'a-model',
			toolNames: () => ['bash'],
			presenter: genericPresenter,
			errorHint: null,
			errorKind: null,
			instructionFiles: [],
			skippedInstructionFiles: [],
			mcpConnected: [],
			mcpFailed: [],
			agentIds: [],
			configNotices: [],
			resumeDurable: async () => {
				throw new Error('not used by the TUI')
			},
			resumePaused: () => {
				throw new Error('not part of this test')
			},
			close: async () => {},
			promptExemptTools: () => [],
			send: (messages) => {
				const text = messages.at(-1)?.content
				sent.push(text)
				return reply(text)
			},
		}),
	}
})

const { App } = await import('../App.js')

const mounted: { unmount: () => void }[] = []

afterEach(() => {
	for (const h of mounted.splice(0)) h.unmount()
	held.reports.length = 0
	held.say = undefined
	sent.length = 0
})

const ctx: TuiContext = { cwd: process.cwd(), version: '0.0.0-test' }
const state = () => held.reports.at(-1)?.state

async function started() {
	const harness = render(<App ctx={ctx} />)
	mounted.push(harness)
	await vi.waitFor(() => expect(held.say).toBeDefined())
	await vi.waitFor(() => expect(state()).toBe('idle'))
	return harness
}

describe('a session held in the background', () => {
	it('sends a handed message as a turn, and only once no card waits on the person', async () => {
		let answer: (() => void) | undefined
		reply = async function* (text) {
			if (text === 'first') {
				await new Promise<void>((resolve) => {
					answer = resolve
				})
			}
			yield { kind: 'done' } as AgentEvent
		}
		await started()

		held.say?.({ typed: 'first' })
		await vi.waitFor(() => expect(sent).toEqual(['first']))
		held.say?.({ typed: 'y' })
		await vi.waitFor(() => expect(state()).toBe('working'))
		expect(sent).toEqual(['first'])

		answer?.()
		await vi.waitFor(() => expect(sent).toEqual(['first', 'y']))
		await vi.waitFor(() => expect(state()).toBe('idle'))
	})

	it('says it waits on the person when a reply pauses for them', async () => {
		reply = async function* () {
			yield {
				kind: 'paused',
				turnId: 'turn-1',
				handoff: { reason: 'Sign in first.' },
			} as unknown as AgentEvent
		}
		await started()

		held.say?.({ typed: 'go' })

		await vi.waitFor(() => expect(sent).toEqual(['go']))
		await vi.waitFor(() => expect(state()).toBe('waiting'))
	})

	it('counts a reply that will go on by itself as work', async () => {
		reply = async function* () {
			yield {
				kind: 'paused',
				turnId: 'turn-1',
				checkpointId: 'cp-1',
				reason: 'fetch failed',
				explanation: { id: 'provider.network' },
				providerError: { kind: 'network' },
			} as unknown as AgentEvent
		}
		const app = await started()
		const before = held.reports.length

		held.say?.({ typed: 'go' })

		// The reply is over, as the pause on screen says: what keeps the session from being ended for
		// idleness is the retry it owes.
		await vi.waitFor(() => expect(app.lastFrame()).toContain('esc stop'))
		// Time for the draw that shows the pause to be reported; more of it changes nothing.
		await new Promise((resolve) => setTimeout(resolve, 100))
		expect(held.reports.slice(before).map((said) => said.state)).not.toContain('idle')
		expect(state()).toBe('working')
	})
})
