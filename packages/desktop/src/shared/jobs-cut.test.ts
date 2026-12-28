import { expect, it } from 'vitest'

import { threadNewsLine } from './thread-news.js'
import { readJobsCut } from './workflow-protocol.js'

/** The line that names a conversation's cut-off commands as it opens. */

const read = (commands: unknown) => readJobsCut({ sessionId: 'conversation', commands })

it('reads a notice as a line that names each command', () => {
	const notice = read(['make all', 'npm run dev'])
	expect(notice).toEqual({
		sessionId: 'conversation',
		news: { event: 'cut', title: '“make all”, “npm run dev”' },
	})
	expect(threadNewsLine(notice?.news as never, 'Thread')).toBe(
		'“make all”, “npm run dev” didn’t finish before the last session ended.',
	)
})

it('names as many whole commands as the line has room for and counts the rest', () => {
	const names = Array.from({ length: 12 }, (_, at) => `npm run a-long-task-name-${at}`)
	const title = read(names)?.news.title as string
	expect(title.length).toBeLessThanOrEqual(200)
	const [listed, more] = title.split(' and ')
	const shown = (listed as string).split(', ')
	// Six of these fit the line; a seventh would not.
	expect(shown).toEqual(names.slice(0, 6).map((name) => `“${name}”`))
	expect(more).toBe('6 more')
})

it('names one command even when it alone is longer than the room', () => {
	expect(read(['x'.repeat(190)])?.news.title).toContain('x'.repeat(190))
})

it('reads nothing from a notice that names no command or no conversation', () => {
	expect(read([])).toBeUndefined()
	expect(read(['', 7])).toBeUndefined()
	expect(read('make all')).toBeUndefined()
	expect(readJobsCut({ commands: ['make all'] })).toBeUndefined()
	expect(readJobsCut(null)).toBeUndefined()
})
