/**
 * After the temporary file (proved private twice) is renamed over the store, the finished file is
 * proved once more on Windows. A try that fails for a reason that may pass is made again (the
 * waiting is injected, nothing sleeps); still unanswered, the new file is kept. Only a positive
 * finding removes it, and then the previous document is put back from the private folder. The
 * machine is the `WindowsAclIo` fake; what this cannot show is Windows itself.
 */

import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('node:os', async (importOriginal) => ({
	...(await importOriginal<typeof import('node:os')>()),
	platform: () => 'win32' as const,
}))

vi.mock('node:child_process', async (importOriginal) => {
	const actual = await importOriginal<typeof import('node:child_process')>()
	const fs = await import('node:fs')
	return {
		...actual,
		// The work folder is proved with the real code; this machine answers it as the owner alone.
		execFileSync: (file: string, args: readonly string[]) => {
			if (file.endsWith('whoami.exe')) return '"runner","S-1-5-21-123"\r\n'
			if (args[1] === '/save')
				fs.writeFileSync(String(args[2]), 'D:P(A;;FA;;;S-1-5-21-123)', 'utf16le')
			return ''
		},
	}
})

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import {
	CREDENTIAL_FINAL_PROOF_RETRY_MS,
	CredentialStoreError,
	type WindowsAclIo,
	restrictToOwnerWindowsWith,
	withCredentialStoreLock,
	writeCredentialBodyUnlocked,
} from './credential-store.js'

const OWN = 'S-1-5-21-123'
const OLD = '{"version":1,"old":true}\n'
const NEW = '{"version":1,"new":true}\n'

let dir: string
let path: string
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'namzu-final-proof-'))
	path = join(dir, 'credentials.json')
	mkdirSync(join(dir, 'secrets'))
})
afterEach(() => removeTempDir(dir))

/** A machine whose answer for the file holding the NEW document is chosen by the test. */
function machine(answer: (call: number) => 'ok' | 'unreadable' | 'foreign') {
	let calls = 0
	const waits: number[] = []
	const prove = (target: string) => {
		const io: WindowsAclIo = {
			sid: OWN,
			directory: false,
			identity: target,
			marker: { present: () => false, leave: () => {}, remove: () => {} },
			runIcacls: () => undefined,
			readSddl: () => {
				const isNew = readFileSync(target, 'utf8').includes('"new"')
				const verdict = isNew && target === path ? answer(++calls) : 'ok'
				if (verdict === 'unreadable') return null
				return `D:P(A;;FA;;;${OWN})${verdict === 'foreign' ? '(A;;FA;;;WD)' : ''}`
			},
		}
		restrictToOwnerWindowsWith(target, false, io)
	}
	return { prove, waits, wait: (ms: number) => void waits.push(ms), calls: () => calls }
}

const write = (m: ReturnType<typeof machine>) =>
	withCredentialStoreLock(path, () =>
		writeCredentialBodyUnlocked(NEW, path, false, { prove: m.prove, wait: m.wait }),
	)
const leftovers = () => readdirSync(join(dir, 'secrets')).filter((n) => /\.(tmp|prev)\./u.test(n))

describe('the final proof of a stored file on Windows', () => {
	it('tries again after a transient answer and keeps the new file when a later try passes', () => {
		writeFileSync(path, OLD)
		const m = machine((call) => (call < 3 ? 'unreadable' : 'ok'))
		write(m)
		expect(readFileSync(path, 'utf8')).toBe(NEW)
		expect(m.waits).toEqual(CREDENTIAL_FINAL_PROOF_RETRY_MS.slice(0, 2))
		expect(leftovers()).toEqual([])
	})

	it('keeps the new file, without an error, when every try stays transient', () => {
		writeFileSync(path, OLD)
		const m = machine(() => 'unreadable')
		expect(() => write(m)).not.toThrow()
		expect(readFileSync(path, 'utf8')).toBe(NEW)
		expect(m.waits).toEqual([...CREDENTIAL_FINAL_PROOF_RETRY_MS])
		expect(m.calls()).toBe(CREDENTIAL_FINAL_PROOF_RETRY_MS.length + 1)
		expect(leftovers()).toEqual([])
	})

	it('removes the new file on a foreign grant and puts the previous document back', () => {
		writeFileSync(path, OLD)
		const m = machine(() => 'foreign')
		let error: unknown
		try {
			write(m)
		} catch (e) {
			error = e
		}
		expect(error).toBeInstanceOf(CredentialStoreError)
		expect((error as CredentialStoreError).reason).toBe('foreign-grant')
		expect((error as Error).message).toContain('new sign-in was not kept')
		expect((error as Error).message).toContain('earlier sign-ins are intact')
		expect(readFileSync(path, 'utf8')).toBe(OLD)
		expect(m.waits).toEqual([])
		expect(leftovers()).toEqual([])
	})

	it('removes the new file when there was no previous file to restore', () => {
		const m = machine(() => 'foreign')
		expect(() => write(m)).toThrow(/no earlier file existed/u)
		expect(existsSync(path)).toBe(false)
		expect(leftovers()).toEqual([])
	})

	it('a leftover recovery copy is cleaned by the next lock holder', () => {
		const stale = join(dir, 'secrets', 'credentials.json.prev.123.0123456789ab')
		writeFileSync(stale, OLD)
		withCredentialStoreLock(path, () => undefined)
		expect(existsSync(stale)).toBe(false)
	})
})
