import { describe, expect, it } from 'vitest'
import { carriedMacHelper, macHelperEnvironment } from './mac-helper-env.js'

const resourcesPath = '/Applications/Namzu.app/Contents/Resources'
const helper = '/Applications/Namzu.app/Contents/Helpers/Namzu Computer Use.app'
const mac = {
	platform: 'darwin' as const,
	env: {},
	resourcesPath,
	isPackaged: true,
	exists: (path: string) => path === helper,
}

describe('the carried Mac helper', () => {
	it('sits in Contents/Helpers', () => {
		expect(carriedMacHelper(resourcesPath)).toBe(helper)
	})

	it('is named to a packaged Mac app and its engines', () => {
		expect(macHelperEnvironment(mac)).toEqual({ NAMZU_MAC_HELPER: helper })
	})

	it('is not named where there is none, from source or on another system', () => {
		expect(macHelperEnvironment({ ...mac, exists: () => false })).toEqual({})
		expect(macHelperEnvironment({ ...mac, isPackaged: false })).toEqual({})
		expect(macHelperEnvironment({ ...mac, platform: 'win32' })).toEqual({})
	})

	it("leaves a person's own choice and replaces that of another copy of the app", () => {
		expect(macHelperEnvironment({ ...mac, env: { NAMZU_MAC_HELPER: '/tmp/Own.app' } })).toEqual({})
		const stale = '/Volumes/Old/Namzu.app/Contents/Helpers/Namzu Computer Use.app'
		expect(macHelperEnvironment({ ...mac, env: { NAMZU_MAC_HELPER: stale } })).toEqual({
			NAMZU_MAC_HELPER: helper,
		})
	})
})
