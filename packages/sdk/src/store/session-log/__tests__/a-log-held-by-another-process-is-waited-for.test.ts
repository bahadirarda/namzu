import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const failures = vi.hoisted(() => [] as string[])
vi.mock('node:fs/promises', async (importOriginal) => {
	const real = await importOriginal<typeof import('node:fs/promises')>()
	return {
		...real,
		open: async (...args: Parameters<typeof real.open>) => {
			const code = failures.shift()
			if (code) throw Object.assign(new Error(`${code}: held`), { code })
			return real.open(...args)
		},
	}
})

const { openForAppend, OPEN_RETRY_DELAYS_MS } = await import('../disk.js')

async function scratch(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), 'namzu-open-'))
	const file = join(dir, 'log.jsonl')
	await writeFile(file, 'x')
	return file
}

describe('a session log another process holds for a moment', () => {
	it('is opened once the hold ends, without ending the turn', async () => {
		const file = await scratch()
		failures.push('EBUSY', 'EPERM')
		const waits: number[] = []
		const handle = await openForAppend(file, async (ms) => {
			waits.push(ms)
		})
		await handle.write('y')
		await handle.close()
		expect(waits).toEqual(OPEN_RETRY_DELAYS_MS.slice(0, 2))
		expect(await readFile(file, 'utf8')).toBe('xy')
	})

	it('gives up with the original error when the hold never ends', async () => {
		const file = await scratch()
		failures.push(...Array(OPEN_RETRY_DELAYS_MS.length + 1).fill('EBUSY'))
		await expect(openForAppend(file, async () => {})).rejects.toMatchObject({ code: 'EBUSY' })
		failures.length = 0
	})

	it('does not wait for an error that waiting cannot fix', async () => {
		const file = await scratch()
		failures.push('ENOSPC')
		const waits: number[] = []
		await expect(
			openForAppend(file, async (ms) => {
				waits.push(ms)
			}),
		).rejects.toMatchObject({ code: 'ENOSPC' })
		expect(waits).toEqual([])
	})
})
