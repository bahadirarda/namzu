/**
 * The side pane end to end: a rendered `<App>` on the full-screen view, given the reports and the
 * keys the launcher feeds it. A file named in a reply opens beside it while the reply goes on, the
 * message box keeps its draft and takes what is typed, and Esc closes the pane and nothing else.
 * `/diff` shows the changes of the working folder in the same place, read again as the reply edits.
 */

import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

// Colour on: the named line is told apart by its background.
vi.hoisted(() => {
	process.env.FORCE_COLOR = '3'
})

import type { Preferences } from '../../integrations/providers/index.js'
import type { SubagentActivity } from '../../integrations/subagents/activity.js'
import { compilePermissions } from '../../permissions/rules.js'
import { genericPresenter } from '../__fixtures__/generic-presenter.js'
import type { AgentEvent, AgentSession } from '../agent.js'
import type { PointerReport, WheelAt, WheelDirection } from '../fullscreen/mouse-wheel.js'
import { createPointerRegions } from '../pointer/regions.js'
import type { TuiContext } from '../types.js'
import { type Screen, renderToScreen } from './support/screen.js'

const PREFS: Preferences = { version: 3, providers: [{ id: 'openai' }], subagents: { active: [] } }

/** What the reply says next; it goes on until `end`. */
let say: (text: string) => void = () => undefined
let end: () => void = () => undefined
/** A step of the reply ends, as the session tells it. */
let step: (toolName: string) => void = () => undefined
let ask: () => void = () => undefined
let stopped = false
let sent: string[] = []
/** The agents that run beside the reply. */
let agents: readonly SubagentActivity[] = []
const agentListeners = new Set<() => void>()
const showAgents = (next: readonly SubagentActivity[]) => {
	agents = next
	for (const listener of agentListeners) listener()
}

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
vi.mock('../../integrations/clipboard/text-read.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('../../integrations/clipboard/text-read.js')>()),
	readClipboardContent: async () => ({ kind: 'text', text: 'pasted words' }),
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
			sideModel: {
				route: async () => ({ providerId: 'provider', model: 'model', source: 'main' }),
				smallProvider: async () => undefined,
				ask: async () => 'An answer beside.',
			},
			providerSummary: 'a-provider',
			modelSummary: 'a-model',
			toolNames: () => ['bash'],
			presenter: genericPresenter,
			errorHint: null,
			errorKind: null,
			agentIds: [],
			subagents: {
				getSnapshot: () => agents,
				getNarration: () => [],
				subscribe: (listener: () => void) => {
					agentListeners.add(listener)
					return () => void agentListeners.delete(listener)
				},
				reset: () => undefined,
			} as unknown as AgentSession['subagents'],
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
			allowForSession: () => undefined,
			commandArguments: new Map([['bash', 'command']]),
			send: async function* (messages, opts): AsyncIterable<AgentEvent> {
				sent.push(JSON.stringify(messages.at(-1)?.content))
				const signal = (opts as { signal?: AbortSignal } | undefined)?.signal
				signal?.addEventListener('abort', () => {
					stopped = true
					end()
				})
				const waiting: (AgentEvent | 'ask' | null)[] = []
				let wake: () => void = () => undefined
				const push = (next: AgentEvent | 'ask' | null) => {
					waiting.push(next)
					wake()
				}
				say = (text) => push({ kind: 'delta', text } as AgentEvent)
				ask = () => push('ask')
				let calls = 0
				step = (toolName) => {
					const toolUseId = `step-${++calls}`
					push({ kind: 'tool-start', toolUseId, toolName, summary: toolName } as AgentEvent)
					push({
						kind: 'tool-end',
						toolUseId,
						toolName,
						isError: false,
						summary: 'Done.',
					} as AgentEvent)
				}
				end = () => push(null)
				yield {
					kind: 'delta',
					text: 'The fix is in src/long.txt:60 and src/short.txt now.\n\nSee secret.env too.\n\n',
				} as AgentEvent
				for (;;) {
					if (waiting.length === 0)
						await new Promise<void>((resolve) => {
							wake = resolve
						})
					const next = waiting.shift()
					if (next === null) break
					if (next === 'ask')
						await opts?.onPermission?.({
							toolCalls: [
								{ id: 'c1', name: 'bash', input: { command: 'npm test' }, isDestructive: false },
							],
							sessionId: 's',
						} as never)
					else if (next) yield next
				}
				yield { kind: 'done' } as AgentEvent
			},
		}),
	}
})

