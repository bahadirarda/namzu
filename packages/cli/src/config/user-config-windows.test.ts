import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { mkdirSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Document } from 'yaml'

import { removeTempDir } from '../__fixtures__/temp-dir.js'
import { CredentialStoreError } from '../integrations/providers/credential-store.js'
import { explainFailure } from '../tui/plain-failure.js'
import {
	type UserConfigWriteIo,
	forgetProvenUserConfigFolders,
	holdsInlineSecret,
	writePrivateUserConfigWith,
} from './user-config.js'

const dirs: string[] = []
afterEach(() => {
	forgetProvenUserConfigFolders()
	for (const dir of dirs.splice(0)) removeTempDir(dir)
})
function home(): string {
	const dir = mkdtempSync(join(tmpdir(), 'namzu-user-config-win-'))
	dirs.push(dir)
	return dir
}
const doc = () => new Document({ computerUse: { enabled: true } })

/** The Windows write path on Linux: every machine step is replaceable, and nothing waits. */
function io(over: Partial<UserConfigWriteIo> = {}): UserConfigWriteIo & { pauses: number[] } {
	const pauses: number[] = []
	return {
		platform: () => 'win32',
		restrict: () => {},
		rename: renameSync,
		makeWritable: () => {},
		pause: (ms) => pauses.push(ms),
		...over,
		pauses,
	}
}
const errno = (code: string) => Object.assign(new Error(code), { code })
const leftovers = (dir: string) =>
	[
		...readdirSync(dir),
		...readdirSync(join(dir, 'secrets')).map((name) => `secrets/${name}`),
	].filter((name) => name.endsWith('.tmp'))

