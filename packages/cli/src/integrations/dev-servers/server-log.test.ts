import { describe, expect, it } from 'vitest'

import { viewLog } from './server-log.js'

const ordinary = (from: number, count: number) =>
	Array.from({ length: count }, (_, at) => `GET /page/${from + at} 200`)

const TRACE = [
	"TypeError: Cannot read properties of undefined (reading 'id')",
	'    at render (/app/page.js:12:7)',
	'    at async handle (/app/server.js:40:3)',
]

describe('what is read of a server’s log', () => {
	const log = [...ordinary(0, 300), ...TRACE, ...ordinary(300, 200)].join('\n')

	it('is the last fifty lines unless more is asked, and never more than two hundred', () => {
		expect(viewLog(log, {})).toEqual({ lines: ordinary(450, 50), matched: 503 })
		expect(viewLog(log, { lines: 2 }).lines).toEqual(ordinary(498, 2))
		expect(viewLog(log, { lines: 10_000 }).lines).toHaveLength(200)
	})

	it('keeps a stack trace whole in the errors-only view', () => {
		expect(viewLog(log, { errors: true })).toEqual({ lines: TRACE, matched: 3 })
	})

	it('takes the line that names a Python exception with its traceback', () => {
		const python = [
			'ready',
			'Traceback (most recent call last):',
			'  File "app.py", line 3, in <module>',
			'    main()',
			'KeyError: missing',
			'GET / 200',
		].join('\n')
		expect(viewLog(python, { errors: true }).lines).toEqual([
			'Traceback (most recent call last):',
			'  File "app.py", line 3, in <module>',
			'    main()',
			'KeyError: missing',
		])
	})

	it('removes colour codes, keeps what a redrawn line last showed, and searches any case', () => {
		const coloured = '\u001b[31mERROR\u001b[0m build\r\n10%\r50%\r100% done\n'
		expect(viewLog(coloured, {}).lines).toEqual(['ERROR build', '100% done'])
		expect(viewLog(coloured, { search: 'DONE' }).lines).toEqual(['100% done'])
		expect(viewLog(coloured, { errors: true, search: 'done' })).toEqual({ lines: [], matched: 0 })
		expect(viewLog('', {})).toEqual({ lines: [], matched: 0 })
	})
})
