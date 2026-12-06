import { describe, expect, it } from 'vitest'
import { fileKind } from './file-kind.js'

describe('fileKind', () => {
	it.each([
		['data/out.json', 'json'],
		['src\\app.TS', 'code'],
		['notes.md', 'text'],
		['table.csv', 'table'],
		['sheet.xlsx', 'table'],
		['shot.PNG', 'image'],
		['paper.pdf', 'document'],
		['deck.pptx', 'slides'],
		['page.html', 'web'],
		['bundle.tar', 'archive'],
		['clip.mp4', 'video'],
		['song.mp3', 'audio'],
		['Makefile', 'other'],
		['dir.d/Makefile', 'other'],
		['.gitignore', 'other'],
		['x.unknown', 'other'],
	])('%s is %s', (path, kind) => {
		expect(fileKind(path)).toBe(kind)
	})
})
