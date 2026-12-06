import { describe, expect, it, vi } from 'vitest'

import {
	RENAME_BUDGET_MS,
	RENAME_SYNC_MAX_BUDGET_MS,
	type ResilientRenameIo,
	type ResilientRenameSyncIo,
	renameResilient,
	renameResilientSync,
} from '../resilient-rename.js'

/**
 * Windows refuses to replace a file another program holds open (EPERM, EACCES
 * or EBUSY) until the holder lets go. The helper asks again, with a growing
 * pause, until its time budget is spent. The clock here is virtual: sleeping
 * advances it, so nothing in these tests depends on how fast the machine is.
 */

const held = (code = 'EPERM') => Object.assign(new Error(`${code}: held`), { code })

function clock() {
	let t = 0
	return {
		now: () => t,
		advance: (ms: number) => {
			t += ms
		},
	}
}

function fakeIo(failures: Array<Error | undefined>, targetIsDirectory = false) {
	const c = clock()
	const calls: string[] = []
	const queue = [...failures]
	const io: ResilientRenameIo = {
		rename: async () => {
			calls.push('rename')
			const next = queue.shift()
			if (next) throw next
		},
		copyFile: async () => void calls.push('copy'),
		unlink: async () => void calls.push('unlink'),
		isDirectory: async () => targetIsDirectory,
		sleep: async (ms) => {
			calls.push('sleep')
			c.advance(ms)
		},
	}
	return { io, calls, c }
}

describe('renameResilient', () => {
	it('succeeds once the lock clears', async () => {
		const { io, calls, c } = fakeIo([held(), held('EBUSY'), held('EACCES')])
		await renameResilient('a.tmp', 'a', { now: c.now, random: () => 0 }, io)
		expect(calls.filter((x) => x === 'rename')).toHaveLength(4)
		expect(calls).not.toContain('copy')
	})

	it('survives a lock far longer than a few milliseconds', async () => {
		const failures = Array.from({ length: 12 }, () => held())
		const { io, c } = fakeIo(failures)
		await renameResilient('a.tmp', 'a', { now: c.now, random: () => 0 }, io)
		expect(c.now()).toBeGreaterThan(1_000)
	})

	it('does not retry an error that is not contention', async () => {
		const { io, calls } = fakeIo([held('ENOENT')])
		await expect(renameResilient('a.tmp', 'a', { cleanup: true }, io)).rejects.toMatchObject({
			code: 'ENOENT',
		})
		expect(calls).toEqual(['rename', 'unlink'])
	})

	it('copies over the target only when asked, after renaming keeps failing, then removes the temporary file', async () => {
		const failures = Array.from({ length: 200 }, () => held())
		const { io, calls, c } = fakeIo(failures)
		await renameResilient('a.tmp', 'a', { budgetMs: 500, now: c.now, copyFallback: true }, io)
		expect(c.now()).toBeLessThanOrEqual(500)
		expect(calls.slice(-2)).toEqual(['copy', 'unlink'])
	})

	it('never copies over the target by default, so a file is never torn', async () => {
		const failures = Array.from({ length: 200 }, () => held())
		const { io, calls, c } = fakeIo(failures)
		await expect(
			renameResilient('a.tmp', 'a', { budgetMs: 300, now: c.now, cleanup: true }, io),
		).rejects.toMatchObject({ code: 'EPERM' })
		expect(calls).not.toContain('copy')
		expect(calls.at(-1)).toBe('unlink')
	})

	it('gives up with the original error, and cleans up, when the target is a folder', async () => {
		const failures = Array.from({ length: 200 }, () => held())
		const { io, calls, c } = fakeIo(failures, true)
		await expect(
			renameResilient('a.tmp', 'a', { budgetMs: 300, now: c.now, cleanup: true }, io),
		).rejects.toMatchObject({ code: 'EPERM' })
		expect(calls).not.toContain('copy')
		expect(calls.at(-1)).toBe('unlink')
	})

	it('keeps the temporary file when the caller did not ask for clean-up', async () => {
		const failures = Array.from({ length: 200 }, () => held())
		const { io, calls, c } = fakeIo(failures, true)
		await expect(
			renameResilient('a.tmp', 'a', { budgetMs: 300, now: c.now }, io),
		).rejects.toBeDefined()
		expect(calls).not.toContain('unlink')
	})

	it('keeps the hot budget short and the save budget long', () => {
		expect(RENAME_BUDGET_MS.hot).toBeLessThan(RENAME_BUDGET_MS.save)
	})

	it('reports each contended attempt', async () => {
		const { io, c } = fakeIo([held(), held()])
		const onRetry = vi.fn()
		await renameResilient('a.tmp', 'a', { now: c.now, onRetry }, io)
		expect(onRetry).toHaveBeenCalledTimes(2)
		expect(onRetry).toHaveBeenCalledWith({ attempt: 1, code: 'EPERM' })
	})
})

describe('renameResilientSync', () => {
	function syncIo(failures: Array<Error | undefined>) {
		const c = clock()
		const calls: string[] = []
		const queue = [...failures]
		const io: ResilientRenameSyncIo = {
			rename: () => {
				calls.push('rename')
				const next = queue.shift()
				if (next) throw next
			},
			copyFile: () => void calls.push('copy'),
			unlink: () => void calls.push('unlink'),
			isDirectory: () => false,
			sleep: (ms) => {
				calls.push('sleep')
				c.advance(ms)
			},
		}
		return { io, calls, c }
	}

	it('succeeds once the lock clears', () => {
		const { io, calls, c } = syncIo([held(), held()])
		renameResilientSync('a.tmp', 'a', { now: c.now }, io)
		expect(calls.filter((x) => x === 'rename')).toHaveLength(3)
	})

	it('copies over the target after the budget and removes the temporary file', () => {
		const { io, calls, c } = syncIo(Array.from({ length: 200 }, () => held()))
		renameResilientSync('a.tmp', 'a', { budgetMs: 400, now: c.now, copyFallback: true }, io)
		expect(calls.slice(-2)).toEqual(['copy', 'unlink'])
	})

	it('never blocks the thread longer than the sync cap, whatever budget is asked', () => {
		const { io, c } = syncIo(Array.from({ length: 500 }, () => held()))
		expect(() => renameResilientSync('a.tmp', 'a', { budgetMs: 10_000, now: c.now }, io)).toThrow(
			/EPERM/,
		)
		expect(c.now()).toBeLessThanOrEqual(RENAME_SYNC_MAX_BUDGET_MS)
	})

	it('throws the original error for a plain failure and cleans up', () => {
		const { io, calls } = syncIo([held('ENOSPC')])
		expect(() => renameResilientSync('a.tmp', 'a', { cleanup: true }, io)).toThrow(/ENOSPC/)
		expect(calls).toEqual(['rename', 'unlink'])
	})
})
