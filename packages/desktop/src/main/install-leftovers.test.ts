import { describe, expect, it } from 'vitest'
import {
	installLeftoverPaths,
	installerRolledBack,
	readInstallerLogTail,
	removeInstallLeftovers,
	stagedLeftoverPaths,
} from './install-leftovers.js'

const exe = 'C:\\Users\\Ada\\AppData\\Local\\Programs\\Namzu\\Namzu.exe'
const base = { execPath: exe, platform: 'win32' as const, packaged: true }
const marker = 'C:\\Users\\Ada\\AppData\\Local\\Programs\\Namzu\\Uninstall Namzu.exe'

function fakeIo(present: string[], locked: string[] = []) {
	const files = new Set(present)
	const removedPaths: string[] = []
	return {
		removedPaths,
		io: {
			exists: (path: string) => files.has(path),
			remove: (path: string) => {
				removedPaths.push(path)
				if (!locked.includes(path)) files.delete(path)
			},
		},
	}
}

describe('installLeftoverPaths', () => {
	it('names only exact siblings of the install folder', () => {
		expect(installLeftoverPaths(base)).toEqual([
			'C:\\Users\\Ada\\AppData\\Local\\Programs\\Namzu.old',
			'C:\\Users\\Ada\\AppData\\Local\\Programs\\Namzu.failed',
			'C:\\Users\\Ada\\AppData\\Local\\Programs\\Namzu.staging',
		])
	})

	it('names nothing outside a per-user Programs install, on other systems, or in a development run', () => {
		expect(installLeftoverPaths({ ...base, execPath: 'C:\\Tools\\Namzu\\Namzu.exe' })).toEqual([])
		expect(installLeftoverPaths({ ...base, platform: 'linux' })).toEqual([])
		expect(installLeftoverPaths({ ...base, packaged: false })).toEqual([])
		expect(installLeftoverPaths({ ...base, execPath: 'Namzu.exe' })).toEqual([])
	})

	it('keeps a folder name with a space and Turkish letters', () => {
		const paths = installLeftoverPaths({
			...base,
			execPath: 'C:\\Users\\Test Kullanıcı\\AppData\\Local\\Programs\\Namzu\\Namzu.exe',
		})
		expect(paths[0]).toBe('C:\\Users\\Test Kullanıcı\\AppData\\Local\\Programs\\Namzu.old')
	})
})

describe('removeInstallLeftovers', () => {
	it('removes the old folder and never the install folder itself', () => {
		const { io, removedPaths } = fakeIo([
			'C:\\Users\\Ada\\AppData\\Local\\Programs\\Namzu',
			marker,
			'C:\\Users\\Ada\\AppData\\Local\\Programs\\Namzu.old',
		])
		const result = removeInstallLeftovers(base, io)
		expect(result.removed).toEqual(['C:\\Users\\Ada\\AppData\\Local\\Programs\\Namzu.old'])
		expect(removedPaths).toEqual(['C:\\Users\\Ada\\AppData\\Local\\Programs\\Namzu.old'])
	})

	it('keeps .old while the running copy lacks the uninstaller the installer writes last', () => {
		const old = 'C:\\Users\\Ada\\AppData\\Local\\Programs\\Namzu.old'
		const { io, removedPaths } = fakeIo([old])
		expect(removeInstallLeftovers(base, io)).toEqual({ removed: [], failed: [] })
		expect(removedPaths).toEqual([])
	})

	it('does nothing when there is nothing left over or the install is not a Programs install', () => {
		const none = fakeIo([])
		expect(removeInstallLeftovers(base, none.io)).toEqual({ removed: [], failed: [] })
		const other = fakeIo(['C:\\Tools\\Namzu.old'])
		removeInstallLeftovers({ ...base, execPath: 'C:\\Tools\\Namzu\\Namzu.exe' }, other.io)
		expect(other.removedPaths).toEqual([])
	})

	it('survives a folder that stays locked', () => {
		const old = 'C:\\Users\\Ada\\AppData\\Local\\Programs\\Namzu.old'
		const { io } = fakeIo([old, marker], [old])
		expect(removeInstallLeftovers(base, io)).toEqual({ removed: [], failed: [old] })
		const throwing = {
			exists: () => true,
			remove: () => {
				throw new Error('EBUSY')
			},
		}
		expect(removeInstallLeftovers(base, throwing).failed).toHaveLength(3)
	})
})

