/**
 * A conversation continued with `-c` comes back in plan mode when it was left in plan mode, and
 * in the usual mode otherwise. A launch that names a mode keeps the one it named.
 */

import type { Message, SessionRecord } from '@namzu/sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Preferences } from '../../integrations/providers/index.js'
import { rememberJournal } from '../../integrations/sessions/journal-trail.js'
import { genericPresenter } from '../__fixtures__/generic-presenter.js'
import type { AgentEvent, AgentSession } from '../agent.js'
import { renderToScreen } from './support/screen.js'

const existing: readonly Message[] = [
	{ role: 'user', content: 'plan the migration', timestamp: 1 },
	{ role: 'assistant', content: 'Here is the plan.', timestamp: 2 },
]
const saved = vi.hoisted(() => ({
	mode: undefined as string | undefined,
	folders: [] as string[],
	acknowledged: false,
}))
/** Folders the session was asked to add, and whether it was let. */
const added: { folder: string; approved: boolean }[] = []

vi.mock('../../permissions/consent.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('../../permissions/consent.js')>()),
	hasAcknowledgedBypass: () => saved.acknowledged,
}))
vi.mock('../../integrations/sessions/saved-folders.js', () => ({
	readSavedFolders: () => saved.folders,
	saveFolders: () => {},
}))

vi.mock('../../integrations/trust/store.js', () => ({ isTrusted: () => true, trustDir: () => {} }))
vi.mock('../../integrations/updates.js', () => ({ checkUpdates: async () => [] }))
vi.mock('../../user-commands/store.js', () => ({ discoverUserCommands: () => [] }))
vi.mock('../../integrations/sessions/store.js', () => ({
	activeConversationTurn: async () => undefined,
	openSessions: async () => ({
		tenantId: 'tenant',
		projectId: '08c9b09c-4412-478c-878b-dc94927c760f',
		topicId: '4bd72c65-bcc9-475c-8d7c-27d622df04e8',
		paths: { sessionDir: () => '/nowhere' },
	}),
	startConversation: async () => '0ac90d46-4041-4402-8bc7-89c9a8c75f73',
	loadResumableConversation: async () => {
		const messages = [...existing]
		const records =
			saved.mode === undefined
				? []
				: ([{ type: 'session_updated', approvalPolicy: saved.mode }] as unknown as SessionRecord[])
		rememberJournal(messages, records)
		return messages
	},
	requireWritableConversation: async () => {},
	appendMessages: async () => {},
	listRecent: async () => [],
	loadConversation: async () => [],
}))

vi.mock('../agent.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../agent.js')>()
	const preferences: Preferences = {
		version: 3,
		providers: [{ id: 'openai' }],
		subagents: { active: [] },
	}
	return {
		...actual,
		probeAgentSession: async () => ({
			preferences,
			needsRepickReason: null,
			credentialGap: null,
			detected: [],
		}),
		createAgentSession: async (): Promise<AgentSession> => ({
			hasProvider: true,
			sandbox: { unconfined: true, enforced: [], required: [] },
			compact: async () => null,
			providerSummary: 'provider',
			modelSummary: 'a-model',
			reasoningEffortLevels: [],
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
				throw new Error('not used')
			},
			resumePaused: () => {
				throw new Error('not used')
			},
			close: async () => {},
			promptExemptTools: () => [],
			directories: {
				// `/moved` stands for a folder that now leads somewhere else.
				add: async (folder: string, options: { approve(real: string): Promise<boolean> }) => {
					const approved = await options.approve(folder === '/moved' ? '/elsewhere' : folder)
					added.push({ folder, approved })
					return { added: approved, path: folder }
				},
				remove: () => true,
				list: () => [],
			} as never,
			send: async function* (): AsyncIterable<AgentEvent> {
				yield { kind: 'done', stopReason: 'end_turn' }
			},
		}),
	}
})

const { App } = await import('../App.js')

afterEach(() => {
	saved.mode = undefined
	saved.folders = []
	saved.acknowledged = false
	added.length = 0
})

async function resumed(
	mode: string | undefined,
	launch?: { permissionMode?: 'prompt'; addsDirectories?: boolean },
	extra: Record<string, unknown> = {},
): Promise<string> {
	saved.mode = mode
	const screen = await renderToScreen(
		<App
			ctx={{
				cwd: '/workspace',
				version: '0.0.0-test',
				initialConversationId: 'b74ac146-4b6d-45b8-b04b-e019792facf9',
				...(launch ? { launchSettings: launch as never } : {}),
				...extra,
			}}
		/>,
		{ cols: 100, rows: 24 },
	)
	try {
		for (let i = 0; i < 100; i += 1) {
			await screen.waitForRender()
			if (screen.scrollback().some((line) => line.includes('Resumed'))) break
			await new Promise<void>((resolve) => setImmediate(resolve))
		}
		await screen.waitForRender()
		return screen.viewport().join('\n')
	} finally {
		await screen.unmount()
	}
}

describe('continuing a conversation', () => {
	it('is in plan mode when it was left in plan mode', async () => {
		expect(await resumed('plan')).toContain('plan mode on')
	})

	it('is in the usual mode when nothing was saved or plan mode was left', async () => {
		expect(await resumed(undefined)).not.toContain('plan mode on')
		expect(await resumed('prompt')).not.toContain('plan mode on')
	})

	it('keeps the mode the launch named', async () => {
		expect(await resumed('plan', { permissionMode: 'prompt' })).not.toContain('plan mode on')
	})
})

describe('the other modes, and the folders added to a conversation', () => {
	it('brings accept edits back', async () => {
		expect(await resumed('accept-edits')).toContain('accept edits on')
	})

	it('brings bypass back only where it can be reached and was accepted before', async () => {
		const open = { bypassAvailable: true }
		expect(await resumed('bypass', undefined, open)).not.toContain('bypass permissions on')
		saved.acknowledged = true
		expect(await resumed('bypass', undefined, open)).toContain('bypass permissions on')
		expect(await resumed('bypass', undefined, { bypassAvailable: false })).not.toContain(
			'bypass permissions on',
		)
	})

	it('adds the saved folders again, and not one that now leads elsewhere', async () => {
		saved.folders = ['/extra', '/moved']
		const screen = await resumed(undefined)
		expect(added).toEqual([
			{ folder: '/extra', approved: true },
			{ folder: '/moved', approved: false },
		])
		expect(screen).toContain('added folder /extra')
		expect(screen).not.toContain('added folder /moved')
	})

	it('adds none where the launch named folders of its own', async () => {
		saved.folders = ['/extra']
		await resumed(undefined, { addsDirectories: true })
		expect(added).toEqual([])
	})
})
