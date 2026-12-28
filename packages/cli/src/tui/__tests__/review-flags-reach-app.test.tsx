/**
 * `--fix` and `--comment` of `/review` through the real App: what the request asks for when a flag
 * was typed, when it was pasted, and when the command waited for a running reply or came from the
 * model.
 */

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Message } from '@namzu/sdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import type { Preferences } from '../../integrations/providers/index.js'
import { genericPresenter } from '../__fixtures__/generic-presenter.js'
import type { AgentEvent, AgentSession } from '../agent.js'
import type { CommandToolHost } from '../command-tool.js'
import type { TuiContext } from '../types.js'
import { type Screen, renderToScreen } from './support/screen.js'

const PREFS: Preferences = { version: 3, providers: [{ id: 'openai' }], subagents: { active: [] } }

vi.mock('../../integrations/trust/store.js', () => ({ isTrusted: () => true, trustDir: () => {} }))
vi.mock('../../integrations/updates.js', () => ({ checkUpdates: async () => [] }))
vi.mock('../../integrations/sessions/store.js', () => ({
	activeConversationTurn: async () => undefined,
	openSessions: async () => ({ tenantId: 't' }),
	startConversation: async () => 'conv-review',
	requireWritableConversation: async () => {},
	appendMessages: async () => {},
	listRecent: async () => [],
	loadConversation: async () => [],
}))
vi.mock('../../user-commands/store.js', () => ({ discoverUserCommands: () => [] }))

const turns = vi.hoisted(() => ({
	prompts: [] as string[],
	waiters: [] as (() => void)[],
	/** Holds a turn whose prompt contains `HOLD` open before its end. */
	hold: null as Promise<void> | null,
	/** What the session was given to run a command for the model with. */
	commands: undefined as CommandToolHost | undefined,
}))

vi.mock('../agent.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../agent.js')>()
	return {
		...actual,
		probeAgentSession: async () => ({ preferences: PREFS, needsRepickReason: null, detected: [] }),
		createAgentSession: async (...args: unknown[]): Promise<AgentSession> => {
			for (const arg of args)
				turns.commands ??= (arg as { commandHost?: CommandToolHost } | undefined)?.commandHost
			return {
				hasProvider: true,
				sandbox: { unconfined: true, enforced: [], required: [] },
				compact: async () => null,
				providerSummary: 'test-provider',
				modelSummary: 'test-model',
				reasoningEffortLevels: [],
				toolNames: () => [],
				presenter: genericPresenter,
				errorHint: null,
				errorKind: null,
				agentIds: [],
				configNotices: [],
				instructionFiles: [],
				skippedInstructionFiles: [],
				mcpConnected: [],
				mcpFailed: [],
				close: async () => {},
				setPermissionMode: async () => {},
				promptExemptTools: () => [],
				send: async function* (messages: Message[]): AsyncIterable<AgentEvent> {
					const prompt = String(messages.at(-1)?.content ?? '')
					turns.prompts.push(prompt)
					for (const wake of turns.waiters.splice(0)) wake()
					if (prompt.includes('HOLD') && turns.hold) await turns.hold
					yield { kind: 'delta', text: 'done' }
					yield { kind: 'done', stopReason: 'end_turn' }
				},
			} as unknown as AgentSession
		},
	}
})

const { App } = await import('../App.js')

let home: string
let mounted: Screen | undefined
beforeEach(() => {
	turns.prompts.length = 0
	turns.hold = null
	turns.commands = undefined
	home = mkdtempSync(join(tmpdir(), 'namzu-review-flags-'))
	vi.stubEnv('NAMZU_HOME', home)
})
afterEach(async () => {
	await mounted?.unmount()
	mounted = undefined
	vi.unstubAllEnvs()
	removeTempDir(home)
})

/** The session has been sent `count` prompts; awaited itself, not counted in repaints. */
async function sent(count: number): Promise<string> {
	while (turns.prompts.length < count)
		await new Promise<void>((resolve) => turns.waiters.push(resolve))
	return turns.prompts[count - 1] as string
}

async function mount() {
	const screen = await renderToScreen(
		<App
			ctx={{ cwd: home, version: '0.0.0-test', rules: [], skipPermissions: false } as TuiContext}
		/>,
		{ cols: 120, rows: 30 },
	)
	mounted = screen
	for (let i = 0; i < 80 && !screen.scrollback().join('\n').includes('test-model'); i++)
		await screen.waitForRender()
	/** One key at a time, the way a person types. */
	const type = async (text: string) => {
		for (const key of text) {
			screen.press(key)
			await screen.waitForRender()
		}
	}
	const paste = async (text: string) => {
		screen.press(`\u001b[200~${text}\u001b[201~`)
		await screen.waitForRender()
	}
	const enter = async () => {
		screen.press('\r')
		await screen.waitForRender()
	}
	return { type, paste, enter }
}

/** The request asks to apply the findings. */
const asksToFix = (prompt: string) => !prompt.includes('Change no file.')
/** The request asks to post them on the pull request. */
const asksToPost = (prompt: string) => prompt.includes('gh api')

it('does what a typed flag says, and nothing a pasted one does', async () => {
	const { type, paste, enter } = await mount()
	await type('/review --fix races ')
	await paste('--comment')
	await enter()

	const prompt = await sent(1)
	expect(prompt).toMatch(/^races/u)
	expect(asksToFix(prompt)).toBe(true)
	expect(asksToPost(prompt)).toBe(false)
})

it('keeps the difference for a command that waited behind a running reply', async () => {
	let release = () => {}
	turns.hold = new Promise<void>((resolve) => {
		release = resolve
	})
	const { type, paste, enter } = await mount()
	await type('HOLD')
	await enter()
	await sent(1)

	await type('/review --comment races ')
	await paste('--fix')
	await enter()
	expect(turns.prompts).toHaveLength(1)
	release()

	const prompt = await sent(2)
	expect(prompt).toMatch(/^races/u)
	expect(asksToPost(prompt)).toBe(true)
	expect(asksToFix(prompt)).toBe(false)
})

it('reports only, for a review the model started with --comment', async () => {
	await mount()
	await turns.commands?.run('/review --comment races', { deferred: false })

	const prompt = await sent(1)
	expect(prompt).toMatch(/^races/u)
	expect(asksToPost(prompt)).toBe(false)
})

it('keeps a typed flag through Custom, and lets typed instructions ask for the rest', async () => {
	const { type, enter } = await mount()
	await type('/review --fix')
	await enter()
	const down = async () => {
		mounted?.press('\u001b[B')
		await mounted?.waitForRender()
	}
	for (let i = 0; i < 3; i++) await down()
	await enter()
	await type('races')
	await enter()

	const prompt = await sent(1)
	expect(prompt).toMatch(/^races/u)
	expect(prompt).toContain('Then apply the findings')
	expect(prompt).toContain(
		'Post nothing to the pull request or anywhere else unless the instructions above ask for it.',
	)
})
