/**
 * The `!` command in the message box: it can be stopped with Esc or Ctrl+C
 * (and then nothing answers it), a command typed behind a running reply waits
 * as a command of its own, its record is marked as the shell's and not as typed
 * words, and a resumed conversation draws it as the operator's own rows and
 * brings back `!command` for the Up arrow, never the tags.
 */

import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Message } from '@namzu/sdk'
import { afterEach, expect, it, vi } from 'vitest'

import type { Preferences } from '../../integrations/providers/index.js'
import { genericPresenter } from '../__fixtures__/generic-presenter.js'
import type { AgentEvent, AgentSession } from '../agent.js'
import type { TuiContext } from '../types.js'
import { type Screen, renderToScreen } from './support/screen.js'

const PREFS: Preferences = { version: 3, providers: [{ id: 'openai' }], subagents: { active: [] } }

const sent: { text: string; source: unknown }[] = []
/** While true, a reply stays open until `release()` (or an abort). */
let holdReply = false
let release: () => void = () => {}
const loadResumable = vi.hoisted(() => vi.fn(async (): Promise<readonly Message[]> => []))

vi.mock('../../integrations/trust/store.js', () => ({ isTrusted: () => true, trustDir: () => {} }))
vi.mock('../../integrations/updates.js', () => ({ checkUpdates: async () => [] }))
vi.mock('../../integrations/sessions/store.js', () => ({
	activeConversationTurn: async () => undefined,
	openSessions: async () => ({ tenantId: 't' }),
	startConversation: async () => 'conv',
	requireWritableConversation: async () => {},
	appendMessages: async () => {},
	replaceConversation: async () => {},
	listRecent: async () => [],
	loadConversation: async () => [],
	loadResumableConversation: loadResumable,
}))
vi.mock('../../user-commands/store.js', () => ({ discoverUserCommands: () => [] }))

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
			toolNames: () => [],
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
			send: async function* (messages, opts): AsyncIterable<AgentEvent> {
				const last = messages.at(-1)
				sent.push({
					text: String(last?.content),
					source: (last as { source?: unknown } | undefined)?.source,
				})
				if (holdReply) {
					await new Promise<void>((resolve) => {
						release = resolve
						opts?.signal?.addEventListener('abort', () => resolve(), { once: true })
					})
					holdReply = false
				}
				yield { kind: 'delta', text: 'ok' }
				yield { kind: 'done', stopReason: 'end_turn' }
			},
		}),
	}
})

const { App } = await import('../App.js')
const { promptHistoryFromConversation } = await import('../project-conversation.js')
const ctx: TuiContext = { cwd: process.cwd(), version: '0.0.0-test' }
/** With the setting that answers a finished `!` command by itself. */
const answering: TuiContext = { ...ctx, tui: { respondToShellCommands: true } }
let mounted: Screen | null = null

afterEach(async () => {
	release()
	await mounted?.unmount()
	mounted = null
	sent.length = 0
	holdReply = false
	loadResumable.mockReset()
	loadResumable.mockResolvedValue([])
	vi.restoreAllMocks()
})

/**
 * Settles the screen until the condition holds. It waits for the real event
 * (a process ending, a send arriving); a genuine hang is caught by the test's
 * own timeout, not by a count that depends on how fast the machine is.
 */
async function waitUntil(screen: Screen, predicate: () => boolean): Promise<void> {
	while (!predicate()) {
		await screen.waitForRender()
		await new Promise<void>((resolve) => setImmediate(resolve))
	}
}

const all = (screen: Screen) => [...screen.scrollback(), ...screen.viewport()].join('\n')

async function start(context: TuiContext = ctx): Promise<Screen> {
	const screen = await renderToScreen(<App ctx={context} />, {
		cols: 120,
		rows: 40,
		scrollback: 200,
	})
	mounted = screen
	await waitUntil(screen, () => screen.scrollback().join('\n').includes('a-model'))
	return screen
}

