/**
 * A model that ends its turn while a background command runs.
 *
 * Guard tests for waiting without polling: nothing pushes the model back to
 * look at a silent command (no check-in, however long it stays quiet), the
 * command's exit wakes the idle session with one notification that names the
 * output file instead of carrying the output, and the person sees one exit row
 * and no "background output" read rows.
 */

import type { BackgroundJob } from '@namzu/sdk'
import { afterEach, expect, it, vi } from 'vitest'

import { createMonitorInbox } from '../../integrations/monitors/inbox.js'
import { createProgressNotices } from '../../integrations/outstanding/progress-notices.js'
import type { Preferences } from '../../integrations/providers/index.js'
import { genericPresenter } from '../__fixtures__/generic-presenter.js'
import type { AgentEvent, AgentSession, SendOptions } from '../agent.js'
import type { TuiContext } from '../types.js'
import { setWakeSettleMs } from '../wake-settle.js'
import { type Screen, renderToScreen } from './support/screen.js'

const PREFS: Preferences = {
	version: 3,
	providers: [{ id: 'openai' }],
	subagents: { active: [] },
}

const sends: (SendOptions | undefined)[] = []
const lastMessages: { text: string; source: unknown }[] = []
const contextAt = (index: number) => sends[index]?.hostContext?.().join('\n\n') ?? ''
const inbox = createMonitorInbox()
let announce: ((job: BackgroundJob) => void) | undefined
let deliverInTurn = false
let startMonitorInTurn = false
let watching = 0
let jobs: BackgroundJob[] = []
/** What the host's own look at running work returned over a long silence, simulated without a timer. */
const said: { key: string; wakes: boolean; text: string }[] = []
const T0 = 1_000_000

function monitorEvent(seq: number, text: string) {
	return {
		id: `b00000009:${seq}`,
		jobId: 'b00000009',
		owner: 'session',
		description: 'errors in deploy log',
		kind: 'output' as const,
		text,
		at: seq,
		command: 'tail -f deploy.log',
	}
}

vi.mock('../../integrations/trust/store.js', () => ({
	isTrusted: () => true,
	trustDir: () => {},
}))
vi.mock('../../integrations/updates.js', () => ({
	checkUpdates: async () => [],
}))
vi.mock('../../integrations/sessions/store.js', () => ({
	activeConversationTurn: async () => undefined,
	openSessions: async () => ({ tenantId: 't' }),
	startConversation: async () => 'conv',
	requireWritableConversation: async () => {},
	appendMessages: async () => {},
	listRecent: async () => [],
	loadConversation: async () => [],
}))
vi.mock('../../user-commands/store.js', () => ({
	discoverUserCommands: () => [],
}))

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
			promptExemptTools: () => [],
			jobs: () => jobs,
			progressNotices: () => {
				// Ten simulated minutes of silence, a look every fifteen seconds.
				const watcher = createProgressNotices()
				const out = []
				for (let at = T0; at <= T0 + 600_000; at += 15_000) {
					out.push(
						...watcher.look({
							now: at,
							jobs: jobs.map((job) => ({
								id: job.id,
								command: job.command,
								status: job.status,
								startedAt: T0,
								alive: true,
							})),
							agents: [],
							workflows: [],
						}),
					)
				}
				said.push(...out)
				return []
			},
			onJobExit: (listener) => {
				announce = listener
				return () => {
					announce = undefined
				}
			},
			monitors: {
				addEvent: (e) => inbox.addEvent(e),
				addEnd: (j, s) => inbox.addEnd(j, s),
				addExit: (j, o) => inbox.addExit(j, o),
				acknowledge: (ids) => inbox.acknowledge(ids),
				peek: () => inbox.peek(),
				take: () => inbox.take(),
				wakes: () => inbox.wakes(),
				get size() {
					return inbox.size
				},
				onChange: (l) => inbox.onChange(l),
				onEvent: (l) => inbox.onEvent?.(l) ?? (() => {}),
				jobs: () => ({ commands: 0, monitors: watching }),
				stopRunning: async () => {},
				stats: () => ({ stdoutChars: 0 }),
			},
			send: async function* (messages, opts?: SendOptions): AsyncIterable<AgentEvent> {
				sends.push(opts)
				const last = messages.at(-1)
				lastMessages.push({
					text: String(last?.content),
					source: (last as { source?: unknown } | undefined)?.source,
				})
				if (deliverInTurn && sends.length === 1) {
					// The kernel put this event on a tool result and said so; the
					// session's own wrapper also clears its ledger (see runTurn).
					const event = monitorEvent(1, 'DEPLOY_IN_TURN')
					inbox.addEvent(event)
					opts?.onMonitorEventsDelivered?.([event.id])
					inbox.acknowledge([event.id])
				}
				if (startMonitorInTurn && sends.length === 1) {
					// The job exists before the tool's end event, as the kernel's does.
					jobs = [
						{
							id: 'b00000009',
							owner: 'session',
							command: 'tail -f deploy.log',
							status: 'running',
							startedAt: 0,
							kind: 'monitor',
							description: 'errors in deploy log',
						},
					]
					watching = 1
					yield {
						kind: 'tool-start',
						toolUseId: 'm1',
						toolName: 'monitor',
						summary: 'errors in deploy log',
					} as AgentEvent
					yield {
						kind: 'tool-end',
						toolUseId: 'm1',
						toolName: 'monitor',
						summary: 'started',
						isError: false,
					} as AgentEvent
				}
				yield { kind: 'delta', text: 'ok' }
				yield { kind: 'done', stopReason: 'end_turn' }
			},
		}),
	}
})

