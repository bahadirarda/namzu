import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateSessionId } from '@namzu/sdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import type { AcpRuntimeDependencies } from '../acp.js'

/**
 * The engine the desktop app runs is loaded without the computer use package: a hundred files no
 * start has a use for. A live screen being opened reads it, so the first live input finds it.
 */

const offer =
	'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n'
const hotkey = () => ({
	kind: 'hotkey',
	name: 'spotlight',
	modifiers: [],
	expiresAt: Date.now() + 4_000,
	exclude: [],
})

let root: string
beforeEach(() => {
	vi.resetModules()
	root = mkdtempSync(join(tmpdir(), 'namzu-acp-first-use-'))
	mkdirSync(join(root, 'state'))
	vi.stubEnv('NAMZU_HOME', join(root, 'state'))
	vi.doMock('../../integrations/decision/realtime-screen.js', async (original) => ({
		...(await original<object>()),
		signalScreenSession: async () => ({ id: 'connection', sdp: 'answer' }),
	}))
	vi.doMock('../../integrations/providers/codex-current.js', async (original) => ({
		...(await original<object>()),
		readCurrentCodexCredential: async () => ({ accountId: 'account', accessToken: 'fixture' }),
	}))
	vi.doMock('../../integrations/providers/harness-credentials.js', async (original) => ({
		...(await original<object>()),
		codexPlanType: () => 'plus',
	}))
})
afterEach(() => {
	for (const name of [
		'@namzu/computer-use',
		'../../integrations/decision/realtime-screen.js',
		'../../integrations/providers/codex-current.js',
		'../../integrations/providers/harness-credentials.js',
	])
		vi.doUnmock(name)
	vi.unstubAllEnvs()
	vi.resetModules()
	removeTempDir(root)
})

/** The engine with a conversation under Full access, and the live screen not opened yet. */
async function engine(liveInput: (input: unknown) => Promise<unknown>) {
	const { createCliAcpRuntime } = await import('../acp.js')
	const id = generateSessionId()
	const runtime = createCliAcpRuntime(
		{ config: {}, formatter: { name: 'text', print() {}, info() {}, error() {} } },
		{
			probe: async () => ({
				preferences: { version: 3, providers: [{ id: 'mock' }], subagents: { active: [] } },
				detected: [{ entry: { id: 'codex' }, codex: { accountId: 'account' } }],
			}),
			decideTrust: ({ cwd }: { cwd: string }) => ({ allowed: true, cwd }),
			resolveProjectContext: (value: unknown) => value,
			resolveSession: async (sessionId: string) => ({ sessionId }),
			createSession: async () => ({
				hasProvider: true,
				errorHint: null,
				mcpFailed: [],
				liveInput,
				close: async () => {},
				jobs: () => [],
			}),
		} as unknown as AcpRuntimeDependencies,
		{ computerUse: true },
	)
	await runtime.computerSession?.(id, 'open', true)
	return {
		runtime,
		open: () => runtime.computerScreenVoice?.(id, offer),
		press: (input: unknown) => runtime.computerLiveInput?.(id, 'connection', input, root),
	}
}

it('reads the computer use package as a live screen opens, and its first input goes out', async () => {
	let loads = 0
	vi.doMock('@namzu/computer-use', async (original) => {
		loads++
		return await original<object>()
	})
	const sent: unknown[] = []
	const { runtime, open, press } = await engine(async (input) => {
		sent.push(input)
		return { status: 'sent' }
	})
	try {
		expect(loads).toBe(0)
		await open()
		await expect(press(hotkey())).resolves.toEqual({ status: 'sent' })
		expect(loads).toBe(1)
		expect(sent).toEqual([expect.objectContaining({ kind: 'hotkey', name: 'spotlight' })])
		// The package's own bounds still decide.
		await expect(press({ ...hotkey(), name: 'sleep' })).rejects.toThrow('Invalid or expired')
	} finally {
		await runtime.close()
	}
})

it('says of an input that it did not go out when the package cannot be read', async () => {
	vi.doMock('@namzu/computer-use', () => {
		throw new Error('the package is damaged')
	})
	const liveInput = vi.fn(async () => ({ status: 'sent' }))
	const { runtime, open, press } = await engine(liveInput)
	try {
		await expect(open()).resolves.toMatchObject({ id: 'connection' })
		await expect(press(hotkey())).rejects.toMatchObject({ data: { notSent: true } })
		expect(liveInput).not.toHaveBeenCalled()
	} finally {
		await runtime.close()
	}
})
