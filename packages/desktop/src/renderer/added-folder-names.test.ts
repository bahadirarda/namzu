import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DesktopApi } from '../shared/protocol.js'
import { addedFolderHolding } from './added-folders.js'
import { mentionList, mentionNames } from './composer-mention-list.js'
import { type FileListing, forgetListing, readListing } from './file-listing.js'
import { fileLinkActions } from './file-panel/file-link-actions.js'
import { prepareIndex } from './file-panel/file-search.js'
import { filterNames } from './file-panel/file-tree.js'

/**
 * A file of an added folder is searched and shown under the folder's name, and opened, copied and
 * written into the message by its whole path.
 */

const added = [
	{ path: '/work/library', label: 'library', paths: ['src/parse.ts'], folders: ['src'] },
]

afterEach(forgetListing)

describe('“@” with an added folder', () => {
	const rows = (found: Parameters<typeof mentionNames>[0], query: string) => {
		const { paths, whole } = mentionNames(found)
		const list = mentionList(
			{ state: 'ready', index: prepareIndex(paths), truncated: false, whole },
			query,
		)
		return list.kind === 'rows' ? list.rows.map((row) => [row.name, row.path]) : []
	}

	it('finds its files and writes their whole path', () => {
		expect(rows({ paths: ['app.ts'], added }, 'parse')).toEqual([
			['parse.ts', '/work/library/src/parse.ts'],
		])
		expect(rows({ paths: ['app.ts'], added }, 'app')).toEqual([['app.ts', 'app.ts']])
	})

	it('keeps a name the project has for the project’s own file', () => {
		const found = { paths: ['library/src/parse.ts'], added }
		expect(rows(found, 'parse').map(([, path]) => path)).toEqual(
			expect.arrayContaining(['library/src/parse.ts', '/work/library/src/parse.ts']),
		)
		expect(filterNames(found).whole.get('/work/library/src/parse.ts')).toBe(
			'/work/library/src/parse.ts',
		)
	})
})

it('looks through an added folder in the Files filter', () => {
	const found = filterNames({ paths: ['app.ts'], added })
	expect(found.paths).toEqual(['app.ts', 'library/src/parse.ts'])
	expect(found.whole.get('library/src/parse.ts')).toBe('/work/library/src/parse.ts')
})

it('takes a path for the innermost added folder it is in, and no other', () => {
	const folders = ['/work/library', '/work/library/vendor']
	expect(addedFolderHolding(folders, '/work/library/vendor/x.ts')).toBe('/work/library/vendor')
	expect(addedFolderHolding(folders, '/work/library/x.ts')).toBe('/work/library')
	expect(addedFolderHolding(folders, '/work/library-old/x.ts')).toBeUndefined()
})

it('reads the list again when only an added folder changed', async () => {
	const listing = (paths: string[]): FileListing => ({
		root: '/work/app',
		paths: ['app.ts'],
		truncated: false,
		added: [{ path: '/work/library', label: 'library', paths, folders: [] }],
	})
	const first = await readListing('project', Promise.resolve(listing(['a.ts'])))
	expect(await readListing('project', Promise.resolve(listing(['a.ts'])))).toBe(first)
	const next = await readListing('project', Promise.resolve(listing(['a.ts', 'b.ts'])))
	expect(next.added?.[0]?.paths).toEqual(['a.ts', 'b.ts'])
})

it('copies the whole path of an added file, which has no shorter one', async () => {
	const copyText = vi.fn(async () => {})
	const actions = fileLinkActions(
		{
			path: '/work/library/src/parse.ts',
			absolute: true,
			projectId: 'p',
			root: '/work/app',
			editors: [],
		},
		{ copyText } as unknown as DesktopApi,
		() => {},
	)
	expect(actions.map((action) => action.id)).toEqual(['copy-path'])
	actions[0]?.run()
	await vi.waitFor(() => expect(copyText).toHaveBeenCalled())
	expect(copyText).toHaveBeenCalledWith('/work/library/src/parse.ts')
})
