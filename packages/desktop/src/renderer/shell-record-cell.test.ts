import { describe, expect, it } from 'vitest'
import { shellRecordCell } from './shell-record-cell.js'

describe('a command of the person drawn as a step', () => {
	it('says it is running until it ends', () => {
		expect(shellRecordCell({ command: 'ls', output: '' })).toEqual({
			command: 'ls',
			failed: false,
			note: 'Running…',
		})
	})

	it('draws its output and a code other than zero', () => {
		expect(shellRecordCell({ command: 'make', output: 'a\nb', state: 'exit 2' })).toEqual({
			command: 'make',
			failed: true,
			exitCode: 2,
			stdout: { head: 'a\nb', omitted: 0, total: 2 },
		})
		expect(shellRecordCell({ command: 'true', output: '', state: 'exit 0' })).toEqual({
			command: 'true',
			failed: false,
		})
	})

	it('says why one did not end by itself, and that its output was cut', () => {
		expect(
			shellRecordCell({ command: 'yes', output: 'y', state: 'stopped · output cut' }),
		).toMatchObject({ failed: true, status: 'Stopped before it finished', clipped: true })
		expect(shellRecordCell({ command: 'x', output: '', state: 'killed after 5s' }).status).toBe(
			'Stopped after 5s',
		)
	})
})