const { App } = await import('../App.js')

let cwd: string
let mounted: Screen | null = null

beforeEach(() => {
	cwd = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-side-')))
	mkdirSync(join(cwd, 'src'))
	writeFileSync(
		join(cwd, 'src/long.txt'),
		Array.from({ length: 100 }, (_, i) => `row number ${i + 1}`).join('\n'),
	)
	writeFileSync(join(cwd, 'src/short.txt'), 'a short file\n')
	writeFileSync(join(cwd, 'secret.env'), 'TOKEN=hidden\n')
	stopped = false
	sent = []
	agents = []
})
afterEach(async () => {
	end()
	await mounted?.unmount()
	mounted = null
	rmSync(cwd, { recursive: true, force: true })
})

const text = (screen: Screen) => screen.viewport().join('\n')
async function until(screen: Screen, ok: () => boolean): Promise<void> {
	// Ends with Vitest's own limit: a file is read from the disk and its change told by the system.
	while (!ok()) {
		await screen.waitForRender()
		await new Promise<void>((resolve) => setImmediate(resolve))
	}
}

async function mount(
	cols: number,
	options: {
		fullscreen?: false
		ctx?: Partial<TuiContext>
		editor?: ComponentProps<typeof App>['externalEditor']
	} = {},
) {
	const regions = createPointerRegions()
	const pointers = new Set<(report: PointerReport) => void>()
	const wheels = new Set<(direction: WheelDirection, at?: WheelAt) => void>()
	const rightClicks = new Set<() => void>()
	const screen = await renderToScreen(
		<App
			ctx={{ cwd, version: '0.0.0-test', ...options.ctx }}
			{...(options.editor ? { externalEditor: options.editor } : {})}
			{...(options.fullscreen === false
				? {}
				: {
						fullscreen: {
							subscribeWheel: (listener) => {
								wheels.add(listener)
								return () => void wheels.delete(listener)
							},
							regions,
							subscribePointer: (listener) => {
								pointers.add(listener)
								return () => void pointers.delete(listener)
							},
							subscribeSecondary: (listener) => {
								rightClicks.add(listener)
								return () => void rightClicks.delete(listener)
							},
						},
					})}
		/>,
		options.fullscreen === false
			? { cols, rows: 24 }
			: { cols, rows: 24, alternateScreen: true, incrementalRendering: true },
	)
	mounted = screen
	const has = (...needles: string[]) =>
		until(screen, () => needles.every((needle) => text(screen).includes(needle)))
	const lacks = (...needles: string[]) =>
		until(screen, () => needles.every((needle) => !text(screen).includes(needle)))
	await has('Type a message')
	const send = async (report: PointerReport) => {
		if (!regions.handle(report)) for (const listener of pointers) listener(report)
		await screen.waitForRender()
	}
	const click = async (needle: string) => {
		const y = screen.viewport().findIndex((row) => row.includes(needle)) + 1
		const x = (screen.viewport()[y - 1]?.indexOf(needle) ?? -1) + 1
		expect(y, `${needle} is on screen`).toBeGreaterThan(0)
		await send({ kind: 'press', x, y })
		await send({ kind: 'release', x, y })
	}
	const press = async (input: string) => {
		screen.press(input)
		await screen.waitForRender()
	}
	const wheel = async (direction: WheelDirection, at: WheelAt) => {
		for (const listener of wheels) listener(direction, at)
		await screen.waitForRender()
	}
	const rightClick = async () => {
		for (const listener of rightClicks) listener()
		await screen.waitForRender()
	}
	await press('go')
	screen.press('\r')
	await has('The fix is in')
	return { screen, has, lacks, send, click, press, wheel, rightClick }
}

