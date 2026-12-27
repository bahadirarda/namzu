import { createRuntimeContextMessage, formatJobExitNotice } from '@namzu/sdk'
import { describe, expect, it } from 'vitest'

import { endedBackgroundRow, endedJobsInMessages, jobExitRow, jobLabel } from '../job-exit-row.js'
import { noticeDisplay } from '../notice-display.js'
import { tokenColor } from '../theme.js'

describe('the row for a finished background command', () => {
	it('says finished in green with the runtime', () => {
		expect(
			jobExitRow({ command: 'npm test', status: 'exited', exitCode: 0, runtimeMs: 12_000 }),
		).toEqual({
			text: 'Background command "npm test" finished (exit code 0)',
			color: tokenColor('status.ok'),
			meta: '12s',
		})
	})

	it('says failed with the exit code in red', () => {
		const row = jobExitRow({ command: 'make', status: 'exited', exitCode: 2 })
		expect(row.text).toBe('Background command "make" failed with exit code 2')
		expect(row.color).toBe(tokenColor('status.error'))
		expect(row.meta).toBeUndefined()
	})

	it('names a signal when there is no exit code', () => {
		expect(jobExitRow({ command: 'x', status: 'exited', signal: 'SIGSEGV' }).text).toContain(
			'failed with signal SIGSEGV',
		)
	})

	it('does not call an exit that answers a failure, live or read back', () => {
		const ended = {
			id: 'b0000abcd',
			command: 'rg TODO',
			status: 'exited' as const,
			exitCode: 1,
			exitNote: 'No matches found',
		}
		const row = jobExitRow(ended)
		expect(row).toMatchObject({
			text: 'Background command "rg TODO" finished (exit code 1)',
			color: tokenColor('status.ok'),
		})
		// The row of the call that started it says the same once the job has ended.
		const launch = {
			role: 'system' as const,
			content: '',
			shell: { jobId: ended.id, background: true, command: 'rg TODO' },
		} as unknown as Parameters<typeof endedBackgroundRow>[0]
		expect(endedBackgroundRow(launch, ended).shell).toMatchObject({
			note: 'Finished in the background',
		})
		expect(endedBackgroundRow(launch, ended).shell).not.toHaveProperty('failed')
		// What the model is told says it completed, and a reopened conversation reads the same.
		const notice = formatJobExitNotice(ended)
		expect(notice).toContain('status="completed"')
		const saved = createRuntimeContextMessage(notice, 'job-exit', [
			{ kind: 'job-exit', jobIds: [ended.id] },
		])
		expect(endedJobsInMessages([saved]).get(ended.id)).toMatchObject({
			exitCode: 1,
			exitNote: 'No matches found',
		})
		expect(
			noticeDisplay('Background job b0000abcd (rg TODO) exited with code 1 (No matches found).')
				.label,
		).toBe(row.text)
	})

	it('says stopped in yellow', () => {
		const row = jobExitRow({ command: 'sleep 99', status: 'killed' })
		expect(row.text).toBe('Background command "sleep 99" was stopped')
		expect(row.color).toBe(tokenColor('status.warn'))
	})

	it('shows only the first line of a long or multi-line command', () => {
		const multi = jobExitRow({ command: 'echo a\necho b', status: 'exited', exitCode: 0 }).text
		expect(multi).toContain('"echo a…"')
		expect(jobExitRow({ command: 'x'.repeat(200), status: 'exited', exitCode: 0 }).text).toContain(
			'…"',
		)
	})

	it('never contains a job id', () => {
		expect(jobExitRow({ command: 'ls', status: 'exited', exitCode: 0 }).text).not.toMatch(
			/\bb[0-9a-z]{8}\b/,
		)
	})
})

describe('what a background command is called', () => {
	it("uses the call's own description when it has one", () => {
		const row = jobExitRow({
			command: 'cd /tmp/some/long/project/path && npm test 2>&1 | tail -80',
			description: 'Run full test suite in background',
			status: 'exited',
			exitCode: 0,
		})
		expect(row.text).toBe(
			'Background command "Run full test suite in background" finished (exit code 0)',
		)
	})

	it('drops a leading cd into the project from the command it falls back to', () => {
		expect(jobLabel({ command: 'cd /tmp/work/proj && npm test' })).toBe('npm test')
		expect(jobLabel({ command: "cd '/tmp/my proj'; npm run build" })).toBe('npm run build')
		expect(jobLabel({ command: 'cd "/tmp/my proj" && ls -la' })).toBe('ls -la')
	})

	it('keeps a command that is only a cd, and one that has no cd', () => {
		expect(jobLabel({ command: 'cd /tmp/work' })).toBe('cd /tmp/work')
		expect(jobLabel({ command: 'make -j4' })).toBe('make -j4')
	})

	it('ignores a blank description', () => {
		expect(jobLabel({ command: 'make', description: '   ' })).toBe('make')
	})
})