async function type(screen: Screen, text: string): Promise<void> {
	// A `!` is typed, not pasted: a pasted line that starts with it is sent as text.
	if (text.startsWith('!')) {
		screen.press('!')
		await screen.waitForRender()
		screen.press(text.slice(1))
	} else screen.press(text)
	await screen.waitForRender()
	screen.press('\r')
}

/** After the screen has settled a few more times, nothing else was sent. */
async function settle(screen: Screen): Promise<void> {
	for (let index = 0; index < 20; index += 1) await screen.waitForRender()
}

it.each([
	['Esc', '\u001b'],
	['Ctrl+C', '\u0003'],
])(
	'%s stops a running `!` command, says so on its row, and no turn follows',
	async (_name, key) => {
		const screen = await start()
		await type(screen, '!sleep 30')
		await waitUntil(screen, () => screen.viewport().join('\n').includes('esc to interrupt'))
		screen.press(key)
		await waitUntil(screen, () => all(screen).includes('sleep 30 was stopped'))
		await waitUntil(screen, () => !screen.viewport().join('\n').includes('esc to interrupt'))
		await settle(screen)
		expect(sent).toHaveLength(0)
		// The screen is the operator's again: a message goes straight out.
		await type(screen, 'after the stop')
		await waitUntil(screen, () => sent.length === 1)
		expect(sent[0]?.text).toBe('after the stop')
	},
)

it('a message sent while a `!` command runs goes at once, and the command is answered after it', async () => {
	const screen = await start(answering)
	// The command ends when the test writes to the pipe it reads, not after a delay.
	const dir = mkdtempSync(join(tmpdir(), 'shell-pipe-'))
	const pipe = join(dir, 'p')
	execFileSync('mkfifo', [pipe])
	await type(screen, `!cat < ${pipe}`)
	await waitUntil(screen, () => screen.viewport().join('\n').includes('esc to interrupt'))
	await type(screen, 'typed while it ran')
	await waitUntil(screen, () => sent.length === 1)
	expect(sent[0]?.text).toBe('typed while it ran')
	writeFileSync(pipe, '42\n')
	rmSync(dir, { recursive: true, force: true })
	await waitUntil(screen, () => sent.length === 2)
	expect(sent[1]?.text).toContain('<shell-output>42</shell-output>')
})

/** The part of the screen that still changes: the waiting lines and the box. */
const box = (screen: Screen) => screen.viewport().join('\n')

/** A reply that stays open until `release()`. */
async function replyRunning(screen: Screen): Promise<void> {
	holdReply = true
	await type(screen, 'a slow question')
	await waitUntil(screen, () => sent.length === 1)
}

it('a `!` command typed behind a running reply waits for it, listed as typed, and is answered after it', async () => {
	const screen = await start(answering)
	await replyRunning(screen)
	await type(screen, '!echo $((40+2))')
	await waitUntil(screen, () => box(screen).includes('!echo $((40+2)) · Queued'))
	await settle(screen)
	// Nothing ran: no row says how it ended, and the reply is still the only turn.
	expect(all(screen)).not.toContain('finished (exit 0)')
	expect(sent).toHaveLength(1)
	release()
	await waitUntil(screen, () => all(screen).includes('finished (exit 0)'))
	await waitUntil(screen, () => sent.length === 2)
	expect(sent[1]?.text).toContain('<shell-input>echo $((40+2))</shell-input>')
	expect(sent[1]?.text).toContain('<shell-output>42</shell-output>')
	// The record is the shell's: marked, so nothing reads it as typed words.
	expect(sent[1]?.source).toEqual({
		type: 'runtime-context',
		kind: 'host-observation',
		key: 'operator-shell',
	})
	expect(all(screen)).not.toContain('<shell-input>')
})