const { App } = await import('../App.js')
const ctx: TuiContext = { cwd: '/work', version: '0.0.0-test' }
let mounted: Screen | null = null

afterEach(async () => {
	vi.useRealTimers()
	await mounted?.unmount()
	mounted = null
	sends.length = 0
	lastMessages.length = 0
	announce = undefined
	deliverInTurn = false
	startMonitorInTurn = false
	watching = 0
	jobs = []
	said.length = 0
	inbox.take()
	vi.restoreAllMocks()
})

async function waitUntil(screen: Screen, predicate: () => boolean, attempts = 160): Promise<void> {
	for (let index = 0; index < attempts && !predicate(); index += 1) {
		await screen.waitForRender()
	}
	expect(predicate()).toBe(true)
}

/** Turns the session started itself for a monitor, rather than for something typed. */
const wakeTurns = () =>
	lastMessages.filter(
		(message) => (message.source as { kind?: string } | undefined)?.kind === 'job-exit',
	).length

async function say(screen: Screen, text: string, turns: number): Promise<void> {
	screen.press(text)
	await screen.waitForRender()
	screen.press('\r')
	await waitUntil(screen, () => sends.length >= turns)
	await waitUntil(screen, () => screen.scrollback().join('\n').includes(text))
}

it('is never sent back to look at a silent command, and the exit wakes it once with the output file named', async () => {
	jobs = [
		{
			id: 'b00000010',
			owner: 'session',
			command: 'until [ -f result.txt ]; do sleep 2; done',
			description: 'Wait for the build result',
			status: 'running',
			startedAt: T0,
			outputFile: '/tmp/scratch/jobs/b00000010.log',
		},
	]
	const screen = await renderToScreen(<App ctx={ctx} />, {
		cols: 120,
		rows: 40,
		scrollback: 200,
	})
	mounted = screen
	await waitUntil(screen, () => screen.scrollback().join('\n').includes('a-model'))
	await say(screen, 'start the wait', 1)

	// The host looked at the running command through ten silent minutes: nothing to tell the model.
	await screen.waitForRender()
	await screen.waitForRender()
	expect(said).toEqual([])
	expect(sends).toHaveLength(1)
	expect(wakeTurns()).toBe(0)

	announce?.({ ...jobs[0], status: 'exited', exitedAt: T0 + 600_000, exitCode: 0 } as BackgroundJob)
	await waitUntil(screen, () => sends.length >= 2)
	const woke = lastMessages[1]?.text ?? ''
	expect(woke).toContain('kind="job"')
	expect(woke).toContain('id="b00000010"')
	expect(woke).toContain('status="completed"')
	expect(woke).toContain('its output is in /tmp/scratch/jobs/b00000010.log')
	expect(woke).toContain('NOT a message from the operator')
	// Only the file is named: no reader tool, and none of the output is copied in.
	expect(woke).not.toContain('job tool')
	expect(woke).not.toContain('"action":"read"')
	expect(woke).not.toContain('(no output)')

	await waitUntil(screen, () => screen.scrollback().join('\n').includes('finished (exit code 0)'))
	const drawn = screen.scrollback().join('\n')
	expect(drawn.split('finished (exit code 0)').length - 1).toBe(1)
	expect(drawn.toLowerCase()).not.toContain('background output')
	expect(sends).toHaveLength(2)
})

it('tells one wake about two commands that end a moment apart, instead of waking twice', async () => {
	jobs = ['b00000021', 'b00000022'].map((id) => ({
		id,
		owner: 'session',
		command: 'sleep 140',
		description: `Build ${id}`,
		status: 'running',
		startedAt: T0,
		outputFile: `/tmp/scratch/jobs/${id}.log`,
	})) as BackgroundJob[]
	const screen = await renderToScreen(<App ctx={ctx} />, {
		cols: 120,
		rows: 40,
		scrollback: 200,
	})
	mounted = screen
	await waitUntil(screen, () => screen.scrollback().join('\n').includes('a-model'))
	await say(screen, 'start two builds', 1)

	// Only the timer the wait uses is faked, and only the test moves it.
	setWakeSettleMs(300)
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
	announce?.({ ...jobs[0], status: 'exited', exitedAt: T0 + 1000, exitCode: 0 } as BackgroundJob)
	await screen.waitForRender()
	await vi.advanceTimersByTimeAsync(200)
	announce?.({ ...jobs[1], status: 'exited', exitedAt: T0 + 1098, exitCode: 0 } as BackgroundJob)
	await screen.waitForRender()
	// The second end restarted the wait: 200 ms after the first is not enough.
	await vi.advanceTimersByTimeAsync(200)
	expect(sends).toHaveLength(1)
	await vi.advanceTimersByTimeAsync(100)
	vi.useRealTimers()
	await waitUntil(screen, () => sends.length >= 2)
	const woke = lastMessages[1]?.text ?? ''
	expect(woke).toContain('id="b00000021"')
	expect(woke).toContain('id="b00000022"')
	for (let index = 0; index < 20; index += 1) await screen.waitForRender()
	expect(sends).toHaveLength(2)
	expect(wakeTurns()).toBe(1)
})
