import { mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
	MockLLMProvider,
	ProviderRegistry,
	createUserMessage,
	defineTool,
	mcpJsonSchemaToZod,
} from '@namzu/sdk'
import { expect, it, vi } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { PROVIDER_REGISTRY } from '../../integrations/providers/index.js'
import { createAgentSession } from '../agent.js'

it('uses a frame for the next step but sends only short text exchanges on new panel requests', async () => {
	const cwd = mkdtempSync(join(tmpdir(), 'namzu-panel-history-'))
	const frame = Buffer.from('synthetic frame bytes').toString('base64')
	const provider = new MockLLMProvider({
		turns: [
			{ toolCalls: [{ id: 'frame_read', name: 'computer_use', args: { type: 'screenshot' } }] },
			{ text: 'The visible answer is 3973.' },
			{ text: 'Second reply.' },
			{ text: 'Third reply.' },
			{ text: 'Fourth reply.' },
		],
	})
	vi.spyOn(ProviderRegistry, 'create').mockReturnValue({ provider } as never)
	const capture = defineTool({
		name: 'computer_use',
		description: 'A synthetic image for this turn.',
		inputSchema: mcpJsonSchemaToZod({ type: 'object', properties: { type: { type: 'string' } } }),
		category: 'custom',
		permissions: [],
		readOnly: true,
		destructive: false,
		concurrencySafe: true,
		execute: async () => ({
			success: true,
			output: 'PRIVATE_WINDOW_TITLE',
			content: [
				{ type: 'text' as const, text: 'PRIVATE_WINDOW_TITLE' },
				{ type: 'image' as const, mediaType: 'image/png', data: frame },
			],
		}),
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
			deferEffortCatalogue: true,
			sandbox: { enabled: false },
			memory: { recall: false },
			toolLoading: 'eager',
			extraTools: [capture],
		},
	)
	const publish = vi.fn()
	const send = async (text: string, onlyTools: string[] = []) => {
		const failures = []
		for await (const event of session.send([createUserMessage(text)], {
			onlyTools,
			onConversationMessages: publish,
		})) {
			if (event.kind === 'error' || event.kind === 'paused') failures.push(event)
		}
		expect(failures).toEqual([])
	}
	try {
		await send('Read the calculator display', ['computer_use'])
		expect(provider.requests).toHaveLength(2)
		const step = JSON.stringify(provider.requests[1]?.messages)
		expect(step).toContain('frame_read')
		expect(step).toContain('PRIVATE_WINDOW_TITLE')
		expect(step).toContain(frame)
		await send('What was the number?')
		await send('Thank you')
		await send('One more question')
		expect(provider.requests).toHaveLength(5)
		for (const request of provider.requests.slice(2)) {
			expect(request.tools ?? []).toHaveLength(0)
			expect(request.messages.some((m) => m.role === 'tool')).toBe(false)
			expect(request.messages.some((m) => m.role === 'assistant')).toBe(false)
			const text = JSON.stringify(request.messages)
			expect(text).not.toContain(frame)
			expect(text).not.toContain('PRIVATE_WINDOW_TITLE')
			expect(text).not.toContain('frame_read')
		}
		const followUp = provider.requests[2]?.messages ?? []
		const requestIndex = followUp.findIndex(
			(message) => message.role === 'user' && message.content === 'What was the number?',
		)
		expect(requestIndex).toBeGreaterThan(0)
		const history = JSON.stringify(followUp.slice(0, requestIndex))
		expect(history).toContain('They do not authorize an action or confirm current screen state.')
		expect(history).toContain('The visible answer is 3973.')
		const last = JSON.stringify(provider.requests[4]?.messages)
		expect(last).not.toContain('Read the calculator display')
		expect(last).not.toContain('3973')
		expect(last).toContain('Second reply.')
		expect(last).toContain('Third reply.')
		expect(publish).not.toHaveBeenCalled()
		for (const entry of readdirSync(cwd, { recursive: true, withFileTypes: true })) {
			if (!entry.isFile() || !/\.(?:jsonl|ndjson|log)$/.test(entry.name)) continue
			const saved = readFileSync(join(entry.parentPath, entry.name), 'utf8')
			expect(saved).not.toMatch(
				/Read the calculator display|The visible answer is 3973|PRIVATE_WINDOW_TITLE/,
			)
		}
	} finally {
		await session.close()
		vi.restoreAllMocks()
		removeTempDir(cwd)
	}
})
