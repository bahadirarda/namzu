/** On Windows a state folder is proved private once per process, and again when it is another folder. */

import { mkdirSync, mkdtempSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

const windows = vi.hoisted(() => ({
	whoami: 0,
	grants: [] as string[],
	saves: 0,
	/** The folders whose list the grant has set, by their device and file number. */
	protected: new Set<string>(),
	/** What happens during the next grant, after the folder's own list is set. */
	duringGrant: undefined as ((path: string) => void) | undefined,
	/** icacls does not answer a read within its limit. */
	readHangs: false,
}))

vi.mock('node:os', async (importOriginal) => ({
	...(await importOriginal<typeof import('node:os')>()),
	platform: () => 'win32' as const,
}))

vi.mock('node:child_process', async (importOriginal) => {
	const actual = await importOriginal<typeof import('node:child_process')>()
	return {
		...actual,
		execFileSync: (file: string, args: readonly string[]) => {
			if (file.endsWith('whoami.exe')) {
				windows.whoami += 1
				return '"runner","S-1-5-21-123"\r\n'
			}
			if (!file.endsWith('icacls.exe')) throw new Error(`unexpected executable: ${file}`)
			const stat = statSync(String(args[0]), { bigint: true })
			const folder = `${stat.dev}:${stat.ino}:${stat.birthtimeNs}`
			if (args[1] === '/save') {
				windows.saves += 1
				if (windows.readHangs) throw Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' })
				// As Windows answers: what the parent hands down until the folder is given its own list.
				const list = windows.protected.has(folder)
					? 'D:PAI(A;OICI;FA;;;S-1-5-21-123)'
					: 'D:AI(A;OICIID;FA;;;S-1-5-21-123)(A;OICIID;FA;;;BU)'
				writeFileSync(String(args[2]), list, 'utf16le')
				return ''
			}
			windows.grants.push(String(args[0]))
			// Windows sets the folder's own list first and carries it down after that.
			windows.protected.add(folder)
			const during = windows.duringGrant
			windows.duringGrant = undefined
			during?.(String(args[0]))
			return ''
		},
	}
})

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { cliPalStore } from '../../pals/store.js'
import { restrictToOwner } from '../providers/credential-store.js'
import { ensurePrivateStateDirectory } from './private-directory.js'

const roots: string[] = []
afterEach(() => {
	windows.whoami = 0
	windows.saves = 0
	windows.grants.length = 0
	windows.protected.clear()
	windows.duringGrant = undefined
	windows.readHangs = false
	for (const root of roots.splice(0)) removeTempDir(root)
})
const root = () => {
	const path = mkdtempSync(join(tmpdir(), 'namzu-proof-once-'))
	roots.push(path)
	return path
}

it('proves a state folder private once, not at every open', () => {
	const state = root()
	const first = ensurePrivateStateDirectory(state, 'projects')
	expect(windows.grants).toHaveLength(1)
	const spawned = windows.whoami + windows.grants.length + windows.saves
	for (let open = 0; open < 5; open += 1)
		expect(ensurePrivateStateDirectory(state, 'projects')).toBe(first)
	// Five more opens started nothing.
	expect(windows.whoami + windows.grants.length + windows.saves).toBe(spawned)
})

it('proves a folder again when the same path now names a different folder', () => {
	const state = root()
	const path = ensurePrivateStateDirectory(state, 'projects')
	expect(windows.grants).toHaveLength(1)
	// Kept aside, so the new folder cannot be given the old one's file number.
	renameSync(path, `${path}-old`)
	mkdirSync(path)
	ensurePrivateStateDirectory(state, 'projects')
	expect(windows.grants).toHaveLength(2)
})

it('asks who the account is once per process', () => {
	const state = root()
	ensurePrivateStateDirectory(state, 'projects')
	ensurePrivateStateDirectory(state, 'other')
	ensurePrivateStateDirectory(join(state, 'other'), 'nested')
	expect(windows.grants).toHaveLength(3)
	expect(windows.whoami).toBeLessThanOrEqual(1)
})

it('never skips the proof for a credential directory, and writes it only once', () => {
	const state = root()
	const directory = join(state, 'credentials')
	mkdirSync(directory)
	restrictToOwner(directory)
	const saves = windows.saves
	restrictToOwner(directory)
	restrictToOwner(directory)
	// Each later call reads the folder's list again; none of them has anything to write.
	expect(windows.saves).toBe(saves + 2)
	expect(windows.grants).toEqual([directory])
})

it('reads, and does not write, a folder an earlier engine left private', async () => {
	const state = root()
	ensurePrivateStateDirectory(state, 'projects')
	windows.grants.length = 0
	windows.saves = 0
	// Another engine: nothing this process remembers is there.
	vi.resetModules()
	const later = await import('./private-directory.js')
	later.ensurePrivateStateDirectory(state, 'projects')
	expect(windows.grants).toEqual([])
	expect(windows.saves).toBe(1)
})

/** A folder that was there before, with a file in it and no list of its own yet. */
const unprotected = () => {
	const state = root()
	const path = join(state, 'projects')
	mkdirSync(path)
	writeFileSync(join(path, 'kept.jsonl'), '')
	return { state, path }
}

const cutShort = () => {
	windows.duringGrant = () => {
		throw Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' })
	}
}

it('writes a folder again, in any engine, after its protection was cut short', async () => {
	const { state, path } = unprotected()
	cutShort()
	expect(() => ensurePrivateStateDirectory(state, 'projects')).toThrow(/icacls/)
	// The folder's own list reads as private now; the files inside were not reached.
	vi.resetModules()
	const later = await import('./private-directory.js')
	later.ensurePrivateStateDirectory(state, 'projects')
	expect(windows.grants).toHaveLength(2)
	expect(readdirSync(path)).toEqual(['kept.jsonl'])
	// Proved now, so the next engine only reads.
	vi.resetModules()
	const third = await import('./private-directory.js')
	third.ensurePrivateStateDirectory(state, 'projects')
	expect(windows.grants).toHaveLength(2)
})

it('writes too while another engine is still carrying the list down', () => {
	const { state, path } = unprotected()
	windows.duringGrant = () => {
		restrictToOwner(path)
	}
	ensurePrivateStateDirectory(state, 'projects')
	expect(windows.grants).toHaveLength(2)
	expect(readdirSync(path)).toEqual(['kept.jsonl'])
})

it('writes a folder it has just made without reading it first', () => {
	const state = root()
	ensurePrivateStateDirectory(state, 'projects')
	expect(windows.grants).toHaveLength(1)
	// The one read is the proof of what was written.
	expect(windows.saves).toBe(1)
})

it('reads first a folder that was already there', () => {
	const { state } = unprotected()
	ensurePrivateStateDirectory(state, 'projects')
	expect(windows.grants).toHaveLength(1)
	expect(windows.saves).toBe(2)
})

it('writes each folder a new Pal gets without reading it first', () => {
	const home = join(root(), 'home')
	const pals = cliPalStore(home)
	windows.grants.length = 0
	windows.saves = 0
	pals.create({ name: 'Research' })
	// Its workspace, its own folder and the folder of its revisions.
	expect(windows.grants).toHaveLength(3)
	expect(windows.saves).toBe(3)
})

it('does not go on to write when icacls does not answer the read', () => {
	const { state } = unprotected()
	windows.readHangs = true
	let refusal: unknown
	try {
		ensurePrivateStateDirectory(state, 'projects')
	} catch (error) {
		refusal = error
	}
	expect(refusal).toMatchObject({ transient: true, reason: 'acl-timeout' })
	expect(windows.saves).toBe(1)
	expect(windows.grants).toEqual([])
})
