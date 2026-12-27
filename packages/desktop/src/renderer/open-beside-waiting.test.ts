import { expect, it } from 'vitest'
import type { OpenBesideTarget } from '../shared/protocol.js'
import { keepOpenBeside } from './open-beside-waiting.js'

it('is kept only by a window that holds the conversation', () => {
	const waiting = new Map<string, OpenBesideTarget[]>()
	keepOpenBeside(waiting, 'other', { terminal: true }, false)
	expect(waiting.size).toBe(0)
	keepOpenBeside(waiting, 'other', { terminal: true }, true)
	expect(waiting.get('other')).toEqual([{ terminal: true }])
})

it('keeps one of each asking, the latest, however often it is repeated', () => {
	const waiting = new Map<string, OpenBesideTarget[]>()
	const ask = (target: OpenBesideTarget) => keepOpenBeside(waiting, 'a', target, true)
	ask({ terminal: true })
	ask({ changes: true })
	ask({ file: 'one.ts', line: 1 })
	ask({ file: 'two.ts' })
	ask({ terminal: true })
	ask({ changes: true })
	ask({ file: 'one.ts', line: 9 })
	expect(waiting.get('a')).toEqual([
		{ file: 'two.ts' },
		{ terminal: true },
		{ changes: true },
		{ file: 'one.ts', line: 9 },
	])
})
