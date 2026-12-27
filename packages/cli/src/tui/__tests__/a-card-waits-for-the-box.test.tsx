/**
 * A card that arrives while the message box holds something unsent waits for it.
 *
 * Asserted against a rendered `<App>` with a turn running: what a key does while
 * the card waits, where an Enter goes, and what Ctrl+C does to a card nobody has
 * seen. `card-gate.test.ts` has the holding itself.
 */

import { render } from 'ink-testing-library'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Message } from '@namzu/sdk'

import type { Preferences } from '../../integrations/providers/index.js'
import { genericPresenter } from '../__fixtures__/generic-presenter.js'
import type { AgentEvent, AgentSession, PermissionDecision, PermissionRequest } from '../agent.js'
import { APPROVAL_SETTLE_MS } from '../consent-timing.js'
import type { TuiContext } from '../types.js'

const PREFS: Preferences = { version: 3, providers: [{ id: 'openai' }], subagents: { active: [] } }

/** What the running turn asks, once the test says so. */
let asks: 'permission' | 'question' = 'permission'
let askNow: () => void = () => {}
let endTurn: () => void = () => {}
let asked = Promise.resolve()
let ended = Promise.resolve()
const decisions: PermissionDecision[] = []
const answers: unknown[] = []
/** The text each turn was started with, in order. */
const turns: string[] = []
/** What the running turn would be handed at its next request. */
let inbound: () => readonly Message[] = () => []
let signal: AbortSignal | undefined

vi.mock('../../integrations/trust/store.js', () => ({ isTrusted: () => true, trustDir: () => {} }))
vi.mock('../../integrations/updates.js', () => ({ checkUpdates: async () => [] }))
vi.mock('../../integrations/sessions/store.js', () => ({
	activeConversationTurn: async () => undefined,
	openSessions: async () => ({ tenantId: 't' }),
	startConversation: async () => 'conv',
	requireWritableConversation: async () => {},
	appendMessages: async () => {},
	listRecent: async () => [],
	loadConversation: async () => [],
}))
vi.mock('../../user-commands/store.js', () => ({ discoverUserCommands: () => [] }))
vi.mock('../agent.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../agent.js')>()
	return {
		...actual,
		probeAgentSession: async () => ({
			preferences: PREFS,
			needsRepickReason: null,
			detected: [],
		}),
		createAgentSession: async (): Promise<AgentSession> =>
			({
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
					throw new Error('resumePaused is not part of this test')
				},
				close: async () => {},
				allowForSession: () => undefined,
				commandArguments: new Map([['bash', 'command']]),
				promptExemptTools: () => [],
				send: async function* (messages, opts): AsyncIterable<AgentEvent> {
					turns.push(String(messages.at(-1)?.content ?? ''))
					if (turns.length > 1) {
						yield { kind: 'done' } as AgentEvent
						return
					}
					inbound = () => opts?.inboundMessages?.() ?? []
					signal = opts?.signal
					yield { kind: 'delta', text: 'working' } as AgentEvent
					await asked
					if (asks === 'question') {
						answers.push(
							await opts?.onQuestion?.({
								questionId: 'q1',
								question: 'Which audience is this for?',
								header: 'Audience',
								options: [
									{ id: 'opt_1', label: 'Board' },
									{ id: 'opt_2', label: 'Engineers' },
								],
								multiSelect: false,
								allowFreeText: true,
							}),
						)
					} else {
						const decision = await opts?.onPermission?.({
							toolCalls: [
								{ id: 'call-1', name: 'bash', input: { command: 'ls' }, isDestructive: false },
							],
						} as unknown as PermissionRequest)
						if (decision) decisions.push(decision)
					}
					await ended
					yield { kind: 'done' } as AgentEvent
				},
			}) as AgentSession,
	}
})

const { App } = await import('../App.js')

const ctx: TuiContext = { cwd: process.cwd(), version: '0.0.0-test' }

let nowMs = 1_000_000
const mounted: Array<{ unmount: () => void }> = []
let stopped = false