it('two waiting `!` lines and a queued message run one at a time, in the order typed', async () => {
	const screen = await start()
	const dir = mkdtempSync(join(tmpdir(), 'shell-order-'))
	const log = join(dir, 'log')
	const [first, second] = [join(dir, 'a'), join(dir, 'b')]
	execFileSync('mkfifo', [first, second])
	try {
		await replyRunning(screen)
		// Each writes when it starts, then waits for the test to end it.
		await type(screen, `!echo one >> ${log}; cat < ${first}`)
		await waitUntil(screen, () => box(screen).includes('echo one'))
		await type(screen, `!echo two >> ${log}; cat < ${second}`)
		await waitUntil(screen, () => box(screen).includes('echo two'))
		screen.press('and then this')
		await screen.waitForRender()
		screen.press('\t')
		await waitUntil(screen, () => box(screen).includes('and then this'))
		const started = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [])
		expect(started()).toEqual([])
		release()
		await waitUntil(screen, () => started().length === 1)
		await settle(screen)
		expect(started()).toEqual(['one'])
		expect(sent).toHaveLength(1)
		writeFileSync(first, '')
		await waitUntil(screen, () => started().length === 2)
		await settle(screen)
		expect(started()).toEqual(['one', 'two'])
		expect(sent).toHaveLength(1)
		writeFileSync(second, '')
		await waitUntil(screen, () => sent.length === 2)
		expect(sent[1]?.text).toBe('and then this')
	} finally {
		rmSync(dir, { recursive: true, force: true })
	}
})

it('Up takes a waiting `!` line back into shell mode when nothing else waits', async () => {
	const screen = await start()
	await replyRunning(screen)
	await type(screen, '!echo taken-back')
	await waitUntil(screen, () => box(screen).includes('!echo taken-back · Queued'))
	screen.press('\u001b[A')
	await waitUntil(screen, () => !box(screen).includes('· Queued'))
	expect(box(screen)).toMatch(/^\W*!\W*echo taken-back/mu)
	// It is a command again: Enter puts it back in the list, as one.
	screen.press('\r')
	await waitUntil(screen, () => box(screen).includes('!echo taken-back · Queued'))
	expect(sent).toHaveLength(1)
})

it('Up takes the last of several waiting `!` lines, and the ones before it stay', async () => {
	const screen = await start()
	await replyRunning(screen)
	await type(screen, '!echo first-line')
	await waitUntil(screen, () => box(screen).includes('!echo first-line · Queued'))
	await type(screen, '!echo last-line')
	await waitUntil(screen, () => box(screen).includes('!echo last-line · Queued'))
	screen.press('\u001b[A')
	await waitUntil(screen, () => !box(screen).includes('!echo last-line · Queued'))
	expect(box(screen)).toMatch(/^\W*!\W*echo last-line/mu)
	expect(box(screen)).toContain('!echo first-line · Queued')
})

it('a line that waits behind a `!` command and no reply does not name a reply', async () => {
	const screen = await start()
	const dir = mkdtempSync(join(tmpdir(), 'shell-behind-'))
	const pipe = join(dir, 'p')
	execFileSync('mkfifo', [pipe])
	try {
		await replyRunning(screen)
		await type(screen, `!cat < ${pipe}`)
		await waitUntil(screen, () => box(screen).includes('· Queued, runs after this reply'))
		await type(screen, '!echo behind-it')
		await waitUntil(screen, () => box(screen).includes('!echo behind-it · Queued, runs after'))
		release()
		await waitUntil(screen, () => !box(screen).includes('runs after this reply'))
		expect(box(screen)).toContain('!echo behind-it · Queued')
		writeFileSync(pipe, '')
		await waitUntil(screen, () => /echo behind-it.* finished \(exit 0\)/u.test(all(screen)))
	} finally {
		rmSync(dir, { recursive: true, force: true })
	}
})

it('Up leaves a waiting `!` line where it is when a message waits too', async () => {
	const screen = await start()
	await replyRunning(screen)
	await type(screen, '!echo stays-here')
	await waitUntil(screen, () => box(screen).includes('!echo stays-here · Queued'))
	screen.press('a message behind it')
	await screen.waitForRender()
	screen.press('\t')
	await screen.waitForRender()
	screen.press('\u001b[A')
	await settle(screen)
	expect(box(screen)).toContain('!echo stays-here · Queued')
	expect(box(screen)).toMatch(/a message behind it/u)
	// The message is what the box holds now: sent on, it is a message and no command.
	await screen.waitForRender()
	screen.press('\t')
	release()
	await waitUntil(screen, () => sent.length === 2)
	expect(sent[1]?.text).toBe('a message behind it')
})

