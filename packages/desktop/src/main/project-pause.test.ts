import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ProjectPauseStore } from './project-pause.js'

const file = () => join(mkdtempSync(join(tmpdir(), 'namzu-project-pause-')), 'p.json')

describe('the pause record', () => {
	it('keeps a pause across a restart and a resume with it', () => {
		const path = file()
		const first = new ProjectPauseStore(path)
		first.set('p1', true)
		first.set('p2', true)
		expect(new ProjectPauseStore(path).ids().sort()).toEqual(['p1', 'p2'])
		first.set('p1', false)
		const second = new ProjectPauseStore(path)
		expect(second.isPaused('p1')).toBe(false)
		expect(second.isPaused('p2')).toBe(true)
	})
	it('refuses an id that is not one', () => {
		const store = new ProjectPauseStore(file())
		expect(() => store.set('', true)).toThrow()
		expect(() => store.set(3, true)).toThrow()
	})
	it('reads a damaged file as nothing paused', () => {
		const path = file()
		writeFileSync(path, 'garbage')
		const errors: string[] = []
		const store = new ProjectPauseStore(path, (_e, op) => errors.push(op))
		expect(store.ids()).toEqual([])
		expect(errors).toEqual(['read'])
	})
})