const ESC = '\u001b'
const DOWN = '\u001b[B'
const END = '\u001b[F'
const CTRL_X = '\u0018'
const CTRL_E = '\u0005'
const ALT_S = '\u001bs'

it('shows a file beside a running reply at its line; typing goes to the box, Esc closes only the pane', async () => {
	const m = await mount(140)
	await m.press('half a dra')
	await m.click('src/long.txt')
	await m.has('row number 60', 'esc close', 'src/long.txt')
	// Esc is the pane's now, so the footer does not offer it for the reply.
	await m.lacks('esc interrupt')
	// Beside the reply, on the same rows, and the named line near the middle.
	const row = m.screen.viewport().find((line) => line.includes('The fix is in'))
	expect(row).toMatch(/The fix is in.*row number \d+/u)
	const rows = m.screen.viewport().filter((line) => line.includes('row number'))
	expect(
		Math.abs(rows.findIndex((line) => line.includes('number 60')) - rows.length / 2),
	).toBeLessThan(2)
	const background = (needle: string) => {
		const y = m.screen.viewport().findIndex((line) => line.includes(needle))
		return m.screen.cell(y, m.screen.viewport()[y]?.indexOf(needle) ?? 0).bg
	}
	expect(background('row number 59')).toBe('default')
	expect(background('row number 60')).not.toBe('default')
	// The reply goes on, and the draft is as it was.
	say('More of the answer.\n\n')
	await m.has('More of the answer.', 'half a dra', 'row number 60')
	// Enter is the pane's while it has the keyboard: a draft is not sent from there.
	await m.press('\r')
	await m.press(DOWN)
	await m.press(END)
	await m.has('row number 100')
	expect(text(m.screen)).toContain('❯ half a dra')
	// Typing takes the keyboard back to the box: nothing typed is lost.
	await m.press('f')
	await m.press('t')
	await m.has('half a draft', 'row number 100')
	await m.lacks('esc close')
	await m.has('esc interrupt')
	// Back in the pane by a key, and closed by one.
	await m.press(CTRL_X)
	await m.press('\t')
	await m.has('esc close')
	await m.press(ESC)
	await m.lacks('row number')
	expect(stopped, 'the reply was not stopped').toBe(false)
	expect(text(m.screen)).toContain('half a draft')
	expect(sent).toHaveLength(1)
})

it('opens another file in the same place, and ctrl+x x closes it from the box', async () => {
	const m = await mount(140)
	await m.click('src/long.txt')
	await m.has('row number 60')
	await m.click('src/short.txt')
	await m.has('a short file')
	await m.lacks('row number')
	await m.press('x')
	await m.has('❯ x')
	await m.press(CTRL_X)
	await m.press('x')
	await m.lacks('a short file')
	expect(text(m.screen)).toContain('❯ x')
	expect(text(m.screen)).not.toContain('❯ xx')
})

it('draws the file again when it changes on disk, where the reader was', async () => {
	const m = await mount(140)
	await m.click('src/long.txt')
	await m.has('row number 60')
	writeFileSync(
		join(cwd, 'src/long.txt'),
		Array.from({ length: 100 }, (_, i) => `changed row ${i + 1}`).join('\n'),
	)
	await m.has('changed row 60')
	expect(text(m.screen)).not.toContain('row number')
})

