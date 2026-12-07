import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	utimesSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CRASH_LIMITS, CrashNotices, listCrashDumps, pruneCrashDumps } from './crash-capture.js'

const DAY = 24 * 60 * 60 * 1000
const folder = () => mkdtempSync(join(tmpdir(), 'namzu-crash-test-'))
function dump(directory: string, name: string, size: number, ageMs: number, now: number): string {
	const path = join(directory, name)
	mkdirSync(join(path, '..'), { recursive: true })
	writeFileSync(path, Buffer.alloc(size))
	const when = (now - ageMs) / 1000
	utimesSync(path, when, when)
	return path
}

describe('crash dumps', () => {
	it('lists only dump files, in nested folders', () => {
		const dir = folder()
		const now = Date.now()
		dump(dir, 'completed/a.dmp', 10, 0, now)
		dump(dir, 'pending/b.DMP', 10, 0, now)
		writeFileSync(join(dir, 'settings.dat'), 'x')
		expect(
			listCrashDumps(dir)
				.map((d) => d.path.slice(dir.length + 1))
				.sort(),
		).toEqual(['completed/a.dmp', 'pending/b.DMP'])
		expect(listCrashDumps(join(dir, 'missing'))).toEqual([])
	})

	it('removes dumps past their age and keeps newer ones', () => {
		const dir = folder()
		const now = Date.now()
		const old = dump(dir, 'completed/old.dmp', 10, 40 * DAY, now)
		const fresh = dump(dir, 'completed/new.dmp', 10, 1 * DAY, now)
		expect(pruneCrashDumps(dir, CRASH_LIMITS, now)).toBe(1)
		expect(existsSync(old)).toBe(false)
		expect(existsSync(fresh)).toBe(true)
	})

	it('removes the oldest dumps first when the total is over the cap', () => {
		const dir = folder()
		const now = Date.now()
		const a = dump(dir, 'a.dmp', 60, 3 * DAY, now)
		const b = dump(dir, 'b.dmp', 60, 2 * DAY, now)
		const c = dump(dir, 'c.dmp', 60, 1 * DAY, now)
		writeFileSync(join(dir, 'keep.txt'), 'x')
		expect(pruneCrashDumps(dir, { maxAgeMs: 30 * DAY, maxBytes: 130 }, now)).toBe(1)
		expect([a, b, c].map(existsSync)).toEqual([false, true, true])
		expect(existsSync(join(dir, 'keep.txt'))).toBe(true)
	})
})

describe('CrashNotices', () => {
	it('says nothing when there is no dump', () => {
		const notices = new CrashNotices(folder(), () => 'n')
		notices.scan()
		expect(notices.current()).toBeUndefined()
	})

	it('announces a dump once, until acknowledged, and not again afterwards', () => {
		const dir = folder()
		dump(dir, 'completed/a.dmp', 10, 1000, Date.now())
		const first = new CrashNotices(dir, () => 'n1')
		first.scan()
		expect(first.current()?.text).toContain('closed unexpectedly')
		expect(first.current()?.text).toContain('Nothing was sent')
		expect(first.acknowledge('other')).toBe(false)
		expect(first.current()).toBeDefined()
		expect(first.acknowledge('n1')).toBe(true)
		expect(first.current()).toBeUndefined()
		expect(
			JSON.parse(readFileSync(join(dir, 'crash-seen.json'), 'utf8')).seenUntil,
		).toBeGreaterThan(0)

		const next = new CrashNotices(dir, () => 'n2')
		next.scan()
		expect(next.current()).toBeUndefined()

		dump(dir, 'completed/b.dmp', 10, 0, Date.now() + 5000)
		next.scan()
		expect(next.current()?.id).toBe('n2')
	})

	it('keeps announcing an unacknowledged dump on the next start', () => {
		const dir = folder()
		dump(dir, 'a.dmp', 10, 1000, Date.now())
		const first = new CrashNotices(dir, () => 'n1')
		first.scan()
		const second = new CrashNotices(dir, () => 'n2')
		second.scan()
		expect(second.current()?.id).toBe('n2')
	})
})
