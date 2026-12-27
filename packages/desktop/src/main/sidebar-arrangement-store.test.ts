import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { EMPTY_SIDEBAR_ARRANGEMENT } from '../shared/sidebar-arrangement.js'
import { SidebarArrangementStore } from './sidebar-arrangement-store.js'

const directories: string[] = []
afterEach(() => {
	for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true })
})
const folder = () => {
	const path = mkdtempSync(join(tmpdir(), 'namzu-desktop-arrangement-'))
	directories.push(path)
	return path
}
const made = {
	pinned: ['b', 'a'],
	projects: ['y', 'x'],
	sections: [{ id: 's', name: 'Work', conversations: ['c'], projects: [] }],
}

it('keeps what a person arranged across a restart', () => {
	const file = join(folder(), 'deeper', 'sidebar-arrangement.json')
	const errors = vi.fn()
	new SidebarArrangementStore(file, errors).set(made)
	expect(new SidebarArrangementStore(file, errors).get()).toEqual(made)
	expect(errors).not.toHaveBeenCalled()
})

it('starts empty from a damaged file and takes the next change', () => {
	const file = join(folder(), 'sidebar-arrangement.json')
	writeFileSync(file, '{"sections":[')
	const store = new SidebarArrangementStore(file, vi.fn())
	expect(store.get()).toEqual(EMPTY_SIDEBAR_ARRANGEMENT)
	store.set(made)
	expect(new SidebarArrangementStore(file, vi.fn()).get()).toEqual(made)
})

it('keeps a change for this run when it cannot be written, and says so', () => {
	const blocked = join(folder(), 'a-file')
	writeFileSync(blocked, '')
	const errors = vi.fn()
	const store = new SidebarArrangementStore(join(blocked, 'sidebar-arrangement.json'), errors)
	expect(store.set(made)).toEqual(made)
	expect(store.get()).toEqual(made)
	expect(errors).toHaveBeenCalledOnce()
})
