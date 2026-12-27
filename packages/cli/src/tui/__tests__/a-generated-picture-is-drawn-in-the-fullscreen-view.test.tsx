/**
 * A generated image in a terminal that draws pictures: the finished call's row
 * reaches the live conversation with the picture it names, and the picture is
 * drawn under it.
 */

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { Preferences } from '../../integrations/providers/index.js'
import { genericPresenter } from '../__fixtures__/generic-presenter.js'
import type { AgentEvent, AgentSession } from '../agent.js'
import type { TuiContext } from '../types.js'
import { type Screen, renderToScreen } from './support/screen.js'

const root = mkdtempSync(join(tmpdir(), 'namzu-generated-picture-'))
const home = join(root, 'home')
const project = join(root, 'project')
mkdirSync(home, { recursive: true })
mkdirSync(project, { recursive: true })
process.env.NAMZU_HOME = home

// Only the header a size is read from: nothing here decodes it.
const shot = join(project, 'made.png')
const header = Buffer.alloc(33)
header.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
header.writeUInt32BE(800, 16)
header.writeUInt32BE(640, 20)
writeFileSync(shot, header)

const PREFS: Preferences = {
	version: 3,
	providers: [{ id: 'openai', model: 'gpt-5' }],
	subagents: { active: [] },
}
vi.mock('../../integrations/trust/store.js', () => ({ isTrusted: () => true, trustDir: () => {} }))
// The review names where the model's credential comes from. Finding that asks the real machine
// (on WSL, a round trip into Windows), which is not what this test is about and takes as long
// as the host takes; the answer is fixed here so the screen appears when the code reaches it.
vi.mock('../../integrations/providers/discover.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('../../integrations/providers/discover.js')>()),
	discoverProviders: async () => [],
}))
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
		probeAgentSession: async () => ({ preferences: PREFS, needsRepickReason: null, detected: [] }),
		createAgentSession: async (): Promise<AgentSession> => {
			return {
				hasProvider: true,
				sandbox: { unconfined: true, enforced: [], required: [] },
				compact: async () => null,
				providerSummary: 'a-provider',
				modelSummary: 'a-model',
				toolNames: () => ['generate_image'],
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
					throw new Error('not used here')
				},
				resumePaused: () => {
					throw new Error('not used here')
				},
				close: async () => {},
				promptExemptTools: () => [],
				send: async function* (): AsyncIterable<AgentEvent> {
					yield {
						kind: 'tool-start',
						toolUseId: 'img',
						toolName: 'generate_image',
						summary: 'a boat',
					}
					yield {
						kind: 'tool-end',
						toolUseId: 'img',
						toolName: 'generate_image',
						summary: 'saved',
						output: `Prompt: a boat\nSaved to: ${shot}`,
						isError: false,
					}
					yield { kind: 'done', stopReason: 'end_turn' }
				},
			}
		},
	}
})

const { App } = await import('../App.js')
let mounted: Screen | null = null
afterEach(async () => {
	await mounted?.unmount()
	mounted = null
})

async function until(screen: Screen, check: () => boolean, what: string): Promise<void> {
	for (let i = 0; i < 600 && !check(); i++) await screen.waitForRender()
	if (!check()) throw new Error(`${what} never appeared`)
}

it('draws the picture under where it was saved', async () => {
	const ctx: TuiContext = { cwd: project, version: '0.0.0-test' }
	const screen = await renderToScreen(
		<App ctx={ctx} pictures fullscreen={{ subscribeWheel: () => () => {} }} />,
		{ cols: 90, rows: 30, alternateScreen: true, incrementalRendering: true },
	)
	mounted = screen
	await until(screen, () => screen.viewport().join('\n').includes('Type a message'), 'the composer')
	for (const ch of 'make one') {
		screen.press(ch)
		await screen.waitForRender()
	}
	screen.press('\r')
	await until(screen, () => screen.viewport().join('\n').includes('Saved to'), 'the saved row')
	await until(
		screen,
		() => screen.viewport().some((row) => row.includes('\u{10EEEE}')),
		'the picture',
	)
	const rows = screen.viewport()
	expect(rows.findIndex((row) => row.includes('\u{10EEEE}'))).toBeGreaterThan(
		rows.findIndex((row) => row.includes('Saved to')),
	)
})
