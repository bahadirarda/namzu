import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { removeTempDir } from '../../../__fixtures__/temp-dir.js'

// A read of the credential file that fails for a moment (another process holds it, a rename is in
// flight) must not read as "no sign-in". `failures` is how many reads of that file fail first.
const control = vi.hoisted(() => ({ failures: 0, code: 'EBUSY', reads: 0 }))
vi.mock('node:fs', async (importOriginal) => {
	const real = await importOriginal<typeof import('node:fs')>()
	return {
		...real,
		readFileSync: ((path: unknown, ...rest: unknown[]) => {
			if (typeof path === 'string' && path.endsWith('credentials.json')) {
				control.reads += 1
				if (control.failures > 0) {
					control.failures -= 1
					throw Object.assign(new Error(control.code), { code: control.code })
				}
			}
			return (real.readFileSync as (...args: unknown[]) => unknown)(path, ...rest)
		}) as typeof real.readFileSync,
	}
})

const {
	inspectStoredSubscriptionCredential,
	readStoredSubscriptionCredential,
	writeStoredSubscriptionCredential,
} = await import('../credential-store.js')

let home: string
beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-cred-transient-'))
	control.failures = 0
	control.code = 'EBUSY'
	control.reads = 0
	writeStoredSubscriptionCredential({ accessToken: 'synthetic-access', refreshToken: 'r' }, home)
})
afterEach(() => removeTempDir(home))

it('reads the stored sign-in after a busy file frees up', () => {
	control.failures = 2
	expect(readStoredSubscriptionCredential(home)?.accessToken).toBe('synthetic-access')
	expect(inspectStoredSubscriptionCredential(home)).toBe('usable')
})

it('reports a file that stays unreadable as unreadable, not as absent', () => {
	control.failures = 99
	expect(readStoredSubscriptionCredential(home)).toBeNull()
	control.failures = 99
	expect(inspectStoredSubscriptionCredential(home)).toBe('unreadable')
})

it('reports a missing file as absent without waiting', () => {
	control.failures = 99
	control.code = 'ENOENT'
	expect(inspectStoredSubscriptionCredential(home)).toBe('absent')
	// One read per store consulted; an absent file is never read again.
	expect(control.reads).toBeLessThan(3)
})
