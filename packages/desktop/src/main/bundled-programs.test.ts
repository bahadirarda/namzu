import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
	BUNDLED_PROGRAMS,
	bundledProgramsFor,
	bundledProgramsStatus,
	packedCuaDriver,
	withPackedCuaDriver,
} from './bundled-programs.js'

const R = join('/r', 'resources')
const has = (...files: string[]) => {
	const set = new Set(files.map((file) => join(R, file)))
	return (path: string) => set.has(path)
}

type Program = { id: string; title: string; purpose: string; files: (os: string) => string[] }

describe('the programs the app carries', () => {
	it('is the same list the staging scripts and the packed-app check read', async () => {
		const script = (await import(
			/* @vite-ignore */ new URL('../../scripts/bundled-programs.mjs', import.meta.url).href
		)) as {
			BUNDLED_PROGRAMS: unknown[]
			CUA_DRIVER_FOLDER: string
			programsFor: (platform: string) => Program[]
		}
		for (const platform of ['win32', 'darwin', 'linux'] as const) {
			expect(
				bundledProgramsFor(platform).map((p) => ({
					id: p.id,
					title: p.title,
					purpose: p.purpose,
					files: p.files(platform),
				})),
			).toEqual(
				script.programsFor(platform).map((p) => ({
					id: p.id,
					title: p.title,
					purpose: p.purpose,
					files: p.files(platform),
				})),
			)
		}
		expect(BUNDLED_PROGRAMS.length).toBe(script.BUNDLED_PROGRAMS.length)
		expect(script.CUA_DRIVER_FOLDER).toBe('computer-use/cua-driver')
	})

	it('lists nothing for an unpacked app, so a development run shows no false alarms', () => {
		expect(
			bundledProgramsStatus({ resourcesPath: R, platform: 'win32', packaged: false }).programs,
		).toEqual([])
		expect(
			bundledProgramsStatus({ resourcesPath: undefined, platform: 'win32', packaged: true })
				.programs,
		).toEqual([])
	})

	it('shows one row per program: ready when its files are there, not working with a reason when not', () => {
		const everything = BUNDLED_PROGRAMS.flatMap((p) => p.files('win32'))
		const all = bundledProgramsStatus({
			resourcesPath: R,
			platform: 'win32',
			packaged: true,
			exists: has(...everything),
		})
		expect(all.programs.map((p) => [p.id, p.state])).toEqual([
			['node', 'ready'],
			['git', 'ready'],
			['shell', 'ready'],
			['native-helper', 'ready'],
			['cua-driver', 'ready'],
		])
		const withoutShell = bundledProgramsStatus({
			resourcesPath: R,
			platform: 'win32',
			packaged: true,
			exists: has(...everything.filter((f) => !f.endsWith('sh.exe'))),
		})
		const shell = withoutShell.programs.find((p) => p.id === 'shell')
		expect(shell).toMatchObject({ state: 'unavailable', title: 'Command shell' })
		expect(shell?.reason).toMatch(/Reinstall Namzu/)
		expect(withoutShell.programs.filter((p) => p.state === 'ready')).toHaveLength(4)
	})

	it('lists only node and npm on a system that carries no Windows programs', () => {
		const status = bundledProgramsStatus({
			resourcesPath: R,
			platform: 'linux',
			packaged: true,
			exists: () => true,
		})
		expect(status.programs.map((p) => p.id)).toEqual(['node'])
	})
})

describe("the app's computer use driver", () => {
	const file = 'computer-use/cua-driver/cua-driver.exe'

	it('is handed to the engine on Windows when packed, and only then', () => {
		expect(packedCuaDriver(R, 'win32', has(file))).toBe(join(R, file))
		expect(packedCuaDriver(R, 'win32', has())).toBeUndefined()
		expect(packedCuaDriver(R, 'linux', has(file))).toBeUndefined()
		expect(packedCuaDriver(undefined, 'win32', has(file))).toBeUndefined()
		const env = withPackedCuaDriver({ A: '1' }, R, 'win32', has(file))
		expect(env).toEqual({ A: '1', NAMZU_CUA_DRIVER_BUNDLED: join(R, file) })
		const unchanged = { A: '1' }
		expect(withPackedCuaDriver(unchanged, R, 'win32', has())).toBe(unchanged)
	})

	it('keeps a path the person or the machine already set', () => {
		const set = { NAMZU_CUA_DRIVER_BUNDLED: 'D:\\mine\\cua-driver.exe' }
		expect(withPackedCuaDriver(set, R, 'win32', has(file))).toBe(set)
		const blank = { NAMZU_CUA_DRIVER_BUNDLED: '  ' }
		expect(withPackedCuaDriver(blank, R, 'win32', has(file)).NAMZU_CUA_DRIVER_BUNDLED).toBe(
			join(R, file),
		)
	})
})
