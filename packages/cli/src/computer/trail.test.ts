import { mkdir, mkdtemp, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { EXIT_FAIL, EXIT_OK, EXIT_USAGE } from '../exit-codes.js'
import { runComputerCommand } from './run.js'
import { findTrailDirectory, runTrailCommand, trailDirectory } from './trail.js'

const row = (n: number, extra: object = {}) =>
	JSON.stringify({
		at: `2026-12-06T10:00:0${n}.000Z`,
		action: `step ${n}`,
		verdict: 'sent',
		...extra,
	})

async function home() {
	const h = await mkdtemp(join(tmpdir(), 'trail-cli-'))
	const put = async (slug: string, id: string, rows: string[], mtime: number) => {
		const dir = trailDirectory(join(h, 'projects', slug, 'sessions', id))
		await mkdir(dir, { recursive: true })
		const file = join(dir, 'trail.jsonl')
		await writeFile(file, `${rows.join('\n')}\n`)
		await utimes(file, mtime, mtime)
	}
	return { h, put }
}

function capture() {
	const out: string[] = []
	const err: string[] = []
	return { out, err, o: (t: string) => void out.push(t), e: (t: string) => void err.push(t) }
}

describe('namzu computer trail', () => {
	it('lists the newest conversation with steps, last steps only by default count', async () => {
		const { h, put } = await home()
		await put('a', 'old', [row(1)], 1000)
		await put('b', 'new', [row(1), row(2, { app: 'Notes', control: 'Save', role: 'Button' })], 2000)
		const c = capture()
		const code = await runTrailCommand(['--last', '1'], { home: h, out: c.o, err: c.e })
		expect(code).toBe(EXIT_OK)
		const text = c.out.join('')
		expect(text).toContain('What I did in conversation new')
		expect(text).toContain('the last 1 of 2 steps')
		expect(text).toContain('10:00:02  step 2 "Save" (Button) in Notes: sent')
		expect(text).not.toContain('step 1')
	})

	it('names a conversation, and says so when there is nothing', async () => {
		const { h, put } = await home()
		await put('a', 'one', [row(1)], 1000)
		expect((await findTrailDirectory(h, 'one'))?.session).toBe('one')
		const c = capture()
		expect(await runTrailCommand(['--session', 'two'], { home: h, out: c.o, err: c.e })).toBe(
			EXIT_FAIL,
		)
		expect(c.err.join('')).toContain('No steps were kept for conversation two')
	})

	it('prints JSON with a version', async () => {
		const { h, put } = await home()
		await put('a', 'one', [row(1), row(2)], 1000)
		const c = capture()
		await runTrailCommand(['--json', '--all'], { home: h, out: c.o, err: c.e })
		const parsed = JSON.parse(c.out.join(''))
		expect(parsed).toMatchObject({ version: 1, session: 'one', total: 2 })
		expect(parsed.rows).toHaveLength(2)
	})

	it('refuses an odd flag and a path-like id', async () => {
		const c = capture()
		expect(await runTrailCommand(['--nope'], { home: '/x', out: c.o, err: c.e })).toBe(EXIT_USAGE)
		expect(await runTrailCommand(['--session', '../etc'], { home: '/x', out: c.o, err: c.e })).toBe(
			EXIT_USAGE,
		)
	})

	it('is reached through namzu computer trail', async () => {
		const { h, put } = await home()
		await put('a', 'one', [row(1)], 1000)
		const c = capture()
		const code = await runComputerCommand(['trail'], {
			platform: 'linux',
			env: { NAMZU_HOME: h },
			loadSetup: async () => {
				throw new Error('not needed')
			},
			out: c.o,
			err: c.e,
			interactive: false,
			ask: async () => '',
			now: () => new Date(0),
		})
		expect(code).toBe(EXIT_OK)
		expect(c.out.join('')).toContain('step 1')
	})
})
