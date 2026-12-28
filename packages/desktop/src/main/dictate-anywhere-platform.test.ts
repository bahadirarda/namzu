import { WINDOWS_HOLD_KEYS } from '@namzu/computer-use'
import { describe, expect, it } from 'vitest'
import { holdKeyChoices } from '../shared/dictate-anywhere.js'
import { catalogueEntry } from '../shared/settings-catalogue.js'
import {
	type DictationSystem,
	createDictationHelper,
	dictates,
	holdKeyOf,
	watchDictationKey,
} from './dictate-anywhere-platform.js'

const system = (platform: NodeJS.Platform, executable?: string): DictationSystem => ({
	platform,
	env: () => ({}),
	executable: () => executable,
})
const said = { down: () => {}, up: () => {}, other: () => {}, ended: () => {} }

describe('the helper speaking into another app uses', () => {
	it('is there on the Mac and on Windows', () => {
		expect(['darwin', 'win32', 'linux'].map((p) => dictates(p as NodeJS.Platform))).toEqual([
			true,
			true,
			false,
		])
		// Nothing is started by asking for it.
		expect(createDictationHelper(system('win32', 'namzu-native.exe'))).toBeDefined()
		expect(createDictationHelper(system('win32'))).toBeUndefined()
		expect(createDictationHelper(system('linux', 'namzu-native.exe'))).toBeUndefined()
		expect(watchDictationKey(system('win32'), 'right-control', said)).toBeUndefined()
		expect(watchDictationKey(system('linux', 'x'), 'right-control', said)).toBeUndefined()
		// A key only the Mac has is not asked of the Windows helper.
		expect(watchDictationKey(system('win32', 'x'), 'fn', said)).toBeUndefined()
	})

	it('takes a saved held key only where this system can watch it', () => {
		expect(holdKeyOf('win32', 'right-control')).toBe('right-control')
		expect(holdKeyOf('win32', 'right-command')).toBeUndefined()
		expect(holdKeyOf('win32', 'off')).toBeUndefined()
		expect(holdKeyOf('darwin', 'right-command')).toBe('right-command')
		expect(holdKeyOf('linux', 'right-control')).toBeUndefined()
	})

	it('is offered in Settings with the keys it can watch, as Windows names them', () => {
		const { control } = catalogueEntry('dictate-anywhere-hold')
		const options = control.kind === 'select' ? control.options : []
		const windows = holdKeyChoices('win32', options)
		expect(windows.map((option) => option.value)).toEqual(['off', ...WINDOWS_HOLD_KEYS])
		expect(windows.map((option) => option.label)).toEqual(['Off', 'Right Ctrl', 'Right Shift'])
		expect(holdKeyChoices('darwin', options)).toEqual(options)
	})
})
