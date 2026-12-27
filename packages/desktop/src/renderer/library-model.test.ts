import { expect, it } from 'vitest'
import type { LibraryFileView } from '../shared/library-protocol.js'
import { filesNamed, newestFirst } from './library-model.js'

const file = (name: string, at: string): LibraryFileView => ({
	name,
	path: `/work/${name}`,
	sessionId: 's',
	projectId: 'p',
	title: 'Weekly notes',
	at,
})
const files = [
	file('Özet.md', '2026-09-01T10:00:00.000Z'),
	file('report.pdf', '2026-09-03T10:00:00.000Z'),
]

it('searches by the file’s name only, however its letters are composed', () => {
	expect(filesNamed(files, '  özet '.normalize('NFD')).map((f) => f.name)).toEqual(['Özet.md'])
	expect(filesNamed(files, 'weekly')).toEqual([])
	expect(filesNamed(files, '   ')).toHaveLength(2)
})

it('orders by the date each row shows, newest first', () => {
	const edited = {
		...file('old.txt', '2026-08-01T00:00:00.000Z'),
		modified: '2026-10-01T00:00:00Z',
	}
	expect(newestFirst([edited, ...files]).map((f) => f.name)).toEqual([
		'report.pdf',
		'Özet.md',
		'old.txt',
	])
})
