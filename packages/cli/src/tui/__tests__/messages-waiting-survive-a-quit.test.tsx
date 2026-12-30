/**
 * Messages waiting behind a running reply survive a quit, asserted against a
 * rendered `<App>` with a fake provider and the real file in a scratch folder.
 *
 * The claims: two messages queued during a slow reply come back in the box on a
 * resume and nothing is sent by itself; once they were sent they do not come
 * back; once the box was cleared they do not come back; and a `/resume` with
 * text typed in the box keeps that text and adds the restored lines after it.
 * The termination path (the SIGHUP/SIGTERM exit) is the quit used, because it
 * stops the reply, which empties the queue, so what waits has to be saved first.
 *
 * Gates are released by the test, never by a clock.
 */

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { render } from 'ink-testing-library'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Preferences } from '../../integrations/providers/index.js'
import type { SaidMessage } from '../../keep/protocol.js'
import { genericPresenter } from '../__fixtures__/generic-presenter.js'
import type { AgentEvent, AgentSession } from '../agent.js'
import { readPendingInput } from '../pending-input.js'
import type { TuiContext } from '../types.js'

const PREFS: Preferences = { version: 3, providers: [{ id: 'openai' }], subagents: { active: [] } }
const CONV = 'b74ac146-4b6d-45b8-b04b-e019792facf9'

const hoisted = vi.hoisted(() => ({
	home: { dir: '' },
	/** The id a new conversation gets; a test that resumes another one changes it. */
	started: { id: 'b74ac146-4b6d-45b8-b04b-e019792facf9' },
	/** What closing a session waits for. */
	closing: Promise.resolve() as Promise<unknown>,
	/** Set where the session is held in the background: how its holder hands it a message. */
	held: undefined as { say?: (said: SaidMessage) => void } | undefined,
}))

/** Every message list the fake provider was asked to answer. */
const sentTexts: string[] = []
const gates: Array<{ wait: Promise<void>; release: () => void }> = []

vi.mock('../../keep/program.js', () => {
	const program = {
		id: 'ab12cd34',
		watched: () => false,
		onViewers: () => () => {},
		onSay: (listener: (said: SaidMessage) => void) => {
			if (hoisted.held) hoisted.held.say = listener
			return () => {}
		},
		onWaiting: () => () => {},
		report: () => {},
		printing: () => {},
		drawn: () => {},
		detach: async () => {},
	}
	return { keptProgram: () => (hoisted.held ? program : undefined), takeKeptProgram: () => {} }
})
vi.mock('../../integrations/trust/store.js', () => ({ isTrusted: () => true, trustDir: () => {} }))
vi.mock('../../integrations/updates.js', () => ({ checkUpdates: async () => [] }))
vi.mock('../../user-commands/store.js', () => ({ discoverUserCommands: () => [] }))
vi.mock('../../integrations/sessions/store.js', async (importOriginal) => ({
	// The resume list asks which time a row is ordered by and shows; the real answer.
	orderedAt: (await importOriginal<typeof import('../../integrations/sessions/store.js')>())
		.orderedAt,
	activeConversationTurn: async () => undefined,
	openSessions: async () => ({
		tenantId: 't',
		root: '/tmp/.namzu',
		index: { syncPending: false },
		paths: {
			sessionDir: ({ sessionId }: { sessionId: string }) => join(hoisted.home.dir, sessionId),
		},
	}),
	startConversation: async () => hoisted.started.id,
	requireWritableConversation: async () => {},
	appendMessages: async () => {},
	listRecent: async () => [
		{
			id: 'b74ac146-4b6d-45b8-b04b-e019792facf9',
			title: 'The queue',
			updatedAt: new Date().toISOString(),
			count: 2,
		},
	],
	loadResumableConversation: async () => [
		{ role: 'user', content: 'EARLIERQUESTION', timestamp: 1 },
		{ role: 'assistant', content: 'EARLIERANSWER', timestamp: 2 },
	],
	loadConversation: async () => [
		{ role: 'user', content: 'EARLIERQUESTION', timestamp: 1 },
		{ role: 'assistant', content: 'EARLIERANSWER', timestamp: 2 },
	],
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
			close: async () => void (await hoisted.closing),
			promptExemptTools: () => [],
			// A slow reply: it holds until the test releases its gate, or the abort arrives.
			send: async function* (messages, opts): AsyncIterable<AgentEvent> {
				const last = messages[messages.length - 1]
				sentTexts.push(typeof last?.content === 'string' ? last.content : '')
				let release: () => void = () => {}
				const wait = new Promise<void>((r) => {
					release = r
				})
				gates.push({ wait, release })
				opts?.signal?.addEventListener('abort', () => release())
				yield { kind: 'delta', text: 'working ' } as AgentEvent
				await wait
				yield { kind: 'done' } as AgentEvent
			},
		}),
	}
})

