import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { type DiffNote, DiffNotesProvider, DiffNotesShown, useFileNotes } from './diff-notes.js'

const note: DiffNote = {
	key: 'thread',
	path: 'src/cart.ts',
	side: 'new',
	line: 4,
	shows: () => true,
	render: () => null,
}

function Lines() {
	return createElement('p', null, useFileNotes('src/cart.ts', 'uncommitted', undefined).lines)
}

const drawn = (shown: boolean) => {
	const group = { id: 'threads', notes: [note], says: () => '', previous: '', next: '' }
	const below = { shown, children: createElement(Lines) }
	const all = { group, children: createElement(DiffNotesShown, below) }
	return renderToStaticMarkup(createElement(DiffNotesProvider, all))
}

it('keeps the project’s threads and findings off an added repository’s file of the same name', () => {
	expect(drawn(true)).toBe('<p>thread@new:4</p>')
	expect(drawn(false)).toBe('<p></p>')
})
