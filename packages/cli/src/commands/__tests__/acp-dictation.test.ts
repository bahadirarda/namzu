import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { LLMProvider, StreamChunk } from '@namzu/sdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import type { DetectedProvider, Preferences } from '../../integrations/providers/index.js'
import { PROVIDER_REGISTRY } from '../../integrations/providers/registry.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'
import { DICTATION_CLEANUP_METHOD, createDesktopHostExtensions } from '../desktop-host.js'

const context = {
	config: { smallModel: 'tiny' },
	formatter: {
		name: 'text' as const,
		print: () => {},
		info: () => {},
		error: () => {},
	},
}
const signedIn: DetectedProvider = {
	entry: PROVIDER_REGISTRY['anthropic'],
	apiKey: 'SYNTHETIC_KEY_VALUE',
	source: { kind: 'env', envName: 'SYNTHETIC_KEY' },
	alternatives: [],
}
const saved: Preferences = {
	version: 3,
	providers: [{ id: 'anthropic', model: 'claude-sonnet-5' }],
	subagents: { active: [] },
}

let home: string
beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-acp-dictation-'))
	vi.stubEnv('NAMZU_HOME', home)
})
afterEach(() => {
	vi.unstubAllEnvs()
	removeTempDir(home)
})

function runtime(detected: readonly DetectedProvider[]) {
	const models: string[] = []
	const hostProvider = vi.fn(async (_id: string, model: string) => {
		models.push(model)
		return {
			id: 'anthropic',
			name: 'Claude',
			async *chatStream(): AsyncIterable<StreamChunk> {
				yield { id: 'r', delta: { content: 'Tidied.' } } as StreamChunk
				yield { id: 'r', delta: {}, finishReason: 'stop' } as StreamChunk
			},
		} as unknown as LLMProvider
	})
	const made = createCliAcpRuntime(context, {
		probe: async () => ({
			preferences: detected.length ? saved : null,
			detected,
			needsRepickReason: null,
			credentialGap: null,
		}),
		probeRetryDelaysMs: [0, 0],
		hostProvider,
		resolveProjectContext: (ctx: unknown) => ctx,
		decideTrust: ({ cwd }: { cwd: string }) => ({ allowed: true, cwd }),
	} as unknown as AcpRuntimeDependencies)
	return { made, hostProvider, models }
}

it('tidies on the service a new conversation opens on, with the small model', async () => {
	const { made, hostProvider, models } = runtime([signedIn])
	const signal = new AbortController().signal
	expect(await made.cleanDictation?.('uh tidied', [], signal)).toBe('Tidied.')
	expect(await made.cleanDictation?.('again', ['Namzu'], signal)).toBe('Tidied.')
	expect(hostProvider.mock.calls[0]?.[0]).toBe('anthropic')
	expect(models).toEqual(['tiny', 'tiny'])
})

it('answers nothing with no service signed in', async () => {
	const { made, hostProvider } = runtime([])
	expect(await made.cleanDictation?.('words', [], new AbortController().signal)).toBeUndefined()
	expect(hostProvider).not.toHaveBeenCalled()
})

it('takes a text and its words to spell, and nothing longer than the application sends', async () => {
	const cleanDictation = vi.fn(async (text: string, _words: readonly string[]) =>
		text === 'fails' ? undefined : 'Tidied.',
	)
	const host = createDesktopHostExtensions({ cleanDictation } as never, home)
	const ask = (params: unknown) => host[DICTATION_CLEANUP_METHOD]?.(params as never)
	expect(await ask({ text: 'words' })).toEqual({ text: 'Tidied.' })
	expect(await ask({ text: 'fails' })).toEqual({ text: null })
	expect(await ask({ text: 'words', words: ['Namzu'] })).toEqual({ text: 'Tidied.' })
	expect(cleanDictation.mock.calls.map((call) => call[1])).toEqual([[], [], ['Namzu']])
	for (const params of [
		{},
		{ text: '  ' },
		{ text: 4 },
		{ text: 'a', more: true },
		{ text: 'a', words: 'Namzu' },
		{ text: 'a', words: [''] },
		{ text: 'a', words: ['a'.repeat(61)] },
		{ text: 'a', words: Array.from({ length: 201 }, () => 'a') },
		{ text: 'a'.repeat(5_121) },
	])
		await expect(ask(params)).rejects.toThrow('Invalid dictation clean-up request.')
	expect(cleanDictation).toHaveBeenCalledTimes(3)
	expect(createDesktopHostExtensions({} as never, home)[DICTATION_CLEANUP_METHOD]).toBeUndefined()
})
