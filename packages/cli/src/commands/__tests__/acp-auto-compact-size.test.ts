import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SessionEvent } from '@namzu/sdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { loadConfig } from '../../config/load.js'
import { autoCompactChoice } from '../../integrations/compaction/auto-compact-choice.js'
import type { AgentSession } from '../../tui/agent.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'

/** The host reports the window a conversation is summarised at, and keeps a pick for its model. */

const KEY = 'mock/a-model'

let root: string
let cwd: string
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'namzu-acp-size-'))
	cwd = join(root, 'project')
	mkdirSync(cwd)
	mkdirSync(join(root, 'state'))
	vi.stubEnv('NAMZU_HOME', join(root, 'state'))
	vi.stubEnv('NAMZU_AUTO_COMPACT_WINDOW', undefined)
})
afterEach(() => {
	vi.restoreAllMocks()
	vi.unstubAllEnvs()
	removeTempDir(root)
})

const config = () => join(root, 'state', 'config.yaml')

async function open(saved: { autoCompact?: boolean } = {}) {
	const summaries: (AbortSignal | undefined)[] = []
	let emit: (event: SessionEvent) => void = () => {}
	const send: AgentSession['send'] = async function* () {
		emit({
			type: 'token_usage_updated',
			sessionId: 'session-size',
			contextTokens: 101_000,
			contextWindowTokens: 1_000_000,
			contextMeasuredBy: 'provider',
			windowSource: 'provider',
		} as unknown as SessionEvent)
		yield { kind: 'done', stopReason: 'end_turn' }
	}
	const autoCompactReading: NonNullable<AgentSession['autoCompactReading']> = (at = {}) => {
		const modelKey = at.modelKey ?? KEY
		return {
			...autoCompactChoice({
				saved,
				byModel: loadConfig({ cwd }).autoCompactByModel,
				modelKey,
				modelWindow: at.modelWindow,
			}),
			modelKey,
		}
	}
	const deps = {
		probe: async () => ({
			preferences: {
				version: 3,
				providers: [{ id: 'mock', model: 'a-model' }],
				subagents: { active: [] },
			},
			detected: [],
		}),
		decideTrust: ({ cwd }: { cwd: string }) => ({ allowed: true, cwd }),
		resolveProjectContext: (value: unknown) => value,
		resolveSession: async (sessionId: string) => ({ sessionId }),
		createSession: async (
			_preferences: unknown,
			_detected: unknown,
			options: { onSessionEvent?: (event: SessionEvent) => void },
		) => {
			emit = (event) => options.onSessionEvent?.(event)
			return {
				hasProvider: true,
				errorHint: null,
				mcpFailed: [],
				send,
				close: async () => {},
				presenter: {
					presentCall: () => ({ kind: 'generic', label: 'Fixture' }),
					presentResult: () => ({ kind: 'generic', label: 'Fixture' }),
				},
				jobs: () => [],
				instructionFiles: [],
				mcpStatus: () => ({ connected: [], failed: [] }),
				autoCompactReading,
				compact: async (...given: Parameters<AgentSession['compact']>) => {
					summaries.push(given[3])
					return { messages: [{ role: 'user', content: 'the summary' }] }
				},
			}
		},
	} as unknown as AcpRuntimeDependencies
	const notices: Record<string, unknown>[] = []
	const observed: SessionEvent[] = []
	// The answer to a pick does not wait for the rings, so a test waits for the notice itself.
	let tell: () => void = () => {}
	const told = new Promise<void>((resolve) => {
		tell = resolve
	})
	const windows: [string, number][] = []
	const runtime = createCliAcpRuntime(
		{ config: {}, formatter: { name: 'text', print() {}, info() {}, error() {} } },
		deps,
		{
			announce: (method, params) => {
				if (method !== 'namzu/session/usage') return
				notices.push(params)
				tell()
			},
			observeWindow: (sessionId, tokens) => {
				windows.push([sessionId, tokens])
			},
			observeEvent: (_sessionId, event) => {
				observed.push(event)
			},
		},
	)
	await runtime.gateway.prompt({
		sessionId: 'session-size',
		cwd,
		prompt: 'hello',
		history: [],
		signal: new AbortController().signal,
		onEvent() {},
		ask: async () => ({ kind: 'approve' }),
		filesystem: undefined,
	})
	const report = () => runtime.contextUsage?.('session-size', 'summary')
	const set = (model: string, value: 'auto' | number, provider = 'mock') =>
		runtime.setAutoCompact?.('session-size', provider, model, value)
	return { runtime, report, set, notices, observed, told, windows, summaries }
}

