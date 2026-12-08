import { linkSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { removeTempDirs } from '../../../__fixtures__/temp-dir.js'
import type { ToolContext } from '../../../types/tool/index.js'
import { isJobLogName, resolveJobOutput } from '../../retained-output.js'
import { JOB_LOG_TAIL_BYTES, foldRedrawn } from '../job-log-read.js'
import { ReadFileTool } from '../read-file.js'

/**
 * A background job's own output file is readable by its exact path whatever the
 * working roots are, it is shown as a terminal would show it, and a long one is
 * read from its end. Every log here is written straight to a file: nothing waits.
 */

const dirs: string[] = []
afterEach(async () => {
	await removeTempDirs(dirs)
	dirs.length = 0
})

function setup() {
	const base = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-job-log-')))
	dirs.push(base)
	const work = join(base, 'work')
	const jobs = join(base, 'scratch', 'jobs')
	mkdirSync(work)
	mkdirSync(jobs, { recursive: true })
	const context = {
		sessionId: '0190a5b2-7c3d-7e4f-8a9b-0c1d2e3f4a5b',
		turnId: '4adf3fdd-2823-4640-be0a-5d21fe28b6d2',
		workingDirectory: work,
		abortSignal: new AbortController().signal,
		env: {},
		log: () => {},
		jobOutputDirectory: jobs,
	} as unknown as ToolContext
	return { base, work, jobs, context }
}

const LOG = 'b0abc12de.log'

describe("which files count as the session's own job output", () => {
	it('is the registry-named file directly in the job folder, and only that', async () => {
		const { base, jobs } = setup()
		const file = join(jobs, LOG)
		writeFileSync(file, 'x\n')
		expect(await resolveJobOutput(jobs, file)).toBe(file)

		for (const other of ['notes.log', 'b0abc12de.txt', 'b0abc12d.log', 'B0ABC12DE.log']) {
			writeFileSync(join(jobs, other), 'x\n')
			expect(await resolveJobOutput(jobs, join(jobs, other))).toBeUndefined()
		}
		mkdirSync(join(jobs, 'sub'))
		writeFileSync(join(jobs, 'sub', LOG), 'x\n')
		expect(await resolveJobOutput(jobs, join(jobs, 'sub', LOG))).toBeUndefined()
		// The same name in another folder, a `..` spelling, a relative path, no folder at all.
		writeFileSync(join(base, LOG), 'x\n')
		expect(await resolveJobOutput(jobs, join(base, LOG))).toBeUndefined()
		expect(await resolveJobOutput(jobs, join(jobs, 'sub', '..', '..', LOG))).toBeUndefined()
		expect(await resolveJobOutput(jobs, LOG)).toBeUndefined()
		expect(await resolveJobOutput(undefined, file)).toBeUndefined()
		expect(isJobLogName(file)).toBe(true)
		expect(isJobLogName(join(jobs, 'notes.log'))).toBe(false)
	})

	it.skipIf(process.platform === 'win32')('is not a link, in either form', async () => {
		const { base, jobs } = setup()
		const secret = join(base, 'secret.txt')
		writeFileSync(secret, 'SECRET\n')
		symlinkSync(secret, join(jobs, LOG))
		expect(await resolveJobOutput(jobs, join(jobs, LOG))).toBeUndefined()
		const hard = 'b0hard001.log'
		linkSync(secret, join(jobs, hard))
		expect(await resolveJobOutput(jobs, join(jobs, hard))).toBeUndefined()
	})
})

describe('read of a background job log', () => {
	it('opens it although it is outside every working root', async () => {
		const { jobs, context } = setup()
		const file = join(jobs, LOG)
		writeFileSync(file, 'started\n10%\n')
		const out = await ReadFileTool.execute({ path: file }, context)
		expect(out.success).toBe(true)
		expect(out.output).toContain('10%')
		// Without the folder named on the context, the same path is still outside the roots.
		const without = await ReadFileTool.execute(
			{ path: file },
			{ ...context, jobOutputDirectory: undefined },
		)
		expect(without.success).toBe(false)
	})

	it('does not open another file of the job folder', async () => {
		const { jobs, context } = setup()
		writeFileSync(join(jobs, 'other.txt'), 'SECRET\n')
		const out = await ReadFileTool.execute({ path: join(jobs, 'other.txt') }, context)
		expect(out.success).toBe(false)
		expect(out.output).not.toContain('SECRET')
	})

	it('shows a line redrawn with carriage returns as its last version and says so', async () => {
		const { jobs, context } = setup()
		const file = join(jobs, LOG)
		const meter = Array.from(
			{ length: 400 },
			(_, i) => `\r ${i % 100}% of 2 MiB ${'#'.repeat(i % 50)}`,
		)
		writeFileSync(file, `start\n${meter.join('')}\nfinished\n`)
		const out = await ReadFileTool.execute({ path: file, limit: 20 }, context)
		expect(out.success).toBe(true)
		expect(out.output).toContain('99% of 2 MiB')
		expect(out.output).not.toContain(' 98% of')
		expect(out.output).toContain('finished')
		expect(out.output).toMatch(/redrawn with carriage returns/)
		expect(out.output.length).toBeLessThan(600)
	})

	it('reads a 300 KiB single-line meter that the file cap would refuse', async () => {
		const { jobs, context } = setup()
		const file = join(jobs, LOG)
		const piece = (i: number) => `\r${String(i % 100).padStart(3)} ${'.'.repeat(60)}`
		let body = ''
		for (let i = 0; i < 5200; i++) body += piece(i)
		expect(Buffer.byteLength(body)).toBeGreaterThan(300 * 1024)
		writeFileSync(file, body)
		const plain = await ReadFileTool.execute({ path: file }, context)
		expect(plain.success).toBe(true)
		expect(plain.output).toContain(' 99 ')
		const windowed = await ReadFileTool.execute({ path: file, offset: 1, limit: 5 }, context)
		expect(windowed.success).toBe(true)
	})

	it('returns the end of a long log when no window is named, and says how to get the rest', async () => {
		const { jobs, context } = setup()
		const file = join(jobs, LOG)
		const lines = Array.from({ length: 5000 }, (_, i) => `line ${i + 1}`)
		writeFileSync(file, `${lines.join('\n')}\n`)
		const out = await ReadFileTool.execute({ path: file }, context)
		expect(out.success).toBe(true)
		expect(out.output).toContain('line 5000')
		expect(out.output).toContain('line 4801')
		expect(out.output).not.toContain('line 4800\n')
		expect(out.output).toContain('lines 4801-5000 of 5000')
		expect(out.output).toContain('read({ offset: 1, limit: N })')
		expect(out.data).toMatchObject({ totalLines: 5000, returnedLines: 200, truncated: true })
		// Earlier lines are still there by window.
		const early = await ReadFileTool.execute({ path: file, offset: 10, limit: 2 }, context)
		expect(early.output).toContain('line 10')
		expect(early.output).toContain('line 11')
	})

	it('returns a short log whole', async () => {
		const { jobs, context } = setup()
		const file = join(jobs, LOG)
		writeFileSync(file, 'one\ntwo\n')
		const out = await ReadFileTool.execute({ path: file }, context)
		expect(out.output).toBe('     1→one\n     2→two')
		expect(out.data).toMatchObject({ totalLines: 2, returnedLines: 2, truncated: false })
	})

	it('says an empty log is empty', async () => {
		const { jobs, context } = setup()
		const file = join(jobs, LOG)
		writeFileSync(file, '')
		const out = await ReadFileTool.execute({ path: file }, context)
		expect(out.success).toBe(true)
		expect(out.output).toMatch(/empty/)
	})

	it('reads only the end of a log larger than the tail window, and names that', async () => {
		const { jobs, context } = setup()
		const file = join(jobs, LOG)
		const filler = `${'x'.repeat(99)}\n`
		const count = Math.ceil((JOB_LOG_TAIL_BYTES + 1024 * 1024) / filler.length)
		writeFileSync(file, `${filler.repeat(count)}the-last-line\n`)
		const out = await ReadFileTool.execute({ path: file }, context)
		expect(out.success).toBe(true)
		expect(out.output).toContain('the-last-line')
		expect(out.output).toMatch(/Only the last 4\.0 MiB of this 5\.0 MiB log was read/)
	})

	it('is never reported as unchanged: a log grows while it is read', async () => {
		const { jobs, context } = setup()
		const file = join(jobs, LOG)
		writeFileSync(file, '10%\n')
		const first = await ReadFileTool.execute({ path: file }, context)
		const again = await ReadFileTool.execute({ path: file }, context)
		expect(again.output).toBe(first.output)
		expect(again.output).not.toMatch(/Unchanged/)
		writeFileSync(file, '10%\n20%\n')
		const later = await ReadFileTool.execute({ path: file }, context)
		expect(later.output).toContain('20%')
	})

	it('shows the read plainly as a row', () => {
		const { jobs } = setup()
		const call = ReadFileTool.presentCall?.({ path: join(jobs, LOG) } as never)
		expect(call).toMatchObject({ label: 'Read background job output' })
		const other = ReadFileTool.presentCall?.({ path: '/a/b.txt' } as never)
		expect(other).toMatchObject({ label: 'Read /a/b.txt' })
	})
})

describe('foldRedrawn', () => {
	it('keeps CRLF as an ordinary line end and the last non-empty redraw of the rest', () => {
		expect(foldRedrawn('a\r\nb\r\n').text).toBe('a\nb\n')
		expect(foldRedrawn('a\r\nb\r\n').redrawn).toBe(0)
		expect(foldRedrawn('1%\r2%\r3%\nok\n')).toEqual({ text: '3%\nok\n', redrawn: 1 })
		expect(foldRedrawn('1%\r2%\r\n')).toEqual({ text: '2%\n', redrawn: 1 })
		expect(foldRedrawn('plain\n')).toEqual({ text: 'plain\n', redrawn: 0 })
	})
})
