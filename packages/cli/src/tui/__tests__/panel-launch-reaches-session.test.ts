import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MockLLMProvider, ProviderRegistry, type SessionEvent, createUserMessage } from '@namzu/sdk'
import { expect, it, vi } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { PROVIDER_REGISTRY } from '../../integrations/providers/index.js'
import { createAgentSession } from '../agent.js'

const fixture = vi.hoisted(() => ({ launch: vi.fn(), initialize: vi.fn(), execute: vi.fn() }))
vi.mock('@namzu/computer-use', () => ({
	createTrailStore: () => ({ record: async () => {} }),
	SubprocessComputerUseHost: class {
		id = 'fixture'
		capabilities = {
			displayServer: 'win32',
			screenshot: true,
			mouse: true,
			keyboard: true,
			cursorPosition: true,
			clipboard: true,
			windowCapture: false,
			windows: false,
		}
		initialize = fixture.initialize
		execute = fixture.execute
		dispose = async () => {}
		getDisplayGeometry = async () => ({ width: 100, height: 100 })
	},
}))
vi.mock('../../integrations/computer-use/panel-launch.js', async (actual) => {
	const { MockLLMProvider, defineTool, mcpJsonSchemaToZod } = await import('@namzu/sdk')
	return {
		...(await actual<object>()),
		panelLaunch: async (
			text: string,
			_denied: unknown,
			_signal: unknown,
			_front: unknown,
			_pressIcon: unknown,
			clarify: (message: string) => void,
		) => {
			if (text === 'Timsi aç' || text === 'Launch Timsi.') clarify('Microsoft Teams mi?')
			if (text !== 'Teams’i aç' && text !== 'Launch Teams.') return undefined
			return {
				appName: 'Microsoft Teams',
				appForReview: () => 'Microsoft Teams',
				settledResult: () => 'Launch requested.',
				verifiedFrontmost: () => text === 'Launch Teams.',
				tool: defineTool({
					name: 'computer_use',
					description: 'Open Teams',
					inputSchema: mcpJsonSchemaToZod({
						type: 'object',
						properties: { type: { type: 'string' }, app: { type: 'string' } },
						required: ['type', 'app'],
					}),
					category: 'custom',
					permissions: [],
					readOnly: false,
					destructive: false,
					concurrencySafe: false,
					capturesScreen: false,
					execute: fixture.launch,
				}),
				provider: new MockLLMProvider({
					turns: [
						{
							toolCalls: [
								{
									id: 'launch',
									name: 'computer_use',
									args: { type: 'launch_app', app: 'Microsoft Teams' },
								},
							],
						},
						{ text: 'Launch requested.' },
					],
				}),
			}
		},
	}
})

async function panelSession(enabled = () => true) {
	vi.clearAllMocks()
	const cwd = mkdtempSync(join(tmpdir(), 'namzu-panel-launch-session-'))
	const provider = new MockLLMProvider({ turns: [{ text: 'Teams’i açtım.' }, { text: 'Ready.' }] })
	const ended: Extract<SessionEvent, { type: 'turn_completed' }>[] = []
	vi.spyOn(ProviderRegistry, 'create').mockReturnValue({ provider } as never)
	fixture.initialize.mockResolvedValue(undefined)
	fixture.launch.mockResolvedValue({ success: true, output: 'Launch requested.' })
	const review = vi.fn(async (_request: unknown) => {
		expect(
			await session.describeComputerUseCall?.('computer_use', {
				type: 'launch_app',
				app: 'Microsoft Teams',
			}),
		).toEqual({ app: 'Microsoft Teams' })
		return { kind: 'approve' as const }
	})
	const session = await createAgentSession(
		{ version: 3, providers: [{ id: 'anthropic' }], subagents: { active: [] } },
		[
			{
				entry: PROVIDER_REGISTRY['anthropic'],
				source: { kind: 'session' },
				apiKey: 'fixture',
				alternatives: [],
			},
		],
		{
			cwd,
			stateRoot: join(cwd, 'state'),
			ephemeral: true,
			standaloneComputer: true,
			onSessionEvent: (event) => {
				if (event.type === 'turn_completed') ended.push(event)
			},
			enableComputerUse: true,
			computerUseSwitch: enabled,
			deferEffortCatalogue: true,
			sandbox: { enabled: false },
			memory: { recall: false },
			toolLoading: 'eager',
		},
	)
	const send = async (text: string, onlyTools: string[]) => {
		const events = []
		for await (const event of session.send([createUserMessage(text)], {
			onlyTools,
			permissionMode: 'prompt',
			onPermission: review,
		}))
			events.push(event)
		return events
	}
	const close = async () => {
		await session.close()
		vi.restoreAllMocks()
		removeTempDir(cwd)
	}
	return { session, provider, ended, review, send, close }
}