describe('the user config write on Windows', () => {
	it('writes when every step answers', () => {
		const dir = home()
		const file = join(dir, 'config.yaml')
		const seen: string[] = []
		writePrivateUserConfigWith(file, doc(), io({ restrict: (path) => void seen.push(path) }))
		expect(readFileSync(file, 'utf8')).toMatch(/enabled: true/)
		// The small secrets folder, never the home; then the finished temp, then the file in place.
		expect(seen[0]).toBe(join(dir, 'secrets'))
		expect(seen).not.toContain(dir)
		expect(seen).toHaveLength(3)
		expect(seen[2]).toBe(file)
	})

	it('asks again when Windows does not answer once, and writes', () => {
		const dir = home()
		const file = join(dir, 'config.yaml')
		let calls = 0
		const fake = io({
			restrict: () => {
				calls += 1
				if (calls === 1) throw new CredentialStoreError('icacls.exe timed out', { transient: true })
			},
		})
		writePrivateUserConfigWith(file, doc(), fake)
		expect(existsSync(file)).toBe(true)
		expect(fake.pauses).toEqual([100])
	})

	it('still saves when Windows never answers about the folder, and leaves nothing behind', () => {
		const dir = home()
		const file = join(dir, 'config.yaml')
		writeFileSync(file, 'keep: me\n')
		const fake = io({
			restrict: () => {
				throw new CredentialStoreError('could not read back the access-control list', {
					transient: true,
				})
			},
		})
		writePrivateUserConfigWith(file, doc(), fake)
		expect(readFileSync(file, 'utf8')).toMatch(/enabled: true/)
		expect(leftovers(dir)).toEqual([])
		expect(fake.pauses).toHaveLength(6)
	})

	it('saves when another account has access that cannot be removed, without asking twice', () => {
		const dir = home()
		const file = join(dir, 'config.yaml')
		const fake = io({
			restrict: () => {
				throw new CredentialStoreError('the folder grants Users (BU) access')
			},
		})
		writePrivateUserConfigWith(file, doc(), fake)
		expect(fake.pauses).toEqual([])
		expect(readFileSync(file, 'utf8')).toMatch(/enabled: true/)
	})

	it('does not ask Windows again about a folder it already refused, save after save', () => {
		const dir = home()
		const file = join(dir, 'config.yaml')
		let calls = 0
		const refuse = io({
			restrict: () => {
				calls += 1
				throw new CredentialStoreError('the folder grants Users (BU) access')
			},
		})
		writePrivateUserConfigWith(file, doc(), refuse)
		const first = calls
		writePrivateUserConfigWith(file, doc(), refuse)
		expect(first).toBe(1)
		expect(calls).toBe(first)
		expect(readFileSync(file, 'utf8')).toMatch(/enabled: true/)
	})

	it('stops asking Windows once a save has spent its time, and still saves', () => {
		vi.useFakeTimers()
		try {
			const dir = home()
			const file = join(dir, 'config.yaml')
			let calls = 0
			const slow = io({
				restrict: () => {
					calls += 1
					// Each answer took longer than the whole budget of a save.
					vi.setSystemTime(Date.now() + 7_000)
					throw new CredentialStoreError('icacls.exe timed out', { transient: true })
				},
			})
			writePrivateUserConfigWith(file, doc(), slow)
			expect(calls).toBe(1)
			expect(readFileSync(file, 'utf8')).toMatch(/enabled: true/)
		} finally {
			vi.useRealTimers()
		}
	})

	it('saves when the file itself cannot be made private', () => {
		const dir = home()
		const file = join(dir, 'config.yaml')
		let calls = 0
		const fake = io({
			restrict: () => {
				calls += 1
				if (calls >= 2) throw new CredentialStoreError('the file grants Everyone (WD) access')
			},
		})
		writePrivateUserConfigWith(file, doc(), fake)
		expect(readFileSync(file, 'utf8')).toMatch(/enabled: true/)
		expect(leftovers(dir)).toEqual([])
	})

	it('says so once when a file that holds a key could not be limited to the account', () => {
		const dir = home()
		const file = join(dir, 'config.yaml')
		const out: string[] = []
		const spy = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
			out.push(String(chunk))
			return true
		})
		try {
			const fake = io({
				restrict: () => {
					throw new CredentialStoreError('the folder grants Users (BU) access')
				},
			})
			const withKey = () =>
				new Document({ mcp: { servers: { a: { env: { API_KEY: 'sk-live' } } } } })
			writePrivateUserConfigWith(file, withKey(), fake)
			writePrivateUserConfigWith(file, withKey(), fake)
			writePrivateUserConfigWith(file, doc(), fake)
		} finally {
			spy.mockRestore()
		}
		expect(out).toHaveLength(1)
		expect(out[0]).toMatch(/holds a key/)
	})

	it('does not call a variable reference or a plain setting a key', () => {
		expect(holdsInlineSecret({ env: { API_KEY: '${OPENAI_KEY}' } })).toBe(false)
		expect(holdsInlineSecret({ computerUse: { enabled: true } })).toBe(false)
		expect(holdsInlineSecret({ env: { API_KEY: 'sk-live' } })).toBe(true)
	})

	it('waits out a file another program is holding, then replaces it', () => {
		const dir = home()
		const file = join(dir, 'config.yaml')
		writeFileSync(file, 'old: true\n')
		let held = 3
		const fake = io({
			rename: (from, to) => {
				if (held-- > 0) throw errno('EBUSY')
				renameSync(from, to)
			},
		})
		writePrivateUserConfigWith(file, doc(), fake)
		expect(readFileSync(file, 'utf8')).toMatch(/enabled: true/)
		expect(fake.pauses).toEqual([25, 50, 75])
	})

	it('says a program is holding the file when the hold never ends', () => {
		const dir = home()
		const file = join(dir, 'config.yaml')
		writeFileSync(file, 'old: true\n')
		const fake = io({
			rename: () => {
				throw errno('EBUSY')
			},
		})
		let thrown: unknown
		try {
			writePrivateUserConfigWith(file, doc(), fake)
		} catch (error) {
			thrown = error
		}
		expect(explainFailure(thrown, 'Could not save that setting.')).toMatch(
			/Another program is holding .*OneDrive/,
		)
		expect(readFileSync(file, 'utf8')).toBe('old: true\n')
		expect(leftovers(dir)).toEqual([])
	})

	it('clears a read-only mark on the old file once and then succeeds', () => {
		const dir = home()
		const file = join(dir, 'config.yaml')
		writeFileSync(file, 'old: true\n')
		let readOnly = true
		const cleared: string[] = []
		const fake = io({
			rename: (from, to) => {
				if (readOnly) throw errno('EPERM')
				renameSync(from, to)
			},
			makeWritable: (path) => {
				cleared.push(path)
				readOnly = false
			},
		})
		writePrivateUserConfigWith(file, doc(), fake)
		expect(cleared).toEqual([file])
		expect(readFileSync(file, 'utf8')).toMatch(/enabled: true/)
	})

	it('names a read-only or forbidden file when clearing the mark does not help', () => {
		const dir = home()
		const file = join(dir, 'config.yaml')
		writeFileSync(file, 'old: true\n')
		const fake = io({
			rename: () => {
				throw errno('EACCES')
			},
		})
		expect(() => writePrivateUserConfigWith(file, doc(), fake)).toThrow(
			/read-only or you are not allowed/,
		)
		expect(readFileSync(file, 'utf8')).toBe('old: true\n')
	})

	it('writes a path with spaces and Turkish letters, over a file that already exists', () => {
		const dir = join(home(), 'Ayşe Çelik ğüşıöç')
		const file = join(dir, 'config.yaml')
		writePrivateUserConfigWith(file, new Document({ a: 1 }), io())
		writePrivateUserConfigWith(file, new Document({ a: 2 }), io())
		expect(readFileSync(file, 'utf8')).toBe('a: 2\n')
	})

	it('starts no helper process on the second save into a folder it already proved', () => {
		const dir = home()
		const file = join(dir, 'config.yaml')
		let calls = 0
		const counting = io({
			restrict: () => {
				calls += 1
			},
		})
		writePrivateUserConfigWith(file, doc(), counting)
		expect(calls).toBe(3)
		for (let i = 0; i < 9; i += 1) writePrivateUserConfigWith(file, doc(), counting)
		expect(calls).toBe(3)
		expect(readFileSync(file, 'utf8')).toMatch(/enabled: true/)
	})

	it('proves a folder again when it was deleted and made again', () => {
		const dir = join(home(), 'inner')
		mkdirSync(dir)
		const file = join(dir, 'config.yaml')
		let calls = 0
		const counting = io({
			restrict: () => {
				calls += 1
			},
		})
		writePrivateUserConfigWith(file, doc(), counting)
		const first = calls
		rmSync(file)
		rmSync(dir, { recursive: true })
		writePrivateUserConfigWith(file, doc(), counting)
		expect(calls).toBe(first * 2)
	})
})
