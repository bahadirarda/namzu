import { describe, expect, it } from 'vitest'

import { ThreadBook } from './book.js'

describe('the thread book', () => {
	it('names a thread from its title, in lower-case words', () => {
		expect(new ThreadBook().nameFor('Speed up /search')).toBe('speed-up-search')
		expect(new ThreadBook().nameFor('Düzelt: Çağrı')).toBe('duzelt-cagri')
	})

	it('numbers a second thread with the same title and falls back for a title with no letters', () => {
		const book = new ThreadBook()
		book.add({ name: book.nameFor('Fix'), title: 'Fix', projectId: 'p', startedAt: 1 })
		expect(book.nameFor('Fix')).toBe('fix-2')
		expect(book.nameFor('???')).toBe('thread')
		// A title that is a reserved word (the lead's own name) falls back too.
		expect(book.nameFor('Lead')).toBe('thread')
	})

	it('keeps what a thread reported, and says why one failed or was stopped', () => {
		const book = new ThreadBook()
		for (const name of ['a', 'b', 'c'])
			book.add({ name, title: name, projectId: 'p', startedAt: 1 })
		book.settle('a', { state: 'completed', text: ' Done. ' })
		book.settle('b', { state: 'failed', text: 'no network' })
		book.settle('c', { state: 'cancelled' })
		expect(book.get('a')?.result).toBe('Done.')
		expect(book.get('b')?.result).toBe('It failed: no network')
		expect(book.get('c')?.result).toBe('It was stopped before it finished.')
		book.settle('zzz', { state: 'completed' })
	})
})