const { App } = await import('../App.js')

const mounted: { unmount: () => void }[] = []
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms))

beforeEach(() => {
	hoisted.home.dir = mkdtempSync(join(tmpdir(), 'waiting-survive-'))
	hoisted.started.id = CONV
	hoisted.closing = Promise.resolve()
	hoisted.held = undefined
	sentTexts.length = 0
	gates.length = 0
})

afterEach(() => {
	for (const g of gates) g.release()
	for (const h of mounted.splice(0)) h.unmount()
	rmSync(hoisted.home.dir, { recursive: true, force: true })
	vi.restoreAllMocks()
})

const file = () => join(hoisted.home.dir, CONV, 'pending-input.json')
const ctxNew: TuiContext = { cwd: process.cwd(), version: '0.0.0-test' }
const ctxResume: TuiContext = { ...ctxNew, initialConversationId: CONV }

type Harness = ReturnType<typeof render> & { quit: () => void }

function mount(ctx: TuiContext): Harness {
	const terminationExit: { current: (() => void) | null } = { current: null }
	const harness = render(<App ctx={ctx} terminationExit={terminationExit} />)
	mounted.push(harness)
	return Object.assign(harness, { quit: () => terminationExit.current?.() })
}

async function untilFrame(h: { lastFrame: () => string | undefined }, needle: string, why: string) {
	await vi.waitFor(() => expect(h.lastFrame(), why).toContain(needle))
}

// One `stdin.write` is one keypress in Ink: text and Enter go in separately.
async function submit(h: { stdin: { write: (s: string) => void } }, text: string) {
	h.stdin.write(text)
	await tick(20)
	h.stdin.write('\r')
	await tick(60)
}
async function queue(h: { stdin: { write: (s: string) => void } }, text: string) {
	h.stdin.write(text)
	await tick(20)
	h.stdin.write('\t')
	await tick(60)
}

/** A conversation with a slow reply and two messages queued behind it, then a quit. */
async function leftWithTwoWaiting(): Promise<void> {
	const first = mount(ctxNew)
	await tick(60)
	await submit(first, 'go')
	await vi.waitFor(() => expect(gates.length, 'the reply never started').toBe(1))
	await queue(first, 'alpha')
	await queue(first, 'beta')
	await vi.waitFor(() => expect(readPendingInput(file())?.count).toBe(2))
	first.quit()
	// The reply was stopped by the quit, which emptied the queue: the file still holds both.
	expect(readPendingInput(file())).toMatchObject({ count: 2, text: 'alpha\nbeta' })
	first.unmount()
}

