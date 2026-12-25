import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SessionEvent } from '@namzu/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { gatherContext } from '../../integrations/sessions/context-gather.js'
import { decideHeadlessTrust } from '../../permissions/headless-trust.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'
import { buildContextReport, createContextTracker, readContextRequest } from '../desktop-context.js'
import { createDesktopHostExtensions } from '../desktop-host.js'

describe('the context request', () => {
	it('reads a session and an optional detail, and nothing else', () => {
		expect(readContextRequest({ sessionId: 's' })).toEqual({ sessionId: 's', detail: 'summary' })
		expect(readContextRequest({ sessionId: 's', detail: 'full' }).detail).toBe('full')
		for (const bad of [
			null,
			[],
			{},
			{ sessionId: '' },
			{ sessionId: 's', detail: 'all' },
			{ sessionId: 's', path: '/etc' },
		])
			expect(() => readContextRequest(bad)).toThrow('Invalid context request.')
	})
})

describe('where summarising starts', () => {
	const report = async (used: number, limits: Parameters<typeof buildContextReport>[0]['limits']) =>
		buildContextReport({
			sessionId: 's',
			detail: 'summary',
			figures: { tokens: used, windowTokens: 400_000, measuredBy: 'provider', version: 0 },
			limits,
			gathering: await gatherContext({
				context: { tokens: used, windowTokens: 400_000, measured: true },
				autoCompact: true,
				tools: [],
				messages: [],
				instructionFiles: [],
				mcpInstructions: [],
				skills: [],
				agents: [],
				displayPath: (path) => path,
				readText: async () => '',
			}),
		})

	it('keeps only the room a model with a small reply limit needs', async () => {
		const got = await report(100_000, { enabled: true, maxOutputTokens: 3_000 })
		expect(got.autoCompact).toMatchObject({ bufferTokens: 16_000, thresholdTokens: 384_000 })
	})

	it('leaves room around a fixed prompt that fills much of a small window', async () => {
		const got = buildContextReport({
			sessionId: 's',
			detail: 'summary',
			figures: { tokens: 32_000, windowTokens: 40_000, measuredBy: 'provider', version: 0 },
			limits: { enabled: true, maxOutputTokens: 3_000 },
			gathering: await gatherContext({
				context: { tokens: 32_000, windowTokens: 40_000, measured: true },
				autoCompact: true,
				tools: [{ name: 'read', tokens: 30_000 }],
				messages: [],
				instructionFiles: [],
				mcpInstructions: [],
				skills: [],
				agents: [],
				displayPath: (path) => path,
				readText: async () => '',
			}),
		})
		// The engine keeps half of what the prompt leaves for the conversation, not half the window.
		expect(got.autoCompact.thresholdTokens).toBe(35_000)
	})

	it('counts what is free from the whole conversation when the reserve is smaller', async () => {
		const got = await report(390_000, { enabled: true, percent: 100 })
		expect(got.categories.find((row) => row.id === 'messages')?.tokens).toBe(390_000)
		expect(got.categories.find((row) => row.id === 'free')?.tokens).toBe(10_000)
	})
})

describe('the figures kept from the engine', () => {
	const usage = (over: Record<string, unknown>) =>
		({
			type: 'token_usage_updated',
			contextTokens: 10,
			contextWindowTokens: 100,
			contextMeasuredBy: 'provider',
			windowSource: 'model-table',
			...over,
		}) as unknown as SessionEvent

	it('knows nothing before a window is reported, and ignores a report without one', () => {
		const tracker = createContextTracker()
		expect(tracker.figures('a')).toBeUndefined()
		tracker.observe('a', usage({ contextWindowTokens: undefined }))
		expect(tracker.figures('a')).toBeUndefined()
	})

	it('keeps the last size, who counted it and where the window came from', () => {
		const tracker = createContextTracker()
		tracker.observe('a', usage({}))
		expect(tracker.figures('a')).toMatchObject({
			tokens: 10,
			windowTokens: 100,
			measuredBy: 'provider',
			windowSource: 'model-table',
		})
	})

	it('marks sizes out of date after a shortening and clears it on the next count from the provider', () => {
		const tracker = createContextTracker()
		tracker.observe('a', usage({}))
		tracker.observe('a', {
			type: 'compaction_completed',
			tokensAfter: 4,
			contextWindowTokens: 100,
		} as unknown as SessionEvent)
		expect(tracker.figures('a')).toMatchObject({
			tokens: 4,
			measuredBy: 'estimate',
			sizeOutOfDate: true,
		})
		tracker.observe('a', usage({ contextTokens: 5, contextMeasuredBy: 'estimate' }))
		expect(tracker.figures('a')?.sizeOutOfDate).toBe(true)
		tracker.observe('a', usage({ contextTokens: 6 }))
		expect(tracker.figures('a')?.sizeOutOfDate).toBeUndefined()
	})

	it('moves its version when a turn or a shortening ends, so lists are read again', () => {
		const tracker = createContextTracker()
		tracker.observe('a', usage({}))
		const before = tracker.figures('a')?.version
		tracker.observe('a', { type: 'turn_completed' } as unknown as SessionEvent)
		expect(tracker.figures('a')?.version).toBe((before ?? 0) + 1)
	})

	it('forgets a conversation that closed', () => {
		const tracker = createContextTracker()
		tracker.observe('a', usage({}))
		tracker.forget('a')
		expect(tracker.figures('a')).toBeUndefined()
	})
})

describe('the host method', () => {
	let root: string
	let cwd: string
	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), 'namzu-desktop-context-'))
		cwd = join(root, 'project')
		mkdirSync(join(cwd, '.git'), { recursive: true })
		mkdirSync(join(root, 'state'))
		vi.stubEnv('NAMZU_HOME', join(root, 'state'))
	})
	afterEach(() => {
		vi.restoreAllMocks()
		vi.unstubAllEnvs()
		removeTempDir(root)
	})

	it('is offered and refuses a loose request', async () => {
		const owner = createCliAcpRuntime(
			{ config: {}, formatter: { name: 'text', print() {}, info() {}, error() {} } },
			{
				decideTrust: decideHeadlessTrust,
				resolveSession: async (sessionId: string) => ({ sessionId }),
			} as unknown as AcpRuntimeDependencies,
		)
		const host = createDesktopHostExtensions(owner, cwd)
		expect(Object.keys(host)).toContain('namzu/session/context')
		await expect(host['namzu/session/context']({ sessionId: 's', extra: 1 })).rejects.toThrow(
			'Invalid context request.',
		)
	})
})