it('takes the whole width on a narrow terminal while it has the keyboard, and returns', async () => {
	const m = await mount(80)
	await m.click('src/long.txt')
	await m.has('row number 60')
	expect(text(m.screen)).not.toContain('The fix is in')
	expect(text(m.screen)).toContain('Type a message')
	await m.press(END)
	await m.has('row number 100')
	await m.press('h')
	await m.has('The fix is in', '❯ h')
	expect(text(m.screen)).not.toContain('row number')
	// Widened, it is beside the conversation; narrowed, away again.
	await m.screen.resize(140, 24)
	await m.has('The fix is in', 'row number 100')
	await m.screen.resize(80, 24)
	await m.lacks('row number')
	await m.press(CTRL_X)
	await m.press('\t')
	// Where the reader was, not where the file opened.
	await m.has('row number 100')
	await m.press(ESC)
	await m.has('The fix is in')
	expect(stopped).toBe(false)
})

it('stands aside for a question and comes back after the answer', async () => {
	const m = await mount(140)
	await m.click('src/long.txt')
	await m.has('row number 60')
	await m.press(END)
	await m.has('row number 100')
	ask()
	await m.has('npm test')
	await m.lacks('row number')
	// The key is the question's, not the pane's; the reader is where they were.
	await m.press(ESC)
	await m.has('row number 100')
	// Opened again from the conversation, the file is at the line that was named.
	await m.click('long.txt:60')
	await m.has('row number 60')
})

it('offers Esc for the reply only while Esc would stop it', async () => {
	const m = await mount(140)
	await m.has('esc to interrupt')
	await m.click('src/long.txt')
	await m.has('esc close')
	await m.lacks('esc to interrupt')
	await m.press(ESC)
	await m.lacks('esc close')
	await m.has('esc to interrupt')
	expect(stopped).toBe(false)
})

it('stays through an editor for the draft and /raw, and goes with the conversation', async () => {
	const m = await mount(140, { editor: async () => 'from the editor' })
	end()
	await m.lacks('esc to interrupt')
	await m.click('src/long.txt')
	await m.has('row number 60', 'esc close')
	await m.press(CTRL_X)
	await m.press(CTRL_E)
	await m.has('from the editor', 'row number 60')
	// The draft was asked for, so the box has the keyboard.
	await m.lacks('esc close')
	for (let i = 0; i < 'from the editor'.length; i++) await m.press('\u007f')
	await m.press('/raw')
	await m.press('\r')
	await m.has('Raw output mode on', 'row number 60')
	await m.press('/clear')
	await m.press('\r')
	await m.lacks('row number')
})

it('gives the keyboard back to a right click that pastes', async () => {
	const m = await mount(140, { ctx: { tui: { rightClickPaste: 'on' } } })
	end()
	await m.lacks('esc to interrupt')
	await m.click('src/long.txt')
	await m.has('esc close')
	await m.rightClick()
	await m.has('❯ pasted words')
	await m.lacks('esc close')
	await m.press('\r')
	await until(m.screen, () => sent.length === 2)
	expect(sent[1]).toContain('pasted words')
})

it('gives the keyboard back to a click on the footer and on a running agent', async () => {
	const m = await mount(140)
	await m.click('src/long.txt')
	await m.has('esc close')
	// The model's name stands in the footer; the draft keeps its chooser shut.
	await m.press('d')
	await m.press(CTRL_X)
	await m.press('\t')
	await m.has('esc close')
	await m.click('a-model')
	await m.lacks('esc close')
	showAgents([
		{
			viewId: 'child',
			agentId: 'general-purpose',
			description: 'Reads the parser',
			prompt: 'p',
			batchId: 'batch-1',
			workflowId: 'turn-1',
			workflowGroupId: 'group-1',
			phaseId: 'phase-1',
			workflow: 'Delegated work',
			phase: 'Work',
			phaseSequence: 0,
			status: 'working',
			startedAt: Date.now(),
			transcript: [],
		},
	])
	await m.has('Reads the parser')
	await m.press(CTRL_X)
	await m.press('\t')
	await m.has('esc close')
	await m.click('Reads the parser')
	await m.lacks('esc close')
})

