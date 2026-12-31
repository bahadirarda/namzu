import { chmod, mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ProjectFiles } from './project-files.js'
import { outputDocumentPath, readProjectOrOutput } from './project-output-read.js'

async function setup() {
	const base = await mkdtemp(join(tmpdir(), 'outpath-'))
	const root = join(base, 'proj')
	const elsewhere = join(base, 'elsewhere')
	await mkdir(join(root, 'out'), { recursive: true })
	await mkdir(elsewhere)
	await writeFile(join(root, 'out', 'a.json'), '{"a":1}')
	await writeFile(join(elsewhere, 'made.json'), '{"m":1}')
	await writeFile(join(elsewhere, 'secret.json'), '{"s":1}')
	await symlink(elsewhere, join(root, 'link'))
	await symlink(root, join(base, 'alias'))
	return { base, root, elsewhere }
}
const files = new ProjectFiles()
const text = (content: { text?: string }) => content.text
const none = () => []

describe('reading an output through the Files pane', () => {
	it('reads an absolute path inside the project', async () => {
		const { root } = await setup()
		expect(text(await readProjectOrOutput(root, join(root, 'out', 'a.json'), files, none))).toBe(
			'{"a":1}',
		)
	})
	it('reads a path spelled through another route to the same folder', async () => {
		const { base, root } = await setup()
		const viaAlias = join(base, 'alias', 'out', 'a.json')
		expect(text(await readProjectOrOutput(root, viaAlias, files, none))).toBe('{"a":1}')
		expect(text(await readProjectOrOutput(root, `${root}/out/./x/../a.json`, files, none))).toBe(
			'{"a":1}',
		)
	})
	it('still reads a relative path', async () => {
		const { root } = await setup()
		expect(text(await readProjectOrOutput(root, 'out/a.json', files, none))).toBe('{"a":1}')
	})
	it('refuses a traversal and a link out', async () => {
		const { root, elsewhere } = await setup()
		await expect(
			readProjectOrOutput(root, '../elsewhere/secret.json', files, none),
		).rejects.toThrow()
		await expect(readProjectOrOutput(root, 'link/secret.json', files, none)).rejects.toThrow()
		await expect(
			readProjectOrOutput(root, join(elsewhere, 'secret.json'), files, none),
		).rejects.toThrow('not inside this project')
		await expect(
			readProjectOrOutput(root, join(root, 'link', 'secret.json'), files, none),
		).rejects.toThrow('not inside this project')
	})
	it('reads a file outside the folder only when the conversation made it', async () => {
		const { root, elsewhere } = await setup()
		const made = join(elsewhere, 'made.json')
		const access = () => [{ root, written: [made] }]
		expect(text(await readProjectOrOutput(root, made, files, access))).toBe('{"m":1}')
		await expect(
			readProjectOrOutput(root, join(elsewhere, 'secret.json'), files, access),
		).rejects.toThrow('not inside this project')
	})
	it('says plainly when the file is gone', async () => {
		const { root } = await setup()
		await expect(
			readProjectOrOutput(root, join(root, 'out', 'no.json'), files, none),
		).rejects.toThrow('not found')
	})
	it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
		'does not call a file gone that sits in a folder it may not read',
		async () => {
			const { root } = await setup()
			await chmod(join(root, 'out'), 0o000)
			const path = join(root, 'out', 'a.json')
			try {
				await expect(readProjectOrOutput(root, path, files, none)).rejects.toThrow(
					'That path is not available.',
				)
				await expect(outputDocumentPath(root, path, none)).rejects.toThrow(
					'That path is not available.',
				)
			} finally {
				await chmod(join(root, 'out'), 0o755)
			}
		},
	)
	it('reads a file whose name merely starts with two dots, and refuses .git', async () => {
		const { root } = await setup()
		await mkdir(join(root, '..odd'))
		await writeFile(join(root, '..odd', 'a.txt'), 'odd')
		await mkdir(join(root, '.git'))
		await writeFile(join(root, '.git', 'config'), 'x')
		expect(text(await readProjectOrOutput(root, join(root, '..odd', 'a.txt'), files, none))).toBe(
			'odd',
		)
		await expect(
			readProjectOrOutput(root, join(root, '.git', 'config'), files, none),
		).rejects.toThrow()
	})
	it.skipIf(process.platform === 'win32')(
		'refuses a drive-letter path on a machine without drives',
		async () => {
			const { root } = await setup()
			await expect(readProjectOrOutput(root, 'C:\\x\\a.json', files, none)).rejects.toThrow(
				'not inside this project',
			)
		},
	)
})

describe('a document read outside the folder', () => {
	it('names the real file only when a conversation of the project handed it over', async () => {
		const { root, elsewhere } = await setup()
		const handed = join(elsewhere, 'made.json')
		const access = [{ root, written: [handed] }]
		expect(await outputDocumentPath(root, handed, () => access)).toBe(handed)
		await expect(
			outputDocumentPath(root, join(elsewhere, 'secret.json'), () => access),
		).rejects.toThrow('not inside this project')
	})
	it('leaves a relative path or one inside the folder to the project reader', async () => {
		const { root } = await setup()
		expect(await outputDocumentPath(root, 'out/a.json', none)).toBeUndefined()
		expect(await outputDocumentPath(root, join(root, 'out', 'a.json'), none)).toBeUndefined()
	})
})
