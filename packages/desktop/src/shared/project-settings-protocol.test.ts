import { expect, it } from 'vitest'
import {
	PROJECT_BRIEF_LIMIT,
	projectMemoryAssistPrompt,
	projectSettingsPatch,
	storedProjectSettings,
} from './project-settings-protocol.js'

it('rejects a key it does not know', () => {
	expect(() => projectSettingsPatch({ colour: 'red' })).toThrow('not a project setting')
})
it('rejects a value of the wrong shape and applies nothing', () => {
	expect(() => projectSettingsPatch({ pinned: 'yes' })).toThrow()
	expect(() => projectSettingsPatch({ icon: { name: 'nope', color: 'red' } })).toThrow()
	expect(() => projectSettingsPatch({ models: { main: '' } })).toThrow()
	expect(() => projectSettingsPatch([])).toThrow()
})
it('cuts a brief over the limit instead of refusing it', () => {
	const out = projectSettingsPatch({ brief: 'a'.repeat(PROJECT_BRIEF_LIMIT + 50) })
	expect((out.brief as string).length).toBe(PROJECT_BRIEF_LIMIT)
})
it('keeps null as a clear and removes duplicate extra folders', () => {
	expect(projectSettingsPatch({ pinned: null })).toEqual({ pinned: null })
	expect(projectSettingsPatch({ extraFolders: ['/a', '/a', '/b'] })).toEqual({
		extraFolders: ['/a', '/b'],
	})
})
it('reads a stored entry key by key and drops what no longer validates', () => {
	expect(
		storedProjectSettings({
			pinned: true,
			icon: { name: 'x', color: 'red' },
			brief: 'hi',
			extra: 1,
		}),
	).toEqual({ pinned: true, brief: 'hi' })
	expect(storedProjectSettings('nope')).toEqual({})
})
it('builds the memory assist turn text exactly', () => {
	expect(projectMemoryAssistPrompt('  forget the old API  ')).toBe(
		'Please update project memory files. What to change: forget the old API',
	)
})