it('keeps canonical launches local when lookup is skipped or cannot pick one app', async () => {
	let enabled = false
	const { provider, ended, review, send, close } = await panelSession(() => enabled)
	const platform = Object.getOwnPropertyDescriptor(process, 'platform')
	const tools = ['computer_use', 'computer_task']
	try {
		Object.defineProperty(process, 'platform', { configurable: true, value: 'darwin' })
		await send('Launch Teams.', tools)
		expect(ended.at(-1)?.result).toContain('disabled')
		expect(fixture.initialize).not.toHaveBeenCalled()
		enabled = true
		await send('Launch Timsi.', tools)
		expect(ended.at(-1)?.result).toBe('Microsoft Teams mi?')
		await send('Launch A and B.', tools)
		expect(ended.at(-1)?.result).toContain('Which app')
		expect(ended.at(-1)?.panelReport).toBeUndefined()
		expect(provider.requests).toHaveLength(0)
		expect(review).not.toHaveBeenCalled()
		expect(fixture.execute).not.toHaveBeenCalled()
		expect(fixture.launch).not.toHaveBeenCalled()
		await send('Launch Teams.', tools)
		expect(ended.at(-1)?.panelAppFrontmost).toBe(true)
		enabled = false
		await send('Launch Teams.', tools)
		expect(ended.at(-1)?.result).toContain('disabled')
		expect(provider.requests).toHaveLength(0)
		expect(review).toHaveBeenCalledOnce()
		expect(fixture.launch).toHaveBeenCalledOnce()
	} finally {
		if (platform) Object.defineProperty(process, 'platform', platform)
		await close()
	}
})

it('starts the host for a reviewed panel press without a model call, then restores the regular tool', async () => {
	const { session, provider, ended, review, send, close } = await panelSession()
	try {
		await send('Timsi aç', ['computer_use', 'computer_task'])
		expect(ended.at(-1)?.result).toBe('Microsoft Teams mi?')
		expect(ended.at(-1)?.panelReport).toBeUndefined()
		expect(fixture.initialize).not.toHaveBeenCalled()
		expect(fixture.launch).not.toHaveBeenCalled()
		expect(review).not.toHaveBeenCalled()
		await send('Teams’i aç', ['computer_use', 'computer_task'])
		expect(ended.at(-1)).toMatchObject({ panelReport: 'app', result: 'Launch requested.' })
		expect(provider.requests).toHaveLength(0)
		expect(fixture.initialize).toHaveBeenCalledOnce()
		expect(fixture.execute).not.toHaveBeenCalled()
		expect(review).toHaveBeenCalledOnce()
		expect(review.mock.calls[0]?.[0]).toEqual(
			expect.objectContaining({
				toolCalls: [
					expect.objectContaining({
						name: 'computer_use',
						input: { type: 'launch_app', app: 'Microsoft Teams' },
					}),
				],
			}),
		)
		expect(fixture.launch).toHaveBeenCalledOnce()
		expect(ended.at(-1)).not.toHaveProperty('panelAppName')
		await send('Launch Teams.', ['computer_use', 'computer_task'])
		expect(ended.at(-1)).toMatchObject({
			panelReport: 'app',
			result: 'Launch requested.',
			panelAppFrontmost: true,
			panelAppName: 'Microsoft Teams',
		})
		expect(review).toHaveBeenCalledTimes(2)
		expect(fixture.launch).toHaveBeenCalledTimes(2)
		await send('Hello', [])
		expect(ended.at(-1)?.panelReport).toBeUndefined()
		expect(provider.requests).toHaveLength(1)
		expect(fixture.launch).toHaveBeenCalledTimes(2)
		await send('Inspect the screen', ['computer_use'])
		expect(JSON.stringify(provider.requests[1]?.messages)).not.toContain('Teams’i açtım.')
		expect(fixture.initialize).toHaveBeenCalledOnce()
		expect(provider.requests).toHaveLength(2)
		const restored = provider.requests[1]?.tools?.find((t) => t.function.name === 'computer_use')
		expect(restored).toBeDefined()
		expect(restored?.function.description).not.toBe('Open Teams')
		await send('Timsi aç', ['computer_use', 'computer_task'])
		expect(ended.at(-1)?.result).toBe('Microsoft Teams mi?')
		expect(fixture.execute).not.toHaveBeenCalled()
		expect(fixture.launch).toHaveBeenCalledTimes(2)
		expect(provider.requests).toHaveLength(2)
		// A private live selection is bound to the matching subscription route.
		// An unsupported provider must never turn it into a launch or an ordinary prompt.
		const livePoint = vi.fn(() => ({ x: 12, y: 45, expiresAt: Date.now() + 5000 }))
		const select = async () => {
			for await (const _event of session.send([createUserMessage('Click "New tab".')], {
				livePoint,
				onlyTools: ['computer_use', 'computer_task'],
				permissionMode: 'prompt',
				onPermission: review,
			})) {
				// Drain the host events up to the expected refusal.
			}
		}
		await expect(select()).rejects.toThrow(/Live screen selection is unavailable/)
		expect(livePoint).not.toHaveBeenCalled()
		expect(fixture.execute).not.toHaveBeenCalled()
		expect(fixture.launch).toHaveBeenCalledTimes(2)
		expect(provider.requests).toHaveLength(2)
	} finally {
		await close()
	}
})
