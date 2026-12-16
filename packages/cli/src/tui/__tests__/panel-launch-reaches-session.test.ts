import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MockLLMProvider, ProviderRegistry, createUserMessage } from '@namzu/sdk'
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
vi.mock('../../integrations/computer-use/panel-launch.js', async () => {
	const { MockLLMProvider, defineTool, mcpJsonSchemaToZod } = await import('@namzu/sdk')
	return {
		panelLaunch: async (text: string) => {
			if (text !== 'Teams’i aç') return undefined
			return {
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

it('routes a panel launch through review without model or screen, then restores the regular tool', async () => {
	const cwd = mkdtempSync(join(tmpdir(), 'namzu-panel-launch-session-'))
	const provider = new MockLLMProvider({ turns: [{ text: 'Hello.' }, { text: 'Ready.' }] })
	vi.spyOn(ProviderRegistry, 'create').mockReturnValue({ provider } as never)
	fixture.initialize.mockResolvedValue(undefined)
	fixture.launch.mockResolvedValue({ success: true, output: 'Launch requested.' })
	const review = vi.fn(async (_request: unknown) => ({ kind: 'approve' as const }))
	const session = await createAgentSession(
		{ version: 3, providers: [{ id: 'anthropic' }], subagents: { active: [] } },
		[
			{
				entry: PROVIDER_REGISTRY.anthropic,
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
			enableComputerUse: true,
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
	try {
		await send('Teams’i aç', ['computer_use', 'computer_task'])
		expect(provider.requests).toHaveLength(0)
		expect(fixture.initialize).not.toHaveBeenCalled()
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
		await send('Hello', [])
		expect(provider.requests).toHaveLength(1)
		expect(fixture.launch).toHaveBeenCalledOnce()
		await send('Inspect the screen', ['computer_use'])
		expect(fixture.initialize).toHaveBeenCalledOnce()
		expect(provider.requests).toHaveLength(2)
		const restored = provider.requests[1]?.tools?.find((t) => t.function.name === 'computer_use')
		expect(restored).toBeDefined()
		expect(restored?.function.description).not.toBe('Open Teams')
	} finally {
		await session.close()
		vi.restoreAllMocks()
		removeTempDir(cwd)
	}
})
