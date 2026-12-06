import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { ProjectPins } from './project-pins.js'

const folder = () => mkdtempSync(join(tmpdir(), 'namzu-pins-'))

it('starts empty, pins, unpins and survives a restart', () => {
	const file = join(folder(), 'project-pins.json')
	const pins = new ProjectPins({ file })
	expect(pins.list()).toEqual([])
	expect(pins.set('/work/app', true)).toEqual(['/work/app'])
	expect(pins.set('/work/app', true)).toEqual(['/work/app'])
	expect(pins.set('/work/docs', true)).toEqual(['/work/app', '/work/docs'])
	expect(new ProjectPins({ file }).list()).toEqual(['/work/app', '/work/docs'])
	expect(pins.set('/work/app', false)).toEqual(['/work/docs'])
	expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, pinned: ['/work/docs'] })
})

it('moves a damaged file aside, starts empty and tells the caller', () => {
	const dir = folder()
	const file = join(dir, 'project-pins.json')
	writeFileSync(file, '{not json')
	const problems: unknown[] = []
	const pins = new ProjectPins({ file, onProblem: (error) => problems.push(error) })
	expect(pins.list()).toEqual([])
	expect(problems).toHaveLength(1)
	expect(readFileSync(`${file}.bad`, 'utf8')).toBe('{not json')
})

it('keeps the earlier state when the write fails', () => {
	const dir = folder()
	// A folder where the file should go: the rename cannot replace it.
	const file = join(dir, 'pins')
	const pins = new ProjectPins({ file: join(file, 'nested', 'x.json') })
	writeFileSync(file, 'a file, not a folder')
	expect(() => pins.set('/work/app', true)).toThrow('could not save the pin')
	expect(pins.list()).toEqual([])
})
