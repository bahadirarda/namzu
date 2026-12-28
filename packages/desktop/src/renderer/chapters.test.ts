import { describe, expect, it } from 'vitest'
import {
	changeChapters,
	chapterTitle,
	orderedChapters,
	readChapters,
	renameChapter,
	toggleChapter,
	withoutLeftOut,
} from './chapters.js'
import { ViewStateStorage } from './view-state.js'

describe('a chapter takes its name from the reply', () => {
	it('uses the first line of words without its marks, cut at 40 letters', () => {
		expect(chapterTitle('\n## The plan\nmore')).toBe('The plan')
		expect(chapterTitle('1. **First** step')).toBe('First step')
		expect(chapterTitle('- an item')).toBe('an item')
		expect(chapterTitle('a'.repeat(50))).toBe(`${'a'.repeat(40)}…`)
		expect(chapterTitle('   ')).toBe('Untitled')
	})
})

describe('pinning replies', () => {
	const reply = { id: 'a1', text: 'Set up the project' }

	it('pins, and takes the same pin off again', () => {
		const pinned = toggleChapter([], reply)
		expect(pinned).toEqual([{ id: 'a1', title: 'Set up the project' }])
		expect(toggleChapter(pinned, reply)).toEqual([])
	})

	it('tells two parts of one message apart', () => {
		const both = toggleChapter(toggleChapter([], { ...reply, part: 'p1' }), {
			...reply,
			part: 'p2',
		})
		expect(both).toHaveLength(2)
	})

	it('finds a pin again when the reply read back has no part to its name', () => {
		const pinned = toggleChapter([], { ...reply, part: 'p1' })
		expect(orderedChapters(pinned, [{ id: 'a1' }], false)).toEqual(pinned)
		expect(toggleChapter(pinned, reply)).toEqual([])
	})

	it('renames, and keeps the name when the new one is empty', () => {
		const pinned = toggleChapter([], reply)
		expect(renameChapter(pinned, 'a1', ' Setup ')[0]?.title).toBe('Setup')
		expect(renameChapter(pinned, 'a1', '  ')[0]?.title).toBe('Set up the project')
	})

	it('lists them as the conversation orders them, those in pages not read first', () => {
		const chapters = [
			{ id: 'c', title: 'c' },
			{ id: 'a', title: 'a' },
			{ id: 'b', title: 'b' },
		]
		const loaded = [{ id: 'b' }, { id: 'c' }]
		expect(orderedChapters(chapters, loaded, true).map((chapter) => chapter.id)).toEqual([
			'a',
			'b',
			'c',
		])
		// With the whole history read, a reply that is not in it is gone.
		expect(orderedChapters(chapters, loaded, false).map((chapter) => chapter.id)).toEqual([
			'b',
			'c',
		])
	})

	it('keeps the earlier pin when a row drawn before it pins another', () => {
		const storage = new ViewStateStorage()
		// Both presses come from rows drawn while nothing was pinned.
		changeChapters(storage, 's', (kept) => toggleChapter(kept, reply))
		changeChapters(storage, 's', (kept) => toggleChapter(kept, { id: 'a2', text: 'Ship it' }))
		const kept = readChapters(storage.getItem('namzu.conversation.chapters:s'))
		expect(kept.map((chapter) => chapter.id)).toEqual(['a1', 'a2'])
		changeChapters(storage, 's', () => [])
		expect(storage.getItem('namzu.conversation.chapters:s')).toBeNull()
	})

	it('reads only what is a chapter', () => {
		expect(readChapters('nonsense')).toEqual([])
		expect(readChapters(JSON.stringify([{ id: 'a', title: 't' }, { id: 1 }]))).toEqual([
			{ id: 'a', title: 't' },
		])
	})
})

it('lists no chapter whose reply is held and not drawn', () => {
	const chapters = [
		{ id: 'a1', title: 'First' },
		{ id: 'a2', title: 'Second' },
		{ id: 'a0', title: 'On a page not read' },
	]
	expect(
		withoutLeftOut(chapters, [{ id: 'a1' }, { id: 'a2' }], [{ id: 'a1' }]).map((one) => one.id),
	).toEqual(['a1', 'a0'])
})