it('drops a chord begun in the pane with the key that closes it', async () => {
	const m = await mount(140)
	await m.click('src/long.txt')
	await m.has('row number 60', 'esc close')
	await m.press(CTRL_X)
	await m.press(ESC)
	await m.lacks('row number')
	await m.press('t')
	await m.has('❯ t')
	expect(text(m.screen)).not.toContain('enter open')
})

it('takes the keyboard back for a letter that ends no chord', async () => {
	const m = await mount(140)
	await m.click('src/long.txt')
	await m.has('esc close')
	await m.press(CTRL_X)
	await m.press('y')
	await m.has('❯ y')
	await m.lacks('esc close')
})

it('searches the conversation on the first press of its key', async () => {
	const m = await mount(140)
	await m.click('src/long.txt')
	await m.has('esc close')
	await m.press(ALT_S)
	await m.press('answer')
	await m.has('Find: answer')
	await m.lacks('↑↓ scroll')
})

it('leaves the conversation in sight while a side question has the keys', async () => {
	const m = await mount(80)
	await m.press('/btw why')
	await m.press('\r')
	await m.has('An answer beside.')
	await m.click('src/long.txt')
	expect(text(m.screen)).toContain('The fix is in')
	expect(text(m.screen)).not.toContain('row number')
	await m.press(ESC)
	await m.has('row number 60', 'esc close')
})

it('shows nothing of a file the rules refuse', async () => {
	const { rules } = compilePermissions({ read: { '*.env': 'deny' } }, undefined, { cwd })
	const m = await mount(140, { ctx: { rules } })
	await m.click('secret.env')
	await m.has('A permission rule keeps this')
	expect(text(m.screen)).not.toContain('hidden')
})

it('lists the files the conversation names, and opens the chosen one', async () => {
	const m = await mount(140)
	await m.press(CTRL_X)
	await m.press('t')
	await m.has('Files', 'enter open')
	await m.press(DOWN)
	await m.press('\r')
	await m.has('row number 1', 'esc close · ↑↓ scroll')
	expect(sent, 'Enter was the list’s').toHaveLength(1)
})

it('opens only a file whose row is on screen, and keeps the chosen one', async () => {
	const m = await mount(140)
	for (let i = 0; i < 40; i++) writeFileSync(join(cwd, `src/f${i}.txt`), `inside ${i}\n`)
	say(`${Array.from({ length: 40 }, (_, i) => `src/f${i}.txt`).join(' ')}\n\nAll named.\n\n`)
	await m.has('All named.')
	await m.press(CTRL_X)
	await m.press('t')
	await m.has('enter open')
	await m.click('enter open')
	expect(text(m.screen)).toContain('enter open')
	expect(text(m.screen)).not.toContain('inside')
	// Put away by a question, the list comes back at the row that was chosen.
	await m.press(END)
	const drawn = (name: string) => m.screen.viewport().some((row) => row.trimEnd().endsWith(name))
	await until(m.screen, () => drawn('src/short.txt'))
	ask()
	await m.has('npm test')
	await m.lacks('enter open')
	await m.press(ESC)
	await m.has('enter open')
	await m.press('\r')
	await m.has('a short file')
})

it('scrolls what the pointer is over, and closes on its mark', async () => {
	const m = await mount(140)
	await m.click('src/long.txt')
	await m.has('row number 60')
	const first = () => /row number (\d+)/u.exec(text(m.screen))?.[1]
	const before = Number(first())
	await m.wheel('down', { x: 10, y: 3 })
	expect(Number(first())).toBe(before)
	await m.wheel('down', { x: 120, y: 3 })
	await until(m.screen, () => Number(first()) === before + 3)
	await m.click('✕')
	await m.lacks('row number')
})

it('leaves the default screen as it was: the keys are letters in the box', async () => {
	const m = await mount(140, { fullscreen: false })
	await m.press(CTRL_X)
	await m.press('t')
	await m.has('❯ t')
	expect(text(m.screen)).not.toContain('enter open')
})

const LEFT = '\u001b[D'
const RIGHT = '\u001b[C'

