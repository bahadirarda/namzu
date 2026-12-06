import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ToolContext } from '../../../types/tool/index.js'
import { TURKISH_CODES, makePdf, textAt, turkishLine } from '../__fixtures__/make-pdf.js'
import { layoutItems, pdfText } from '../pdf-text.js'
import { ReadFileTool } from '../read-file.js'

function makeContext(workingDirectory: string): ToolContext {
	return {
		sessionId: '0190a5b2-7c3d-7e4f-8a9b-0c1d2e3f4a5b' as ToolContext['sessionId'],
		turnId: '4adf3fdd-2823-4640-be0a-5d21fe28b6d2' as ToolContext['turnId'],
		workingDirectory,
		abortSignal: new AbortController().signal,
		env: {},
		log: () => {},
	}
}

function dirWith(files: Record<string, Buffer>): string {
	const dir = mkdtempSync(join(tmpdir(), 'namzu-read-pdf-js-'))
	for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body)
	return dir
}

/** A PATH with no program on it: whatever is read here, no tool answered. */
function emptyPath(): void {
	vi.stubEnv('PATH', mkdtempSync(join(tmpdir(), 'namzu-empty-path-')))
}

afterEach(() => {
	vi.unstubAllEnvs()
})

describe('read of a PDF with nothing installed', () => {
	it('returns the Turkish text of a page', async () => {
		emptyPath()
		const dir = dirWith({ 'tr.pdf': makePdf([{ body: turkishLine() }]) })
		const result = await ReadFileTool.execute({ path: 'tr.pdf' }, makeContext(dir))
		expect(result.success).toBe(true)
		expect(result.output).toContain(TURKISH_CODES)
		expect(result.output).toContain('--- Page 1 ---')
		expect(result.output).toContain('text layer only')
	})

	it('keeps the rows of a table together', async () => {
		emptyPath()
		const body =
			textAt('Name', 72, 700) +
			textAt('Total', 300, 700) +
			textAt('Ayse', 72, 680) +
			textAt('42', 300, 680)
		const dir = dirWith({ 'table.pdf': makePdf([{ body }]) })
		const result = await ReadFileTool.execute({ path: 'table.pdf' }, makeContext(dir))
		expect(result.success).toBe(true)
		const lines = (result.output ?? '').split('\n')
		const header = lines.find((line) => line.includes('Name'))
		const row = lines.find((line) => line.includes('Ayse'))
		expect(header).toMatch(/Name\s+Total/)
		expect(row).toMatch(/Ayse\s+42/)
	})

	it('reads only the pages asked for and says where the rest is', async () => {
		emptyPath()
		const pages = Array.from({ length: 12 }, (_, i) => ({
			body: textAt(`page number ${i + 1}`, 72, 700),
		}))
		const dir = dirWith({ 'long.pdf': makePdf(pages) })
		const whole = await ReadFileTool.execute({ path: 'long.pdf' }, makeContext(dir))
		expect(whole.success).toBe(false)
		expect(whole.output).toContain('12 pages')
		expect(whole.output).toContain('pages parameter')
		const part = await ReadFileTool.execute({ path: 'long.pdf', pages: '3-4' }, makeContext(dir))
		expect(part.success).toBe(true)
		expect(part.output).toContain('--- Page 3 ---\npage number 3')
		expect(part.output).toContain('--- Page 4 ---\npage number 4')
		expect(part.output).not.toContain('page number 5')
		expect(part.output).toContain('pages: "5-6"')
		const outside = await ReadFileTool.execute({ path: 'long.pdf', pages: '13' }, makeContext(dir))
		expect(outside.success).toBe(false)
		expect(outside.output).toContain('the PDF has 12 pages')
	})

	it('says a scanned PDF cannot be read here, without a tool', async () => {
		emptyPath()
		const dir = dirWith({ 'scan.pdf': makePdf([{}]) })
		const result = await ReadFileTool.execute({ path: 'scan.pdf' }, makeContext(dir))
		expect(result.success).toBe(false)
		expect(result.output).toContain('scanned or image-only')
		expect(result.output).toContain('pdftoppm')
	})

	it('reports a damaged PDF in one line', async () => {
		emptyPath()
		const dir = dirWith({ 'bad.pdf': Buffer.from('%PDF-1.4\nnot a pdf at all\n') })
		const result = await ReadFileTool.execute({ path: 'bad.pdf' }, makeContext(dir))
		expect(result.success).toBe(false)
		expect(result.output).toContain('corrupted or invalid')
	})
})

describe('pdfText', () => {
	it('counts pages without reading any', async () => {
		const read = await pdfText(makePdf([{}, {}, {}]), 1, 0)
		expect(read.ok && read.read.totalPages).toBe(3)
		expect(read.ok && read.read.pages).toEqual([])
	})

	it('names a damaged file', async () => {
		const read = await pdfText(Buffer.from('%PDF-1.4\nnothing\n'), 1, 1)
		expect(read.ok).toBe(false)
		expect(!read.ok && read.reason).toBe('invalid')
	})
})

describe('layoutItems', () => {
	const item = (str: string, x: number, y: number) => ({ str, transform: [12, 0, 0, 12, x, y] })

	it('orders lines top to bottom and cells left to right', () => {
		const text = layoutItems([item('B', 200, 100), item('low', 10, 50), item('A', 10, 100)])
		expect(text.split('\n')).toEqual([expect.stringMatching(/^A\s+B$/), 'low'])
	})

	it('puts a space between words that arrive as separate items', () => {
		expect(layoutItems([item('one', 10, 100), item('two', 32, 100)])).toBe('one two')
	})
})
