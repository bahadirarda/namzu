import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { ProviderError } from '@namzu/sdk'
import type { LLMProvider } from '@namzu/sdk'
import { beforeEach, describe, expect, it } from 'vitest'
import {
	adoptedClaudeSession,
	rankClaudeSessions,
	resetAdoptedClaudeSession,
	withClaudeSessionFailover,
} from './claude-session-pick.js'
import { discoverProviders, findDetected } from './discover.js'
import { claudeCredentialsPath } from './harness-credentials.js'

const HOUR = 3_600_000

function scratch(): { linux: string; windows: string } {
	return {
		linux: mkdtempSync(join(tmpdir(), 'namzu-pick-linux-')),
		windows: mkdtempSync(join(tmpdir(), 'namzu-pick-win-')),
	}
}

function write(home: string, token: string, expiresAt: number): string {
	const path = claudeCredentialsPath(home, {})
	mkdirSync(dirname(path), { recursive: true })
	writeFileSync(
		path,
		JSON.stringify({
			claudeAiOauth: { accessToken: token, refreshToken: `${token}-r`, expiresAt },
		}),
		{ mode: 0o600 },
	)
	return path
}

async function detect(linux: string, windows: string) {
	const list = await discoverProviders({
		home: linux,
		windowsHome: windows,
		env: {},
		skipProbes: true,
		skipKeychain: true,
		skipStored: true,
	})
	return findDetected(list, 'anthropic')
}

describe('choosing among Claude Code sessions', () => {
	it('prefers the valid WSL session over an expired Windows one', async () => {
		const { linux, windows } = scratch()
		write(windows, 'win-old', Date.now() - HOUR)
		const wslPath = write(linux, 'wsl-live', Date.now() + HOUR)
		const found = await detect(linux, windows)
		expect(found?.apiKey).toBe('wsl-live')
		expect(found?.sessionPick?.reason).toBe('newest valid session')
		expect(found?.sessionPick?.chosen).toBe(wslPath)
		expect(found?.sessionPick?.sessions).toHaveLength(2)
	})

	it('takes the later expiry when both are valid, whichever home it is in', async () => {
		const { linux, windows } = scratch()
		write(linux, 'wsl-short', Date.now() + HOUR)
		write(windows, 'win-long', Date.now() + 5 * HOUR)
		expect((await detect(linux, windows))?.apiKey).toBe('win-long')
	})

	it('falls back to the most recently lapsed one when none is unexpired', async () => {
		const { linux, windows } = scratch()
		write(linux, 'wsl-newer', Date.now() - HOUR)
		write(windows, 'win-older', Date.now() - 9 * HOUR)
		const found = await detect(linux, windows)
		expect(found?.apiKey).toBe('wsl-newer')
		expect(found?.sessionPick?.reason).toBe('newest session (none unexpired)')
	})

	it('says "only session found" for a single session', () => {
		const ranked = rankClaudeSessions([{ label: 'a', credential: { accessToken: 'x' } }])
		expect(ranked?.reason).toBe('only session found')
	})
})

function fakeProvider(
	name: string,
	behaviour: () => AsyncIterable<unknown>,
): LLMProvider & { calls: number } {
	const provider = {
		id: name,
		name,
		calls: 0,
		chatStream() {
			provider.calls += 1
			return behaviour()
		},
	}
	return provider as unknown as LLMProvider & { calls: number }
}

const refused = (): AsyncIterable<unknown> => ({
	// biome-ignore lint/correctness/useYield: a stream that fails before output
	async *[Symbol.asyncIterator]() {
		throw new ProviderError({ code: 'auth', status: 403, message: 'refused' })
	},
})
const works = (): AsyncIterable<unknown> => ({
	async *[Symbol.asyncIterator]() {
		yield { type: 'text', text: 'hi' }
	},
})

async function drain(provider: LLMProvider): Promise<unknown[]> {
	const out: unknown[] = []
	for await (const chunk of provider.chatStream({} as never)) out.push(chunk)
	return out
}

describe('a refused session', () => {
	beforeEach(() => resetAdoptedClaudeSession())

	it('retries once with the other session and keeps it afterwards', async () => {
		const primary = fakeProvider('a', refused)
		const other = fakeProvider('b', works)
		const wrapped = withClaudeSessionFailover(primary, '/a', [{ label: '/b', build: () => other }])
		expect(await drain(wrapped)).toHaveLength(1)
		expect(adoptedClaudeSession()).toBe('/b')
		const primaryCalls = primary.calls
		await drain(wrapped)
		expect(primary.calls).toBe(primaryCalls)
		expect(other.calls).toBe(2)
	})

	it('names both sessions, paths only, when both are refused', async () => {
		const primary = fakeProvider('a', refused)
		const other = fakeProvider('b', refused)
		const wrapped = withClaudeSessionFailover(primary, '/a', [{ label: '/b', build: () => other }])
		await expect(drain(wrapped)).rejects.toMatchObject({
			status: 403,
			message: expect.stringContaining('Claude sessions tried: /a, /b.'),
		})
	})

	it('does not retry a failure that is not an auth refusal', async () => {
		const primary = fakeProvider('a', () => ({
			// biome-ignore lint/correctness/useYield: a stream that fails before output
			async *[Symbol.asyncIterator]() {
				throw new ProviderError({ code: 'server_error', status: 500, message: 'boom' })
			},
		}))
		const other = fakeProvider('b', works)
		const wrapped = withClaudeSessionFailover(primary, '/a', [{ label: '/b', build: () => other }])
		await expect(drain(wrapped)).rejects.toMatchObject({ status: 500 })
		expect(other.calls).toBe(0)
	})
})