/** The folder as a repository with all of it committed, so a test starts with nothing changed. */
function commitAll(folder = cwd): void {
	const git = (...args: string[]) =>
		execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], {
			cwd: folder,
			stdio: 'ignore',
		})
	git('init', '-q')
	git('add', '.')
	git('commit', '-qm', 'first')
}
const edited = (row: number, words: string) =>
	writeFileSync(
		join(cwd, 'src/long.txt'),
		Array.from({ length: 100 }, (_, i) => (i + 1 === row ? words : `row number ${i + 1}`)).join(
			'\n',
		),
	)
const type = async (m: Awaited<ReturnType<typeof mount>>, line: string) => {
	await m.press(line)
	await m.press('\r')
}

it('shows the changes beside a running reply and reads them again after each step', async () => {
	commitAll()
	const m = await mount(140)
	await type(m, '/diff')
	await m.has('Uncommitted', 'Last reply', 'Working tree clean', 'esc close')
	edited(60, 'the first edit')
	step('edit')
	await m.has('src/long.txt +1 −1', 'the first edit', 'The fix is in')
	writeFileSync(join(cwd, 'src/new.txt'), 'made by a command\n')
	step('bash')
	await m.has('2 files changed', 'src/new.txt +1', 'the first edit')
	// As a reply ends the folder is read once more: an agent beside it may have written.
	writeFileSync(join(cwd, 'src/last.txt'), 'the last of it\n')
	end()
	await m.has('3 files changed')
	// A command of the person's own is read too, and typing goes to the box as ever.
	await m.press('!')
	await type(m, 'git checkout -q src/long.txt')
	await m.has('2 files changed')
	expect(text(m.screen)).not.toContain('esc close')
	// Asked for again, it goes.
	await type(m, '/diff')
	await m.lacks('2 files changed', 'Uncommitted')
	expect(sent).toHaveLength(1)
})

it('goes to the file whose row is clicked, and back to the list with Home', async () => {
	commitAll()
	edited(60, 'changed here')
	for (let i = 0; i < 6; i++)
		writeFileSync(join(cwd, `src/a${i}.txt`), `${`line of ${i}\n`.repeat(12)}`)
	const m = await mount(140)
	await type(m, '/diff')
	await m.has('7 files changed', 'src/a4.txt +12')
	await m.lacks('line of 4')
	await m.click('src/a4.txt')
	await m.has('line of 4')
	await m.lacks('7 files changed')
	// Read again, the reader stays at the file they went to.
	writeFileSync(join(cwd, 'src/a0.txt'), 'line of 0, again\n')
	step('write')
	writeFileSync(join(cwd, 'src/a4.txt'), 'line of 4, again\n')
	step('write')
	await m.has('line of 4, again')
	expect(text(m.screen)).not.toContain('files changed')
	await m.press('\u001b[H')
	await m.has('7 files changed', 'src/a4.txt +1')
})

it('goes between the folder and the last reply with the arrows and a click, the draft untouched', async () => {
	commitAll()
	edited(3, 'changed here')
	const m = await mount(140)
	await type(m, '/diff')
	await m.has('changed here')
	await m.press(RIGHT)
	await m.has('are not being saved')
	// The tab beside it is the way to the folder: the command would close the pane.
	expect(text(m.screen)).not.toContain('/diff shows')
	await m.press(LEFT)
	await m.has('changed here')
	await m.click('Last reply')
	await m.has('are not being saved')
	// The command that names the last reply shows it, and does not close what is shown.
	await type(m, '/diff turn')
	await m.has('are not being saved', 'esc close')
})