it('offers the sizes and measures against the picked one from then on', async () => {
	const { report, set, notices, told, windows } = await open()
	expect(await report()).toMatchObject({
		windowTokens: 400_000,
		autoCompact: {
			enabled: true,
			bufferTokens: 33_000,
			thresholdTokens: 367_000,
			setting: {
				choice: 'auto',
				autoTokens: 400_000,
				sizes: [1_000_000, 500_000, 400_000, 300_000],
				provider: 'mock',
				model: 'a-model',
			},
		},
	})

	await set('a-model', 300_000)
	expect(loadConfig({ cwd }).autoCompactByModel).toEqual({ [KEY]: 300_000 })
	const picked = await report()
	expect(picked).toMatchObject({
		windowTokens: 300_000,
		windowSource: 'config',
		totalTokens: 101_000,
		percentage: 34,
		autoCompact: {
			bufferTokens: 33_000,
			thresholdTokens: 267_000,
			setting: { choice: 300_000, autoTokens: 400_000 },
		},
	})
	expect(picked?.categories.find((row) => row.id === 'free')?.tokens).toBe(166_000)
	await told
	expect(windows).toEqual([['session-size', 300_000]])
	expect(notices).toEqual([
		{
			sessionId: 'session-size',
			contextTokens: 101_000,
			contextWindowTokens: 300_000,
			contextMeasuredBy: 'provider',
		},
	])
})

it('tells the usage feed the picked window', async () => {
	writeFileSync(config(), `autoCompactByModel:\n  ${KEY}: 300000\n`)
	const { observed } = await open()
	expect(observed.at(-1)).toMatchObject({ contextWindowTokens: 300_000 })
})

it('writes nothing for a model the conversation no longer runs', async () => {
	const { set } = await open()
	await expect(set('another-model', 400_000)).rejects.toThrow('no longer runs that model')
	// The same name under another provider is another model.
	await expect(set('a-model', 400_000, 'other')).rejects.toThrow('no longer runs that model')
	expect(existsSync(config())).toBe(false)
})

it('writes only what it would offer now', async () => {
	const { set } = await open()
	await expect(set('a-model', 250_000)).rejects.toThrow('no summary size to pick')
	const off = await open({ autoCompact: false })
	await expect(off.set('a-model', 400_000)).rejects.toThrow('no summary size to pick')
	await expect(off.set('a-model', 'auto')).rejects.toThrow('no summary size to pick')
	expect(existsSync(config())).toBe(false)
})

it('says so and changes nothing when the pick cannot be written', async () => {
	writeFileSync(config(), 'autoCompactByModel: [\n')
	const { set, notices } = await open()
	await expect(set('a-model', 400_000)).rejects.toThrow()
	expect(readFileSync(config(), 'utf8')).toBe('autoCompactByModel: [\n')
	expect(notices).toEqual([])
})

it('offers nothing and keeps a small reserve with summarising off', async () => {
	const { report } = await open({ autoCompact: false })
	const off = await report()
	expect(off?.autoCompact).toEqual({ enabled: false, bufferTokens: 3_000 })
})

it('says the smaller size after a summary made by hand, before it answers', async () => {
	const { runtime, report, notices } = await open()
	await runtime.compactConversation?.({
		sessionId: 'session-size',
		cwd,
		signal: new AbortController().signal,
		history: [{ role: 'user', content: 'word '.repeat(40_000) }],
	} as unknown as Parameters<NonNullable<typeof runtime.compactConversation>>[0])
	const said = notices.at(-1) as { contextTokens: number; contextMeasuredBy: string }
	expect(said.contextMeasuredBy).toBe('estimate')
	expect(said.contextTokens).toBeLessThan(101_000)
	expect((await report())?.totalTokens).toBe(said.contextTokens)
})

it('gives a summary made by hand the request’s own stop signal', async () => {
	const { runtime, summaries } = await open()
	const stop = new AbortController()
	await runtime.compactConversation?.({
		sessionId: 'session-size',
		cwd,
		signal: stop.signal,
		history: [{ role: 'user', content: 'word' }],
	} as unknown as Parameters<NonNullable<typeof runtime.compactConversation>>[0])
	expect(summaries).toEqual([stop.signal])
})
