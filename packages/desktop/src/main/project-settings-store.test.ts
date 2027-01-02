import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ProjectSettingsStore } from './project-settings-store.js'

let directory: string
let file: string
beforeEach(() => {
	directory = mkdtempSync(join(tmpdir(), 'namzu-project-settings-'))
	file = join(directory, 'project-settings.json')
})
afterEach(() => rmSync(directory, { recursive: true, force: true }))

it('starts empty and writes nothing until a change', () => {
	const store = new ProjectSettingsStore({ file })
	expect(store.get('p1')).toEqual({})
	expect(existsSync(file)).toBe(false)
})
it('saves a change atomically, reads it back in a new store and tells the listener', () => {
	const onChange = vi.fn()
	const store = new ProjectSettingsStore({ file, onChange })
	expect(store.patch('p1', { pinned: true, brief: 'hello' })).toEqual({
		pinned: true,
		brief: 'hello',
	})
	expect(onChange).toHaveBeenCalledWith('p1', { pinned: true, brief: 'hello' })
	expect(new ProjectSettingsStore({ file }).get('p1').brief).toBe('hello')
	expect(store.idsWith('pinned')).toEqual(['p1'])
})
it('does not notify for a no-op and clears a key set to null', () => {
	const onChange = vi.fn()
	const store = new ProjectSettingsStore({ file, onChange })
	store.patch('p1', { pinned: true })
	onChange.mockClear()
	store.patch('p1', { pinned: true })
	expect(onChange).not.toHaveBeenCalled()
	expect(store.patch('p1', { pinned: null })).toEqual({})
	expect(JSON.parse(readFileSync(file, 'utf8')).projects).toEqual({})
})
it('rejects an unknown key and leaves the values unchanged', () => {
	const store = new ProjectSettingsStore({ file })
	store.patch('p1', { brief: 'a' })
	expect(() => store.patch('p1', { brief: 'b', nope: 1 })).toThrow()
	expect(store.get('p1').brief).toBe('a')
})
it('keeps the other keys when one lane writes its own', () => {
	const store = new ProjectSettingsStore({ file })
	store.patch('p1', { pinned: true })
	store.patch('p1', { paused: true })
	store.patch('p1', { models: { main: 'a/b' } })
	expect(store.get('p1')).toEqual({ pinned: true, paused: true, models: { main: 'a/b' } })
})
it('moves a damaged file aside and starts empty', () => {
	writeFileSync(file, '{not json')
	const onDamaged = vi.fn()
	const store = new ProjectSettingsStore({ file, onDamaged })
	expect(store.get('p1')).toEqual({})
	expect(onDamaged).toHaveBeenCalledWith(true)
	expect(existsSync(`${file}.bad`)).toBe(true)
})
it('reports a failed write and keeps the old values', () => {
	const onError = vi.fn()
	const store = new ProjectSettingsStore({ file: join(directory, 'file', 'x', 'y.json'), onError })
	writeFileSync(join(directory, 'file'), 'blocker')
	expect(() => store.patch('p1', { pinned: true })).toThrow('could not save')
	expect(onError).toHaveBeenCalled()
	expect(store.get('p1')).toEqual({})
})

/** What an older app does when it saves: it drops the settings it does not know from every project. */
function saveAsOlderApp(): void {
	const saved = JSON.parse(readFileSync(file, 'utf8'))
	for (const settings of Object.values(saved.projects) as Record<string, unknown>[])
		settings.permissionMode = undefined
	writeFileSync(file, JSON.stringify(saved))
}

it('keeps a permission mode through a save by an older app, which does not know it', () => {
	const store = new ProjectSettingsStore({ file })
	store.patch('p1', { pinned: true, permissionMode: 'plan' })
	store.patch('p2', { permissionMode: 'plan' })
	saveAsOlderApp()
	const again = new ProjectSettingsStore({ file })
	expect(again.get('p1')).toEqual({ pinned: true, permissionMode: 'plan' })
	expect(again.get('p2')).toEqual({ permissionMode: 'plan' })
})
it('reads a permission mode left in the first file and moves it at the next save', () => {
	writeFileSync(file, JSON.stringify({ version: 1, projects: { p1: { permissionMode: 'plan' } } }))
	const store = new ProjectSettingsStore({ file })
	expect(store.get('p1')).toEqual({ permissionMode: 'plan' })
	store.patch('p1', { pinned: true })
	saveAsOlderApp()
	expect(new ProjectSettingsStore({ file }).get('p1').permissionMode).toBe('plan')
})

it('hands out the icon of each project that chose one, as copies', () => {
	const store = new ProjectSettingsStore({ file })
	store.patch('p1', { icon: { name: 'book', color: 'blue' } })
	store.patch('p2', { archived: true })
	const icons = store.icons()
	expect(icons).toEqual({ p1: { name: 'book', color: 'blue' } })
	if (icons.p1) icons.p1.name = 'star'
	expect(store.icons()).toEqual({ p1: { name: 'book', color: 'blue' } })
})
