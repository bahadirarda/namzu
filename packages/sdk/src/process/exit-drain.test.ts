import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { keepDraining } from './exit-drain.js'

/** When the reading of a left program's output is handed to a process of its own, and when not. */

const spawned = vi.hoisted(() => ({ calls: [] as unknown[][] }))
vi.mock('node:child_process', async (actual) => ({
	...(await actual<typeof import('node:child_process')>()),
	spawn: (...args: unknown[]) => {
		spawned.calls.push(args)
		return Object.assign(new EventEmitter(), { unref() {} })
	},
}))

const platform = process.platform
const on = (name: NodeJS.Platform) =>
	Object.defineProperty(process, 'platform', { value: name, configurable: true })
afterEach(() => {
	on(platform)
	spawned.calls.length = 0
})

const readEnd = (more: object = {}) => ({
	on: vi.fn(),
	resume: vi.fn(),
	unref: vi.fn(),
	destroy: vi.fn(),
	...more,
})

describe('keepDraining', () => {
	it('reads a stand-in here: there is nothing to hand on', () => {
		const end = readEnd()
		keepDraining(end)
		expect(end.resume).toHaveBeenCalled()
		expect(end.unref).toHaveBeenCalled()
		expect(spawned.calls).toEqual([])
	})

	it('reads on Windows here too', () => {
		on('win32')
		const end = readEnd({ _handle: {} })
		keepDraining(end)
		expect(end.resume).toHaveBeenCalled()
		expect(spawned.calls).toEqual([])
	})

	it('hands on nothing that has already ended', () => {
		keepDraining(readEnd({ _handle: {}, readableEnded: true }))
		keepDraining(readEnd({ _handle: {}, destroyed: true }))
		expect(spawned.calls).toEqual([])
	})

	it.skipIf(!existsSync('/bin/cat'))('hands a real pipe to a reader of its own', () => {
		on('linux')
		const end = readEnd({ _handle: {} })
		keepDraining(end)
		expect(spawned.calls).toHaveLength(1)
		expect(spawned.calls[0]?.[2]).toMatchObject({
			detached: true,
			stdio: [end, 'ignore', 'ignore'],
		})
	})
})
