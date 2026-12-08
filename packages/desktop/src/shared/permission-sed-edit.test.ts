import { expect, it } from 'vitest'
import { readPermissionCalls } from './permission-protocol.js'

const call = (sedEdit: unknown) =>
	readPermissionCalls([
		{
			id: 'c',
			name: 'bash',
			input: { command: "sed -i 's/a/b/' f" },
			isDestructive: false,
			sedEdit,
		},
	])[0]

const good = {
	files: [
		{
			path: 'src/a.ts',
			changedLines: 1,
			rows: [
				{ kind: 'remove', line: 3, text: 'const a = 1' },
				{ kind: 'add', line: 3, text: 'const b = 1' },
			],
		},
		{ path: 'b.ts', changedLines: 0, rows: [] },
	],
	backupSuffix: '.bak',
}

it('keeps the preview of a sed edit the engine sends', () => {
	expect(call(good)?.sedEdit).toEqual(good)
})

it('keeps the count of changed lines the rows do not show', () => {
	const more = { files: [{ ...good.files[0], changedLines: 30, moreLines: 20 }] }
	expect(call(more)?.sedEdit?.files[0]?.moreLines).toBe(20)
})

it.each([
	['not an object', 'x'],
	['no files', { files: [] }],
	[
		'too many files',
		{ files: Array.from({ length: 9 }, (_, i) => ({ path: `f${i}`, changedLines: 0, rows: [] })) },
	],
	['a file without a path', { files: [{ path: '', changedLines: 0, rows: [] }] }],
	['a negative count', { files: [{ path: 'f', changedLines: -1, rows: [] }] }],
	[
		'a row of another kind',
		{ files: [{ path: 'f', changedLines: 1, rows: [{ kind: 'context', line: 1, text: 'x' }] }] },
	],
	[
		'a row without text',
		{ files: [{ path: 'f', changedLines: 1, rows: [{ kind: 'add', line: 1 }] }] },
	],
	[
		'a row too long',
		{
			files: [
				{ path: 'f', changedLines: 1, rows: [{ kind: 'add', line: 1, text: 'x'.repeat(401) }] },
			],
		},
	],
	[
		'too many rows',
		{
			files: [
				{
					path: 'f',
					changedLines: 99,
					rows: Array.from({ length: 41 }, () => ({ kind: 'add', line: 1, text: 'x' })),
				},
			],
		},
	],
])('drops a preview that is %s and keeps the call', (_name, value) => {
	const read = call(value)
	expect(read?.name).toBe('bash')
	expect(read?.sedEdit).toBeUndefined()
})

it('drops a backup suffix that is not a plain name', () => {
	expect(call({ ...good, backupSuffix: '../x' })?.sedEdit?.backupSuffix).toBeUndefined()
})