beforeEach(() => {
	stopped = false
	asks = 'permission'
	decisions.length = 0
	answers.length = 0
	turns.length = 0
	inbound = () => []
	signal = undefined
	asked = new Promise<void>((resolve) => {
		askNow = resolve
	})
	ended = new Promise<void>((resolve) => {
		endTurn = resolve
	})
	nowMs = 1_000_000
	vi.spyOn(Date, 'now').mockImplementation(() => nowMs)
})

afterEach(() => {
	stopped = true
	askNow()
	endTurn()
	for (const m of mounted.splice(0)) m.unmount()
	vi.restoreAllMocks()
})

/** Lets Ink read a key. Only ever used before asserting that nothing happened. */
const tick = () => new Promise((r) => setTimeout(r, 60))

/** No deadline of its own: a frame that never comes is a hang the test's limit reports. */
async function until(done: () => boolean): Promise<void> {
	while (!done() && !stopped) await new Promise((r) => setTimeout(r, 10))
}

/** A running turn, a draft in the box, and then what the turn asks. */
async function heldCard() {
	const harness = render(<App ctx={ctx} />)
	mounted.push(harness)
	const shows = (text: string) => until(() => (harness.lastFrame() ?? '').includes(text))
	const type = async (text: string) => {
		harness.stdin.write(text)
		await shows(text)
	}
	await shows('a-model')
	await type('go')
	harness.stdin.write('\r')
	await until(() => signal !== undefined)
	await type('and then deploy')
	askNow()
	await shows('Waiting for you')
	return { ...harness, shows }
}

describe('a card held for the message box', () => {
	it('queues the Enter instead of putting it into the reply, and draws the card still open', async () => {
		const { stdin, lastFrame, shows } = await heldCard()
		expect(lastFrame()).not.toContain('enter confirm')

		stdin.write('\r')
		await shows('enter confirm')
		// A message put into a running reply closes what that reply asks.
		expect(inbound()).toEqual([])
		expect(decisions).toEqual([])

		// The Enter that emptied the box is not the card's: its guard counts from the draw.
		stdin.write('\r')
		await tick()
		expect(decisions).toEqual([])

		nowMs += APPROVAL_SETTLE_MS + 1
		stdin.write('y')
		await until(() => decisions.length > 0)
		expect(decisions).toEqual([{ kind: 'approve' }])

		// And the message is sent once, after the reply it waited behind.
		endTurn()
		await until(() => turns.length > 1)
		await tick()
		expect(turns).toEqual(['go', 'and then deploy'])
	})

	it('types y, n and digits into the box and decides nothing', async () => {
		const { stdin, lastFrame, shows } = await heldCard()
		nowMs += APPROVAL_SETTLE_MS + 1
		for (const key of ['y', 'n', '1', '2']) stdin.write(key)
		await shows('and then deployyn12')
		expect(decisions).toEqual([])
		expect(lastFrame()).not.toContain('enter confirm')
	})

	it('holds a question of the model the same way, and no digit answers it unseen', async () => {
		asks = 'question'
		const { stdin, lastFrame, shows } = await heldCard()
		nowMs += APPROVAL_SETTLE_MS + 1
		stdin.write('2')
		await shows('and then deploy2')
		expect(answers).toEqual([])
		expect(lastFrame()).not.toContain('Which audience is this for?')

		stdin.write('\x15')
		await shows('Which audience is this for?')
		expect(answers).toEqual([])
	})

	it('takes the card back when Ctrl+C stops the reply, and never draws it', async () => {
		const { stdin, lastFrame, shows } = await heldCard()

		stdin.write('\x03')
		await until(() => decisions.length > 0)
		expect(decisions[0]?.kind).toBe('reject')
		expect(signal?.aborted).toBe(true)
		// The words stay, and clearing them brings no card of the stopped reply.
		expect(lastFrame()).toContain('and then deploy')
		endTurn()
		stdin.write('\x15')
		await until(() => !(lastFrame() ?? '').includes('and then deploy'))
		await tick()
		expect(lastFrame()).not.toContain('enter confirm')
		expect(decisions).toHaveLength(1)
		await shows('a-model')
	})
})
