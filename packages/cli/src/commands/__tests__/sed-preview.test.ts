import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { buildSedPreview, withPreviews } from '../permission-preview.js'

let dir: string
beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), 'namzu-sed-preview-'))
})
afterEach(async () => {
	await removeTempDir(dir)
})
/**
 * In place with the suffix attached: read the same by GNU sed and by the BSD sed of macOS. A bare
 * `-i` is read by the one this computer has, where BSD takes the next word as the suffix, so the
 * line would have no preview for that reason alone. The SDK tests each dialect.
 */
const SED = 'sed -i.bak'
const bash = (command: string) => ({ name: 'bash', input: { command } })
const preview = (command: string) => buildSedPreview(bash(command), [dir])

it('works out the change to each file from the text it holds now', async () => {
	await writeFile(join(dir, 'a.txt'), 'foo\nbar\nfoo foo\n')
	await writeFile(join(dir, 'b.txt'), 'nothing\n')
	expect(await preview(`${SED} 's/foo/baz/g' a.txt b.txt`)).toEqual({
		files: [
			{
				path: 'a.txt',
				changedLines: 2,
				rows: [
					{ kind: 'remove', line: 1, text: 'foo' },
					{ kind: 'add', line: 1, text: 'baz' },
					{ kind: 'remove', line: 3, text: 'foo foo' },
					{ kind: 'add', line: 3, text: 'baz baz' },
				],
			},
			{ path: 'b.txt', changedLines: 0, rows: [] },
		],
		backupSuffix: '.bak',
	})
})

it('does not write, and leaves the file as it was', async () => {
	await writeFile(join(dir, 'a.txt'), 'foo\n')
	await preview(`${SED} 's/foo/baz/' a.txt`)
	const { readFile } = await import('node:fs/promises')
	expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('foo\n')
})

it('has no preview for another tool, another command, or a line it does not read', async () => {
	await writeFile(join(dir, 'a.txt'), 'foo\n')
	expect(
		await buildSedPreview({ name: 'edit', input: { command: `${SED} 's/a/b/' a.txt` } }, [dir]),
	).toBeUndefined()
	expect(await preview('ls')).toBeUndefined()
	expect(await preview(`${SED} 's/foo/baz/' a.txt | cat`)).toBeUndefined()
	expect(await preview(`${SED} 's/foo/baz/' *.txt`)).toBeUndefined()
	expect(await buildSedPreview({ name: 'bash', input: null }, [dir])).toBeUndefined()
	expect(await buildSedPreview({ name: 'bash', input: { command: 4 } }, [dir])).toBeUndefined()
})

it('has no preview when any file is missing, binary, a folder, too big or outside the roots', async () => {
	await writeFile(join(dir, 'a.txt'), 'foo\n')
	await writeFile(join(dir, 'bin'), Buffer.from([102, 111, 111, 0, 1]))
	await writeFile(join(dir, 'big'), 'foo'.repeat(400_000))
	await mkdir(join(dir, 'folder'))
	expect(await preview(`${SED} 's/foo/x/' a.txt gone.txt`)).toBeUndefined()
	expect(await preview(`${SED} 's/foo/x/' a.txt bin`)).toBeUndefined()
	expect(await preview(`${SED} 's/foo/x/' big`)).toBeUndefined()
	expect(await preview(`${SED} 's/foo/x/' folder`)).toBeUndefined()
	expect(await preview(`${SED} 's/foo/x/' ../outside.txt`)).toBeUndefined()
	expect(await preview(`${SED} 's/foo/x/' /etc/hostname`)).toBeUndefined()
})

it('does not follow a link out of the roots', async () => {
	const other = await mkdtemp(join(tmpdir(), 'namzu-sed-outside-'))
	try {
		await writeFile(join(other, 'secret.txt'), 'foo\n')
		await symlink(join(other, 'secret.txt'), join(dir, 'link.txt'))
		expect(await preview(`${SED} 's/foo/x/' link.txt`)).toBeUndefined()
	} finally {
		await removeTempDir(other)
	}
})

it('rides on the call the card is built from, beside what was there before', async () => {
	await writeFile(join(dir, 'a.txt'), 'foo\n')
	const [call] = await withPreviews(
		[
			{
				id: '1',
				name: 'bash',
				input: { command: `${SED} 's/foo/x/' a.txt` },
				isDestructive: false,
			},
		],
		[dir],
	)
	expect(call?.sedEdit?.files[0]?.rows).toHaveLength(2)
	expect(call?.preview).toBeUndefined()
	const [other] = await withPreviews(
		[{ id: '2', name: 'bash', input: { command: 'ls' }, isDestructive: false }],
		[dir],
	)
	expect(other).not.toHaveProperty('sedEdit')
})
