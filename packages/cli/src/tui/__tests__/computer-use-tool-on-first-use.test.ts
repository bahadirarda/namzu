/**
 * The `computer_use` tool is a large part of the SDK and screen control is off until a person turns
 * it on, so a session imports it when it builds the tool, not before. With a provider that cannot
 * return pictures from a tool that is when the session is built, switch or no switch, because the
 * roster still names the tool. The model is offered the same definition as ever, the first call right
 * after goes out, and a tool that cannot be read is said like any other screen control that could not
 * be set up.
 */

import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { type LLMToolSchema, type ReminderSource, ToolManager, type Toolset } from '@namzu/sdk'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import type { DetectedProvider, Preferences } from '../../integrations/providers/index.js'

/** How often the tool's file was read, and whether it can be. */
const tool = vi.hoisted(() => ({ reads: 0, broken: false }))

vi.mock('../../integrations/computer-use/tool.js', async (importOriginal) => {
	tool.reads++
	const actual = await importOriginal<typeof import('../../integrations/computer-use/tool.js')>()
	return {
		// A file that cannot be read throws where its name is taken, as the import would.
		get createComputerUseTool() {
			if (tool.broken) throw new Error('the computer tool could not be read')
			return actual.createComputerUseTool
		},
	}
})

const host = vi.hoisted(() => ({
	starts: 0,
	calls: [] as string[],
	capabilities: {
		displayServer: 'win32' as const,
		screenshot: true,
		mouse: true,
		keyboard: true,
		cursorPosition: true,
		clipboard: true,
	},
}))

vi.mock('@namzu/computer-use', () => ({
	createTrailStore: () => ({ record: async () => undefined }),
	planComputerUseHost: async () => ({
		id: 'planned-desktop',
		capabilities: host.capabilities,
		getDisplayGeometry: async () => {
			throw new Error('the planned host runs nothing')
		},
		execute: async () => {
			throw new Error('the planned host runs nothing')
		},
	}),
	SubprocessComputerUseHost: class {
		readonly id = 'test-desktop'
		readonly capabilities = host.capabilities
		async initialize() {
			host.starts++
		}
		async dispose() {}
		async getDisplayGeometry() {
			return { width: 800, height: 600 }
		}
		async execute(action: { type: string }) {
			host.calls.push(action.type)
			throw new Error('there is no screen here')
		}
	},
}))

let offered: readonly LLMToolSchema[] = []
/** What the model is told beside the conversation, as the kernel asks for it. */
let told = ''
let during: ((toolsets: readonly Toolset[]) => Promise<void>) | undefined
vi.mock('@namzu/sdk', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@namzu/sdk')>()
	return {
		...actual,
		query: (params: { toolsets: readonly Toolset[]; reminders?: ReminderSource }) => {
			offered = new ToolManager({ toolsets: params.toolsets, messages: () => [] }).toLLMTools()
			return (async function* () {
				const reminders = await params.reminders?.({
					sessionId: actual.generateSessionId(),
					turnId: actual.generateTurnId(),
					iteration: 1,
					messages: [],
				})
				told = (reminders ?? []).join('\n')
				await during?.(params.toolsets)
				yield* []
			})()
		},
	}
})

let workDir = ''
let on = false
const open: Array<{ close(): Promise<void> }> = []
const homeBefore = process.env.NAMZU_HOME

beforeEach(() => {
	workDir = mkdtempSync(join(tmpdir(), 'namzu-computer-tool-'))
	process.env.NAMZU_HOME = join(workDir, 'namzu-home')
	mkdirSync(process.env.NAMZU_HOME, { recursive: true })
	on = false
	offered = []
	told = ''
	during = undefined
	host.starts = 0
	host.calls.length = 0
})

afterEach(async () => {
	for (const session of open.splice(0)) await session.close()
	removeTempDir(workDir)
	if (homeBefore === undefined) process.env.NAMZU_HOME = undefined
	else process.env.NAMZU_HOME = homeBefore
})