describe('messages waiting behind a reply, across a quit', () => {
	it('puts two queued messages back in the box on a resume and sends nothing', async () => {
		await leftWithTwoWaiting()
		const turnsBefore = sentTexts.length
		const resumed = mount(ctxResume)
		await untilFrame(resumed, '2 messages you had waiting are back in the box', 'no notice')
		expect(resumed.lastFrame()).toContain('alpha')
		expect(resumed.lastFrame()).toContain('beta')
		await tick(100)
		expect(sentTexts.length, 'a restored message was sent by itself').toBe(turnsBefore)
	})

	it('does not bring them back after they were sent', async () => {
		await leftWithTwoWaiting()
		const resumed = mount(ctxResume)
		await untilFrame(resumed, '2 messages you had waiting are back in the box', 'no notice')
		resumed.stdin.write('\r')
		await vi.waitFor(() => expect(sentTexts.at(-1)).toContain('alpha'))
		expect(sentTexts.at(-1)).toContain('beta')
		await vi.waitFor(() =>
			expect(existsSync(file()), 'the sent text stayed in the file').toBe(false),
		)
		resumed.quit()
		resumed.unmount()
		const again = mount(ctxResume)
		await untilFrame(again, 'EARLIERANSWER', 'the conversation never opened')
		await tick(100)
		expect(again.lastFrame()).not.toContain('you had waiting')
		expect(existsSync(file())).toBe(false)
	})

	it('does not bring back a box that was cleared before the quit', async () => {
		await leftWithTwoWaiting()
		const resumed = mount(ctxResume)
		await untilFrame(resumed, '2 messages you had waiting are back in the box', 'no notice')
		// Esc twice throws the draft away.
		resumed.stdin.write('\x1B')
		await tick(40)
		resumed.stdin.write('\x1B')
		await vi.waitFor(() =>
			expect(existsSync(file()), 'the cleared text stayed in the file').toBe(false),
		)
		resumed.quit()
		resumed.unmount()
		const again = mount(ctxResume)
		await untilFrame(again, 'EARLIERANSWER', 'the conversation never opened')
		await tick(100)
		expect(again.lastFrame()).not.toContain('you had waiting')
	})

	it('keeps the restored text safe across a second quit while it is still in the box', async () => {
		await leftWithTwoWaiting()
		const resumed = mount(ctxResume)
		await untilFrame(resumed, '2 messages you had waiting are back in the box', 'no notice')
		resumed.quit()
		resumed.unmount()
		const again = mount(ctxResume)
		await untilFrame(again, 'you had waiting', 'lost by the quit')
		// Back once, not twice.
		const frame = again.lastFrame() ?? ''
		expect(frame.split('alpha').length - 1).toBe(1)
		expect(readPendingInput(file())).toMatchObject({ text: 'alpha\nbeta' })
	})

	it('/resume keeps what is typed in the box and adds the restored lines after it', async () => {
		mkdirSync(join(hoisted.home.dir, CONV), { recursive: true })
		writeFileSync(
			file(),
			JSON.stringify({
				v: 1,
				kind: 'pending-input',
				messages: [{ text: 'alpha' }, { text: 'beta' }],
			}),
		)
		hoisted.started.id = '0ac90d46-4041-4402-8bc7-89c9a8c75f73'
		const h = mount(ctxNew)
		await tick(60)
		await submit(h, 'go')
		await vi.waitFor(() => expect(gates.length).toBe(1))
		// The command waits for the reply; text typed after it stays in the box.
		await submit(h, '/resume')
		h.stdin.write('typed by hand')
		await tick(60)
		gates[0]?.release()
		await untilFrame(h, 'Resume a conversation', 'the picker never opened')
		h.stdin.write('\r')
		await untilFrame(h, 'back in the box, after what you had typed', 'no merge notice')
		const frame = h.lastFrame() ?? ''
		expect(frame).toContain('typed by hand')
		expect(frame).toContain('alpha')
		expect(frame.indexOf('typed by hand')).toBeLessThan(frame.indexOf('alpha'))
		expect(readPendingInput(file())).toMatchObject({ text: 'typed by hand\nalpha\nbeta' })
	})
})

const OTHER = '0ac90d46-4041-4402-8bc7-89c9a8c75f73'

async function replyRunning(ctx: TuiContext = ctxNew): Promise<Harness> {
	const h = mount(ctx)
	await tick(60)
	await submit(h, 'go')
	await vi.waitFor(() => expect(gates.length, 'the reply never started').toBe(1))
	return h
}

/** A `!` line: the first key puts the box in shell mode, as typed. */
async function shell(h: Harness, command: string): Promise<void> {
	h.stdin.write('!')
	await tick(20)
	await submit(h, command)
}

