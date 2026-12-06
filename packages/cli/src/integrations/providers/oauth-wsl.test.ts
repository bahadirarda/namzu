import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const running = vi.hoisted(() => ({ value: true }))
vi.mock('./wsl-credentials.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('./wsl-credentials.js')>()
	return {
		...actual,
		wslDistroStillRunning: vi.fn(async () => running.value),
		wslDistroKnownStopped: vi.fn(() => !running.value),
	}
})

import { ensureFreshAnthropicCredential, readSubscriptionCredential } from './oauth.js'
import { noteWslPath } from './wsl-credentials.js'

const SCRATCH =
	process.env.NAMZU_TEST_SCRATCH ??
	'/tmp/claude-1000/-home-arda-workspaces--cogitave-cogitave-namzu/3e859242-1044-4aab-8160-912206d868ef/scratchpad/claude-signin/tmp'

function credentialFile(): string {
	mkdirSync(SCRATCH, { recursive: true })
	const dir = mkdtempSync(join(SCRATCH, 'oauth-wsl-'))
	const path = join(dir, '.credentials.json')
	writeFileSync(
		path,
		JSON.stringify({
			claudeAiOauth: { accessToken: 'fake-old', refreshToken: 'fake-refresh', expiresAt: 1 },
		}),
	)
	noteWslPath(path, 'Ubuntu')
	return path
}

afterEach(() => {
	running.value = true
	vi.unstubAllGlobals()
})

describe('a sign-in inside a WSL distribution that stopped', () => {
	it('is neither read nor refreshed, and the refresh grant is not spent', async () => {
		const path = credentialFile()
		running.value = false
		const fetchSpy = vi.fn()
		vi.stubGlobal('fetch', fetchSpy)
		expect(readSubscriptionCredential('claude-file', path)).toBeNull()
		const held = { accessToken: 'fake-old', refreshToken: 'fake-refresh', expiresAt: 1 }
		const result = await ensureFreshAnthropicCredential('fake-old', {
			...held,
			origin: 'claude-file',
			sourcePath: path,
		})
		expect(result.accessToken).toBe('fake-old')
		expect(fetchSpy).not.toHaveBeenCalled()
	})

	it('is read as usual while the distribution runs', () => {
		const path = credentialFile()
		expect(readSubscriptionCredential('claude-file', path)?.accessToken).toBe('fake-old')
	})
})