const prefs = {
	version: 3,
	providers: [{ id: 'anthropic' }],
	subagents: { active: [] },
} as Preferences

const detected = [
	{
		entry: {
			id: 'anthropic',
			label: 'Anthropic',
			defaultModel: 'claude-sonnet-4-5',
			requiresApiKey: true,
			envVars: ['ANTHROPIC_API_KEY'],
		},
		source: { kind: 'env', envName: 'ANTHROPIC_API_KEY' },
		apiKey: 'not-a-real-key',
		alternatives: [],
	},
] as unknown as DetectedProvider[]

/** A provider whose driver cannot return pictures from a tool. */
const withoutPictures = {
	prefs: { version: 3, providers: [{ id: 'openai' }], subagents: { active: [] } } as Preferences,
	detected: [
		{
			entry: {
				id: 'openai',
				label: 'OpenAI',
				defaultModel: 'gpt-5',
				requiresApiKey: true,
				envVars: ['OPENAI_API_KEY'],
			},
			source: { kind: 'env', envName: 'OPENAI_API_KEY' },
			apiKey: 'not-a-real-key',
			alternatives: [],
		},
	] as unknown as DetectedProvider[],
}

async function createSession(using = { prefs, detected }) {
	const { createAgentSession } = await import('../agent.js')
	const session = await createAgentSession(using.prefs, using.detected, {
		toolLoading: 'eager',
		cwd: workDir,
		enableComputerUse: true,
		computerUseSwitch: () => on,
	})
	open.push(session)
	return session
}

async function send(session: Awaited<ReturnType<typeof createSession>>) {
	for await (const _ of session.send([{ role: 'user', content: 'see the desktop' } as never])) {
		// drain into the mocked query boundary
	}
}

const computerUse = () => offered.find((t) => t.function.name === 'computer_use')

// In this order: the file is read once and stays read.
describe('the computer tool is read when a session first builds it', () => {
	it('is not read while screen control is off, with a provider that can return pictures', async () => {
		const session = await createSession()
		await send(session)

		expect(computerUse()).toBeUndefined()
		expect(tool.reads).toBe(0)
	})

	it('is read with screen control off when the provider cannot return pictures', async () => {
		const session = await createSession(withoutPictures)
		await send(session)

		expect(computerUse()).toBeUndefined()
		expect(session.toolNames()).toContain('computer_use')
		expect(tool.reads).toBe(1)
		expect(host.starts).toBe(0)
	})

	it('is said like any other screen control that could not be set up when it cannot be read', async () => {
		tool.broken = true
		on = true
		const session = await createSession()
		await send(session)
		tool.broken = false

		expect(computerUse()).toBeUndefined()
		expect(session.toolNames()).not.toContain('computer_use')
		expect(told).toContain('it could not start: ')
		expect(told).toContain('the computer tool could not be read')
	})

	it('offers the SDK’s own definition in the first request and sends the first call', async () => {
		on = true
		const session = await createSession()
		during = async (toolsets) => {
			const mounted = toolsets.flatMap((set) => set.tools()).find((t) => t.name === 'computer_use')
			await mounted
				?.execute(
					{ type: 'screenshot' } as never,
					{ abortSignal: new AbortController().signal } as never,
				)
				.catch(() => undefined)
		}
		await send(session)

		const { createComputerUseTool } = await import('@namzu/sdk')
		const { planComputerUseHost } = await import('@namzu/computer-use')
		const planned = createComputerUseTool(await planComputerUseHost())
		const own = new ToolManager({
			toolsets: [{ id: 'own', tools: () => [planned] } as unknown as Toolset],
			messages: () => [],
		}).toLLMTools()[0]?.function
		expect(computerUse()?.function.parameters).toEqual(own?.parameters)
		expect(computerUse()?.function.description.slice(0, 200)).toBe(own?.description?.slice(0, 200))
		expect(tool.reads).toBeGreaterThan(0)
		expect(host.starts).toBe(1)
		expect(host.calls.length).toBeGreaterThan(0)
	})
})