describe('commands waiting behind a reply', () => {
	it('are said not to have run when the conversation is opened again, once', async () => {
		const first = await replyRunning()
		await shell(first, 'touch never')
		await submit(first, '/compact')
		await queue(first, 'alpha')
		first.quit()
		first.unmount()
		const resumed = mount(ctxResume)
		await untilFrame(resumed, '1 message you had waiting is back in the box', 'no notice')
		expect(resumed.lastFrame()?.replace(/\s+/g, ' ')).toContain(
			'Press Enter to send. 2 waiting commands were not run.',
		)
		resumed.quit()
		resumed.unmount()
		const again = mount(ctxResume)
		await untilFrame(again, '1 message you had waiting is back in the box', 'no notice')
		expect(again.lastFrame()).not.toContain('not run')
	})

	it('are not counted among the prompts that stay with a conversation left for another', async () => {
		hoisted.started.id = OTHER
		const h = await replyRunning()
		await submit(h, '/resume')
		await shell(h, 'touch never')
		await queue(h, 'alpha')
		gates[0]?.release()
		await untilFrame(h, 'Resume a conversation', 'the picker never opened')
		h.stdin.write('\r')
		await vi.waitFor(() =>
			expect(h.lastFrame()?.replace(/\s+/g, ' ')).toContain(
				'1 queued prompt stays with the conversation you left. 1 waiting command was not run.',
			),
		)
	})

	it('do not start while the program is being ended, and the message behind them is kept', async () => {
		const at = hoisted.home.dir
		const h = await replyRunning()
		await shell(h, `until [ -e ${at}/go ]; do sleep 0.02; done; touch ${at}/one`)
		await shell(h, `touch ${at}/two`)
		await queue(h, 'alpha')
		gates[0]?.release()
		await untilFrame(h, 'Running', 'the first command never started')
		let closed: () => void = () => {}
		hoisted.closing = new Promise<void>((resolve) => {
			closed = resolve
		})
		h.quit()
		writeFileSync(join(at, 'go'), '')
		await vi.waitFor(() => expect(existsSync(join(at, 'one'))).toBe(true))
		await tick(300)
		expect(existsSync(join(at, 'two')), 'the second command ran').toBe(false)
		expect(sentTexts).toEqual(['go'])
		expect(readPendingInput(file())).toMatchObject({ text: 'alpha', notRun: 1 })
		closed()
	})
})

describe('a message handed to a conversation that runs in the background', () => {
	it('is kept when the conversation is ended before it became a turn', async () => {
		hoisted.held = {}
		const h = await replyRunning()
		hoisted.held.say?.({ typed: 'for this one' })
		await tick(60)
		h.quit()
		expect(readPendingInput(file())).toMatchObject({ count: 1, text: 'for this one' })
	})

	it('does not follow a waiting /clear into the next conversation', async () => {
		hoisted.held = {}
		const h = await replyRunning()
		await submit(h, '/clear')
		await queue(h, 'for the next one')
		hoisted.held.say?.({ typed: 'for this one' })
		hoisted.started.id = OTHER
		gates[0]?.release()
		await vi.waitFor(() => expect(sentTexts).toEqual(['go', 'for the next one']))
		expect(readPendingInput(file())).toMatchObject({ count: 1, text: 'for this one' })
		gates[1]?.release()
		await tick(200)
		expect(sentTexts).toEqual(['go', 'for the next one'])
	})

	it('waits in the box when the list it was started with is left', async () => {
		hoisted.held = {}
		const h = mount({ ...ctxNew, openResumePicker: {} })
		hoisted.held.say?.({ typed: 'continue this work' })
		await untilFrame(h, 'Resume a conversation', 'the list never opened')
		h.stdin.write('\x1B')
		await untilFrame(h, 'No conversation was chosen', 'nothing was said')
		expect(h.lastFrame()).toContain('continue this work')
		expect(sentTexts).toEqual([])
		// One handed over later is for the conversation on screen.
		hoisted.held.say?.({ typed: 'later' })
		await vi.waitFor(() => expect(sentTexts).toEqual(['later']))
	})

	it('goes to the conversation chosen from the list it was started with', async () => {
		hoisted.held = {}
		const h = mount({ ...ctxNew, openResumePicker: {} })
		hoisted.held.say?.({ typed: 'continue this work' })
		await untilFrame(h, 'Resume a conversation', 'the list never opened')
		h.stdin.write('\r')
		await vi.waitFor(() => expect(sentTexts).toEqual(['continue this work']))
		expect(h.lastFrame()).toContain('EARLIERANSWER')
	})
})

describe('the box of a conversation that is moved to the background', () => {
	it('keeps a draft set aside with Ctrl+S, and not the command that moved it', async () => {
		const handOff: NonNullable<TuiContext['handOff']> = {}
		const app = mount({ ...ctxNew, handOff })
		await tick(60)
		await submit(app, 'go')
		await vi.waitFor(() => expect(gates.length, 'the reply never started').toBe(1))
		gates[0]?.release()
		await tick(100)
		app.stdin.write('a half thought')
		await tick(20)
		app.stdin.write('\x13')
		await tick(40)

		await submit(app, '/background')

		await vi.waitFor(() => expect(handOff.next?.kind).toBe('background'))
		expect(readPendingInput(file())?.text).toBe('a half thought')
	})
})
