import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DOCUMENT_PREVIEW_MAX_BYTES } from '../shared/document-preview-protocol.js'
import { OLE_HEADER, makeDocx, makePdf } from '../viewer/__fixtures__/make-documents.js'
import { readProjectDocument } from './document-preview.js'
import { ProjectPathError } from './project-files.js'

let root: string
let outside: string
beforeEach(async () => {
	const base = await mkdtemp(join(tmpdir(), 'namzu-docprev-'))
	root = join(base, 'project')
	outside = join(base, 'elsewhere')
	await mkdir(root, { recursive: true })
	await mkdir(outside, { recursive: true })
})
afterEach(() => rm(join(root, '..'), { recursive: true, force: true }))

describe('reading a document for the viewer', () => {
	it('returns the bytes of a document inside the folder', async () => {
		const docx = await makeDocx()
		await writeFile(join(root, 'a.docx'), docx)
		const read = await readProjectDocument(root, 'a.docx')
		expect(read.kind).toBe('document')
		if (read.kind !== 'document') return
		expect(read.format).toBe('docx')
		expect(read.name).toBe('a.docx')
		expect(Array.from(read.bytes.subarray(0, 4))).toEqual([0x50, 0x4b, 3, 4])
		expect(read.size).toBe(docx.length)
	})

	it('reads a PDF in a subfolder', async () => {
		await mkdir(join(root, 'out'))
		await writeFile(join(root, 'out', 'r.pdf'), makePdf())
		const read = await readProjectDocument(root, 'out/r.pdf')
		expect(read).toMatchObject({ kind: 'document', format: 'pdf' })
	})

	it('reads delimited text as a table source', async () => {
		await writeFile(join(root, 'd.csv'), 'a,b\n1,2\n')
		expect(await readProjectDocument(root, 'd.csv')).toMatchObject({
			kind: 'document',
			format: 'csv',
		})
	})

	it('refuses every way out of the folder', async () => {
		await writeFile(join(outside, 'secret.docx'), await makeDocx())
		await symlink(join(outside, 'secret.docx'), join(root, 'link.docx'))
		for (const path of [
			'../elsewhere/secret.docx',
			join(outside, 'secret.docx'),
			'link.docx',
			'/etc/passwd',
			'~/a.docx',
			'..\\x.docx',
		])
			await expect(readProjectDocument(root, path)).rejects.toBeInstanceOf(ProjectPathError)
	})

	it('refuses .git and control characters', async () => {
		await mkdir(join(root, '.git'))
		await writeFile(join(root, '.git', 'x.docx'), await makeDocx())
		await expect(readProjectDocument(root, '.git/x.docx')).rejects.toBeInstanceOf(ProjectPathError)
		await expect(readProjectDocument(root, 'a\u0000.docx')).rejects.toBeInstanceOf(ProjectPathError)
	})

	it('refuses a file over the size limit with a plain sentence', async () => {
		await writeFile(join(root, 'big.pdf'), Buffer.alloc(DOCUMENT_PREVIEW_MAX_BYTES + 1, 0x25))
		const read = await readProjectDocument(root, 'big.pdf')
		expect(read).toEqual({ kind: 'refused', reason: expect.stringContaining('too large') })
	})

	it('refuses an old or password-protected Office file, whatever its name', async () => {
		await writeFile(join(root, 'locked.docx'), OLE_HEADER)
		const read = await readProjectDocument(root, 'locked.docx')
		expect(read).toEqual({ kind: 'refused', reason: expect.stringContaining('password') })
		await writeFile(join(root, 'old.doc'), OLE_HEADER)
		expect(await readProjectDocument(root, 'old.doc')).toMatchObject({ kind: 'refused' })
	})

	it('refuses a file that is not what its name says', async () => {
		await writeFile(join(root, 'fake.pdf'), 'just words')
		await writeFile(join(root, 'swap.docx'), makePdf())
		await writeFile(join(root, 'zip.csv'), Buffer.from([0x50, 0x4b, 3, 4]))
		for (const name of ['fake.pdf', 'swap.docx', 'zip.csv'])
			expect(await readProjectDocument(root, name)).toMatchObject({ kind: 'refused' })
	})

	it('refuses a name the viewer does not draw', async () => {
		await writeFile(join(root, 'a.bin'), 'x')
		expect(await readProjectDocument(root, 'a.bin')).toMatchObject({ kind: 'refused' })
	})

	it('never puts a path in a refusal', async () => {
		await writeFile(join(root, 'locked.docx'), OLE_HEADER)
		await writeFile(join(root, 'fake.pdf'), 'x')
		for (const name of ['locked.docx', 'fake.pdf']) {
			const read = await readProjectDocument(root, name)
			expect(JSON.stringify(read)).not.toContain(root)
			expect(JSON.stringify(read)).not.toContain(name)
		}
	})
})