it('reads the changes again when an agent finishes a step, the reply long ended', async () => {
	commitAll()
	const m = await mount(140)
	end()
	await m.lacks('esc to interrupt')
	const agent = (status: 'working' | 'completed') =>
		showAgents([
			{
				viewId: 'child',
				agentId: 'general-purpose',
				description: 'Writes the parser',
				prompt: 'p',
				batchId: 'batch-1',
				workflowId: 'turn-1',
				workflowGroupId: 'group-1',
				phaseId: 'phase-1',
				workflow: 'Delegated work',
				phase: 'Work',
				phaseSequence: 0,
				status: 'working',
				startedAt: Date.now(),
				toolCalls: 1,
				transcript: [{ id: 'step', kind: 'tool', text: 'write', status }],
			},
		])
	agent('working')
	await m.has('Writes the parser')
	await type(m, '/diff')
	await m.has('Working tree clean')
	writeFileSync(join(cwd, 'src/by-agent.txt'), 'made by an agent\n')
	agent('completed')
	await m.has('made by an agent')
})

it('has a tab for each repository of the folder, the changed one first shown', async () => {
	for (const name of ['app', 'web']) {
		mkdirSync(join(cwd, name))
		writeFileSync(join(cwd, name, 'kept.txt'), 'kept\n')
		commitAll(join(cwd, name))
	}
	writeFileSync(join(cwd, 'web/kept.txt'), 'changed in web\n')
	const m = await mount(140)
	await type(m, '/diff')
	await m.has(' app  web  Last reply', 'changed in web')
	await m.press(LEFT)
	await m.has('Working tree clean')
	writeFileSync(join(cwd, 'app/kept.txt'), 'changed in app\n')
	step('bash')
	await m.has('changed in app')
})

it('says in the pane that the folder has no repository', async () => {
	const m = await mount(140)
	await type(m, '/diff')
	await m.has('Cannot read a diff here', 'The fix is in')
})

it('names a file the rules refuse, and shows none of its lines', async () => {
	commitAll()
	writeFileSync(join(cwd, 'secret.env'), 'TOKEN=other\n')
	writeFileSync(join(cwd, 'new.env'), 'TOKEN=new\n')
	const { rules } = compilePermissions({ read: { '*.env': 'deny' } }, undefined, { cwd })
	const m = await mount(140, { ctx: { rules } })
	await type(m, '/diff')
	await m.has('secret.env', 'new.env', 'A permission rule keeps this')
	expect(text(m.screen)).not.toContain('TOKEN')
})

it('moves the edge with two keys, the message box or the pane having the keyboard', async () => {
	commitAll()
	edited(3, 'changed here')
	const m = await mount(140)
	await type(m, '/diff')
	await m.has('changed here')
	const edge = () =>
		m.screen
			.viewport()
			.find((row) => row.includes('Uncommitted'))
			?.indexOf('Uncommitted') ?? -1
	const start = edge()
	await m.press(CTRL_X)
	await m.press(LEFT)
	await until(m.screen, () => edge() === start - 10)
	// It was the pane's edge that moved, and not its tab.
	expect(text(m.screen)).toContain('changed here')
	await m.press('ab')
	await m.press(CTRL_X)
	await m.press(RIGHT)
	await until(m.screen, () => edge() === start)
	await m.has('❯ ab')
	// No narrower than it can be read, and the conversation keeps its own room.
	for (let i = 0; i < 8; i++) {
		await m.press(CTRL_X)
		await m.press(RIGHT)
	}
	expect(edge()).toBe(start + 10)
	for (let i = 0; i < 8; i++) {
		await m.press(CTRL_X)
		await m.press(LEFT)
	}
	expect(edge()).toBe(start - 29)
})

it('keeps the screen of its own on a narrow terminal and on the default screen', async () => {
	commitAll()
	edited(3, 'changed here')
	const narrow = await mount(80)
	await type(narrow, '/diff')
	await narrow.has('n/p file', 'changed here')
	await narrow.press('q')
	await narrow.lacks('n/p file')
	// Said in the conversation, where there is no tab to go to.
	await type(narrow, '/diff turn')
	await narrow.has('cannot be shown. /diff')
	await narrow.screen.unmount()
	const inline = await mount(140, { fullscreen: false })
	await type(inline, '/diff')
	await inline.has('n/p file', 'changed here')
})