it('/add dir alone answers while the reply runs', async () => {
	const screen = await start()
	await replyRunning(screen)
	await type(screen, '/add dir')
	await waitUntil(screen, () => all(screen).includes('No added directories.'))
	expect(sent).toHaveLength(1)
	expect(box(screen)).not.toContain('· Queued')
})

it('/review with instructions is sent before a message queued behind it', async () => {
	const screen = await start()
	await replyRunning(screen)
	await type(screen, '/review only the parser')
	await waitUntil(screen, () => box(screen).includes('/review only the parser · Queued'))
	screen.press('and then this')
	await screen.waitForRender()
	screen.press('\t')
	await waitUntil(screen, () => box(screen).includes('and then this'))
	release()
	await waitUntil(screen, () => sent.length === 3)
	expect(sent[1]?.text).toContain('only the parser')
	expect(sent[2]?.text).toBe('and then this')
})

it('/review keeps its place while its own instructions are being written', async () => {
	const screen = await start()
	await replyRunning(screen)
	await type(screen, '/review')
	await waitUntil(screen, () => box(screen).includes('/review · Queued'))
	screen.press('and then this')
	await screen.waitForRender()
	screen.press('\t')
	await waitUntil(screen, () => box(screen).includes('❯ and then this'))
	release()
	await waitUntil(screen, () => box(screen).includes('Select a review preset'))
	screen.press('4')
	await waitUntil(screen, () => box(screen).includes('Held · your next message runs first'))
	await settle(screen)
	expect(sent).toHaveLength(1)
	screen.press('only the parser')
	await screen.waitForRender()
	screen.press('\r')
	await waitUntil(screen, () => sent.length === 3)
	expect(sent[1]?.text).toContain('only the parser')
	expect(sent[2]?.text).toBe('and then this')
})

const record = `<shell-input>ls -la</shell-input>
<shell-output>alpha.txt
beta.md</shell-output>
<shell-exit>exit 0</shell-exit>`
const resumed: readonly Message[] = [
	{
		role: 'user',
		content: record,
		timestamp: 1,
		source: { type: 'runtime-context', kind: 'host-observation', key: 'operator-shell' },
	},
	{ role: 'assistant', content: 'Two files.', timestamp: 2 },
	{ role: 'user', content: 'thanks', timestamp: 3 },
	{ role: 'assistant', content: 'Welcome.', timestamp: 4 },
]

it('a resumed conversation draws the `!` rows as they were drawn live, and Up brings back the command', async () => {
	loadResumable.mockResolvedValue(resumed)
	const screen = await start({
		...ctx,
		initialConversationId: 'b74ac146-4b6d-45b8-b04b-e019792facf9',
	})
	await waitUntil(screen, () => all(screen).includes('Two files.'))
	const drawn = all(screen)
	expect(drawn).toContain('!ls -la')
	expect(drawn).toContain('ls -la finished (exit 0)')
	expect(drawn).toContain('alpha.txt')
	expect(drawn).not.toContain('<shell-input>')
	expect(drawn).not.toContain('<shell-exit>')
	// Up in the empty box recalls the newest typed line first, then the command, as typed.
	screen.press('\u001b[A')
	await waitUntil(screen, () => screen.viewport().join('\n').includes('thanks'))
	screen.press('\u001b[A')
	await waitUntil(screen, () => screen.viewport().join('\n').includes('!ls -la'))
	expect(screen.viewport().join('\n')).not.toContain('<shell-input>')
})

it('the history of a conversation holds `!command` as typed, never the record', () => {
	expect(promptHistoryFromConversation(resumed)).toEqual(['!ls -la', 'thanks'])
	// A record that is not one (damaged, or from another writer) adds nothing rather than its text.
	expect(
		promptHistoryFromConversation([
			{
				role: 'user',
				content: '<shell-input>x</shell-input>',
				timestamp: 1,
				source: { type: 'runtime-context', kind: 'host-observation', key: 'operator-shell' },
			},
		]),
	).toEqual([])
})