describe('installer log', () => {
	it('reads the last lines and ignores blank ones', () => {
		const text = 'a\r\nb\r\n\r\nc\r\nd\r\n'
		expect(readInstallerLogTail('dir', 2, () => text)).toBe('c\nd')
	})

	it('answers undefined for a missing or empty log', () => {
		expect(
			readInstallerLogTail('dir', 5, () => {
				throw new Error('ENOENT')
			}),
		).toBeUndefined()
		expect(readInstallerLogTail('dir', 5, () => '\n')).toBeUndefined()
	})

	it('recognises a rolled back update', () => {
		expect(
			installerRolledBack('x\ninstaller 0.8.30: rolled back: the previous copy is in place again'),
		).toBe(true)
		expect(installerRolledBack('installer 0.8.30: the new copy is complete')).toBe(false)
		expect(installerRolledBack('ShipIt[1:2] Installation error: Error Domain=x')).toBe(true)
		expect(installerRolledBack('ShipIt[1:2] Too many attempts to install, aborting update')).toBe(
			true,
		)
		expect(installerRolledBack('ShipIt[1:2] Installation completed successfully')).toBe(false)
		expect(installerRolledBack(undefined)).toBe(false)
	})
})

describe('staged copies left beside the install folder', () => {
	const programs = 'C:\\Users\\Ada\\AppData\\Local\\Programs'
	const list = (names: string[]) => (dir: string) => {
		expect(dir).toBe(programs)
		return names
	}

	it('removes staged copies of the running version or older, and keeps a newer pending one', () => {
		const { io, removedPaths } = fakeIo([
			`${programs}\\Namzu.update-1.0.0`,
			`${programs}\\Namzu.update-0.9.0`,
			`${programs}\\Namzu.update-1.1.0`,
		])
		const result = removeInstallLeftovers(
			{ ...base, runningVersion: '1.0.0' },
			{
				...io,
				list: list(['Namzu', 'Namzu.update-1.0.0', 'Namzu.update-0.9.0', 'Namzu.update-1.1.0']),
			},
		)
		expect(result.removed.sort()).toEqual([
			`${programs}\\Namzu.update-0.9.0`,
			`${programs}\\Namzu.update-1.0.0`,
		])
		expect(removedPaths).not.toContain(`${programs}\\Namzu.update-1.1.0`)
	})

	it('never touches a folder whose name is not exactly the install folder plus .update-<version>', () => {
		const { io, removedPaths } = fakeIo([])
		removeInstallLeftovers(
			{ ...base, runningVersion: '9.9.9' },
			{
				...io,
				list: list([
					'Namzu',
					'Namzu2.update-1.0.0',
					'Other.update-1.0.0',
					'Namzu.update-..',
					'Namzu.update-1.0.0\\x',
					'Namzu.update-',
				]),
			},
		)
		expect(removedPaths).toEqual([])
	})

	it('names nothing outside an installed copy, without a running version, or when the folder cannot be listed', () => {
		const io = {
			list: () => {
				throw new Error('locked')
			},
		}
		expect(stagedLeftoverPaths({ ...base, runningVersion: '1.0.0' }, io)).toEqual([])
		expect(stagedLeftoverPaths({ ...base, packaged: false, runningVersion: '1.0.0' }, io)).toEqual(
			[],
		)
		expect(stagedLeftoverPaths(base, { list: () => ['Namzu.update-0.1.0'] })).toEqual([])
	})
})
