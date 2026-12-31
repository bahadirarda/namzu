/** `close` returns only once nothing of the app's saved state is still being written. */
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { Operator } from './operator.js'

/** Holds the temporary file of the next save off the thread, until it is let go. */
const held = vi.hoisted(() => ({
	armed: false,
	reached: () => {},
	wait: Promise.resolve(),
}))

vi.mock('node:fs/promises', async (importOriginal) => {
	const actual = await importOriginal<typeof import('node:fs/promises')>()
	return {
		...actual,
		open: async (...args: Parameters<typeof actual.open>) => {
			if (held.armed && String(args[0]).endsWith('.tmp')) {
				held.armed = false
				held.reached()
				await held.wait
			}
			return actual.open(...args)
		},
	}
})

const directories: string[] = []
afterEach(() => {
	for (const directory of directories.splice(0))
		rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
})

it('waits for a save that was on its way when the app was closed', async () => {
	const registry = mkdtempSync(join(tmpdir(), 'namzu-close-writes-'))
	directories.push(registry)
	const owner = new Operator({ program: process.execPath, args: [] }, () => {}, registry)
	let release!: () => void
	held.wait = new Promise((resolve) => {
		release = resolve
	})
	const reached = new Promise<void>((resolve) => {
		held.reached = resolve
	})
	held.armed = true
	owner.setSidebarSectionCollapsed('pals', true)
	await reached

	let closed = false
	const closing = owner.close().then(() => {
		closed = true
	})
	// Everything else a close does is over well within these turns: there is nothing to close.
	for (let turn = 0; turn < 50; turn++) await new Promise((resolve) => setImmediate(resolve))
	expect(closed).toBe(false)

	release()
	await closing
	// Nothing is left to write: no temporary file of the save that was taken over appears later.
	expect(readdirSync(registry).filter((name) => name.endsWith('.tmp'))).toEqual([])
})
