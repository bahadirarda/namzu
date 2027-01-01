/**
 * What the terminal is told (`program-status.ts`) after a reply that paused: one that tries again
 * by itself is still working, and one that waits for the person is not done. The rendered App is
 * driven, and the facts it reports are read through the state function.
 */

import { render } from 'ink-testing-library'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Preferences } from '../../integrations/providers/index.js'
import { fakeAgentSession } from '../__fixtures__/agent-session.js'
import type { AgentEvent } from '../agent.js'
import { type ProgramFacts, programState, programStatus } from '../program-status.js'

const PREFS: Preferences = { version: 3, providers: [{ id: 'openai' }], subagents: { active: [] } }

const paused = (providerError: Record<string, unknown>): AgentEvent =>
	({
		kind: 'paused',
		turnId: '3b0329bb-f60a-48dc-9552-1b386c52cfe8',
		checkpointId: '01a12552-fe6b-733f-bdfd-ee9abb0b6021',
		reason: 'paused',
		explanation: { id: `provider.${providerError.kind}`, message: 'x', hint: 'y' },
		providerError,
	}) as unknown as AgentEvent

const facts = vi.hoisted(() => ({ providerError: {} as Record<string, unknown> }))

vi.mock('../../integrations/trust/store.js', () => ({ isTrusted: () => true, trustDir: () => {} }))
vi.mock('../../integrations/updates.js', () => ({ checkUpdates: async () => [] }))
vi.mock('../../user-commands/store.js', () => ({ discoverUserCommands: () => [] }))
vi.mock('../../integrations/sessions/store.js', () => ({
	readConversationRecords: async () => null,
	activeConversationTurn: async () => undefined,
	openSessions: async () => ({ tenantId: 't', root: '/namzu-test-no-such-home' }),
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
		createAgentSession: async () =>
			fakeAgentSession({
				send: async function* (): AsyncIterable<AgentEvent> {
					yield paused(facts.providerError)
				},
			}),
	}
})

const { App } = await import('../App.js')

let harness: ReturnType<typeof render> | undefined
const reports: ProgramFacts[] = []

beforeEach(() => {
	reports.length = 0
	vi.spyOn(programStatus, 'report').mockImplementation((next) => {
		reports.push(next)
	})
	vi.useFakeTimers({
		toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
	})
})
afterEach(() => {
	harness?.unmount()
	vi.useRealTimers()
	vi.restoreAllMocks()
})

/** Look again after each turn of the event loop (setImmediate is not faked). */
async function until(read: () => boolean, why: string): Promise<void> {
	for (let turn = 0; turn < 2_000; turn++) {
		if (read()) return
		await new Promise<void>((resolve) => setImmediate(resolve))
	}
	expect(read(), `${why}: ${harness?.lastFrame()}`).toBe(true)
}

const shows = (words: string) => (harness?.lastFrame() ?? '').replace(/\s+/g, ' ').includes(words)

/** The state the terminal would be told, before the person has seen how the turn ended. */
const told = () => {
	const last = reports.at(-1)
	return last && programState(last).state
}

async function send(shown: string): Promise<void> {
	harness = render(<App ctx={{ cwd: '/w', version: '0.0.0-test' }} />)
	await until(() => shows('Type a message'), 'no composer')
	harness.stdin.write('go')
	await vi.advanceTimersByTimeAsync(40)
	harness.stdin.write('\r')
	await until(() => shows(shown), 'no pause')
	// The report follows the draw that shows the pause.
	await vi.advanceTimersByTimeAsync(40)
}

describe('the terminal’s status after a paused reply', () => {
	it('stays working while the reply will try again by itself', async () => {
		facts.providerError = { kind: 'network', providerId: 'openai', providerCode: 'ECONNRESET' }
		await send('trying again in')
		expect(told()).toBe('working')
	})

	it('says it broke off when the person has to continue it', async () => {
		facts.providerError = { kind: 'auth', providerId: 'openai', status: 401 }
		await send('Paused.')
		expect(shows('trying again in')).toBe(false)
		expect(told()).toBe('error')
	})
})
