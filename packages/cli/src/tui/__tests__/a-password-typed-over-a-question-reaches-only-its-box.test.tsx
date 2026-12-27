/**
 * The terminal's two cards that wait beside a running reply, in the whole app: a question the reply
 * did not stop for, and the hidden box for a command's password. What is typed or pasted while the
 * box is open reaches the box alone; the question is still there afterwards, and its answer is sent
 * once, as the person's own message.
 *
 * The session is mocked at `send()`: it asks through the same two options the real one reads.
 */

import { render } from 'ink-testing-library'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Preferences } from '../../integrations/providers/index.js'
import { genericPresenter } from '../__fixtures__/generic-presenter.js'
import type { AgentEvent, AgentSession, SendOptions } from '../agent.js'
import type { TuiContext } from '../types.js'

const PREFS: Preferences = { version: 3, providers: [{ id: 'openai' }], subagents: { active: [] } }

/** What each turn was sent, and what each password box answered. */
const sent: string[] = []
const secrets: (string | undefined)[] = []
const interrupted: boolean[] = []
let askNow: () => void = () => {}

vi.mock('../../integrations/trust/store.js', () => ({ isTrusted: () => true, trustDir: () => {} }))
vi.mock('../../integrations/updates.js', () => ({ checkUpdates: async () => [] }))
vi.mock('../../integrations/sessions/store.js', () => ({
	activeConversationTurn: async () => undefined,
	openSessions: async () => ({ tenantId: 't' }),
	// The store keeps the id the app chose at open, as the real one does.
	startConversation: async (_sessions: unknown, id?: string) => id ?? 'conv',
	requireWritableConversation: async () => {},
	appendMessages: async () => {},
	listRecent: async () => [],
	loadConversation: async () => [],
}))
vi.mock('../../user-commands/store.js', () => ({ discoverUserCommands: () => [] }))

function textOf(content: unknown): string {
	if (typeof content === 'string') return content
	return (content as { text?: string }[]).map((part) => part.text ?? '').join('')
}

vi.mock('../agent.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../agent.js')>()
	return {
		...actual,
		probeAgentSession: async () => ({
			preferences: PREFS,
			needsRepickReason: null,
			detected: [],
		}),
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
			agentIds: [],
			configNotices: [],
			instructionFiles: [],
			skippedInstructionFiles: [],
			mcpConnected: [],
			mcpFailed: [],
			resumeDurable: async () => {
				throw new Error('not used by the TUI')
			},
			resumePaused: () => {
				throw new Error('resumePaused is not part of this test')
			},
			close: async () => {},
			promptExemptTools: () => [],
			send: async function* (messages, opts?: SendOptions): AsyncIterable<AgentEvent> {
				sent.push(textOf(messages.at(-1)?.content))
				if (sent.length === 1) {
					const go = new Promise<void>((resolve) => {
						askNow = resolve
					})
					opts?.onAsyncQuestions?.(
						[{ title: 'Which audience is this for?', options: ['Board', 'Engineers'] }],
						'toolu_q1',
					)
					yield { kind: 'delta', text: 'ASKED' } as AgentEvent
					await go
					secrets.push(
						await opts?.onSecret?.(
							{ prompt: 'Enter passphrase for key:', program: 'ssh', command: 'ssh host' },
							opts.signal ?? new AbortController().signal,
						),
					)
					interrupted.push(opts?.signal?.aborted === true)
					yield { kind: 'delta', text: ' UNLOCKED' } as AgentEvent
				} else {
					yield { kind: 'delta', text: 'THANKS' } as AgentEvent
				}
				yield { kind: 'done' } as AgentEvent
			},
		}),
	}
})

const { App } = await import('../App.js')

const ctx: TuiContext = {
	cwd: process.cwd(),
	version: '0.0.0-test',
	rules: [],
	skipPermissions: false,
} as unknown as TuiContext

const mounted: Array<{ unmount: () => void }> = []
afterEach(() => {
	for (const m of mounted.splice(0)) m.unmount()
	sent.length = 0
	secrets.length = 0
	interrupted.length = 0
})

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms))
const ENTER = '\r'
const ESC = '\u001b'
const DOWN = '\u001b[B'
const SHIFT_LEFT = '\u001b[1;2D'
const paste = (text: string) => `\u001b[200~${text}\u001b[201~`

/** No deadline of its own: a frame that never shows it is a hang the test's timeout reports. */
async function until(met: () => boolean) {
	while (!met()) await tick(10)
}
const shows = (harness: { lastFrame: () => string | undefined }, needle: string) =>
	until(() => (harness.lastFrame() ?? '').includes(needle))

async function withAQuestionWaiting() {
	const harness = render(<App ctx={ctx} />)
	mounted.push(harness)
	await shows(harness, 'Type a message')
	await tick(60)
	harness.stdin.write('go')
	await shows(harness, 'go')
	harness.stdin.write(ENTER)
	await shows(harness, 'shift+← to answer')
	await tick()
	return harness
}

describe('a password box over a waiting question', () => {
	it('takes what is typed and pasted, and the question answers nothing until the person does', async () => {
		const harness = await withAQuestionWaiting()
		// The question is opened and holds the keys when the box arrives.
		harness.stdin.write(SHIFT_LEFT)
		await shows(harness, 'ctrl+] skip')
		askNow()
		await shows(harness, 'enter send · esc cancel')
		await tick()

		harness.stdin.write('2')
		await shows(harness, '•')
		harness.stdin.write(paste('hunter\n'))
		await shows(harness, '•••••••')
		harness.stdin.write(ENTER)
		await shows(harness, 'UNLOCKED')
		await tick()

		expect(secrets).toEqual(['2hunter'])
		// Neither the digit nor the Enter reached the question: it is open on its first row.
		expect(sent).toEqual(['go'])
		await shows(harness, '❯ 1. Board')
		for (const frame of harness.frames) expect(frame).not.toContain('hunter')

		harness.stdin.write(DOWN)
		await shows(harness, '❯ 2. Engineers')
		harness.stdin.write(ENTER)
		await shows(harness, 'THANKS')
		expect(sent).toEqual(['go', '> Which audience is this for?\nEngineers'])
		expect(harness.lastFrame()).not.toContain('shift+← to answer')
	})

	it('is cancelled by Esc without stopping the reply', async () => {
		const harness = await withAQuestionWaiting()
		askNow()
		await shows(harness, 'enter send · esc cancel')
		await tick()
		harness.stdin.write('abc')
		await shows(harness, '•••')
		harness.stdin.write(ESC)
		await shows(harness, 'UNLOCKED')

		expect(secrets).toEqual([undefined])
		expect(interrupted).toEqual([false])
		expect(sent).toEqual(['go'])
		// The message box has none of it, and the question still waits.
		await shows(harness, 'Type a message')
		expect(harness.lastFrame()).toContain('shift+← to answer')
	})
})
