import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ToolResultBlock } from '../../../types/message/index.js'
import type { ToolContext } from '../../../types/tool/index.js'
import { textAt } from '../__fixtures__/make-pdf.js'
import { makePdf } from '../__fixtures__/make-pdf.js'
import { PDF_RENDER_SCRIPT, type PdfRenderDeps } from '../pdf-render-python.js'
import { ReadFileTool } from '../read-file.js'
import { setPdfPythonRendererForTesting } from '../read-media.js'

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

const JPEG = Buffer.from(
	'/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAAGAAgBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AJ//Z',
	'base64',
)

/** A PATH with no program on it: no pdftoppm answers, so the document Python is the only way to render. */
function emptyPath(): void {
	vi.stubEnv('PATH', mkdtempSync(join(tmpdir(), 'namzu-empty-path-')))
}

function dirWith(files: Record<string, Buffer>): string {
	const dir = mkdtempSync(join(tmpdir(), 'namzu-read-pdf-python-'))
	for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body)
	return dir
}

/**
 * A stand-in for the document Python: it reads the same JSON the script reads and answers the way the
 * script does for a PDF of `pages` pages (writing one tiny JPEG per page into the folder it is given).
 */
function fakeRenderer(
	pages: number,
	failure?: Record<string, unknown>,
): PdfRenderDeps & { calls: Record<string, unknown>[] } {
	const calls: Record<string, unknown>[] = []
	return {
		calls,
		interpreter: async () => '/fake/runtime/python',
		run: async (_interpreter, script, stdin) => {
			expect(script).toBe(PDF_RENDER_SCRIPT)
			const options = JSON.parse(stdin) as Record<string, unknown> & {
				first: number
				last: number
				out: string
			}
			calls.push(options)
			if (failure)
				return { code: 3, stdout: `${JSON.stringify(failure)}\n`, stderr: '', timedOut: false }
			const { writeFileSync: write } = await import('node:fs')
			const last = Math.min(options.last, pages)
			const names: string[] = []
			for (let page = options.first; page <= last; page++) {
				const name = `page-${String(page).padStart(4, '0')}.jpg`
				write(join(options.out, name), JPEG)
				names.push(name)
			}
			return {
				code: 0,
				stdout: `${JSON.stringify({ pages: names, pageCount: pages })}\n`,
				stderr: '',
				timedOut: false,
			}
		},
	}
}

afterEach(() => {
	vi.unstubAllEnvs()
	setPdfPythonRendererForTesting(undefined)
})

describe('read of a PDF on a computer with no poppler but with the document Python', () => {
	const pdf = makePdf([{ body: textAt('one', 72, 700) }])

	it('renders the pages as pictures, in order, with the text layer before them', async () => {
		emptyPath()
		const renderer = fakeRenderer(3)
		setPdfPythonRendererForTesting(renderer)
		const dir = dirWith({
			'a.pdf': makePdf([
				{ body: textAt('one', 72, 700) },
				{ body: textAt('two', 72, 700) },
				{ body: textAt('three', 72, 700) },
			]),
		})
		const result = await ReadFileTool.execute({ path: 'a.pdf', pages: '2-3' }, makeContext(dir))
		expect(result.success).toBe(true)
		const blocks = result.content as readonly ToolResultBlock[]
		expect(blocks.filter((b) => b.type === 'image')).toHaveLength(2)
		const text = blocks
			.filter((b) => b.type === 'text')
			.map((b) => (b as { text: string }).text)
			.join('\n')
		expect(text).toContain('PDF pages extracted: 2 pages')
		expect(text).toContain('--- Page 2 ---')
		expect(text).not.toContain('text layer only')
		expect(renderer.calls[0]).toMatchObject({ first: 2, last: 3, dpi: 100, maxSide: 4096 })
	})

	it('reads a whole short PDF with no pages argument', async () => {
		emptyPath()
		setPdfPythonRendererForTesting(fakeRenderer(1))
		const dir = dirWith({ 'a.pdf': pdf })
		const result = await ReadFileTool.execute({ path: 'a.pdf' }, makeContext(dir))
		expect(result.success).toBe(true)
		expect((result.content as readonly ToolResultBlock[]).some((b) => b.type === 'image')).toBe(
			true,
		)
	})

	it.each([
		['password', { error: 'password' }, /password-protected/],
		['damaged', { error: 'damaged', detail: 'x' }, /corrupted or invalid/],
		['empty', { error: 'empty' }, /0 pages/],
		['range', { error: 'range', pageCount: 4 }, /outside the document \(the PDF has 4 pages\)/],
	])('says %s in plain words', async (_name, failure, message) => {
		emptyPath()
		setPdfPythonRendererForTesting(fakeRenderer(0, failure))
		const dir = dirWith({
			'a.pdf': makePdf([{ body: textAt('one', 72, 700) }, { body: textAt('two', 72, 700) }]),
		})
		const result = await ReadFileTool.execute({ path: 'a.pdf', pages: '1-2' }, makeContext(dir))
		expect(result.success).toBe(false)
		expect(result.error ?? result.output).toMatch(message)
	})

	it('falls back to the text layer with the old sentence when the app carries no Python either', async () => {
		emptyPath()
		setPdfPythonRendererForTesting({ interpreter: async () => undefined })
		const dir = dirWith({ 'a.pdf': pdf })
		const result = await ReadFileTool.execute({ path: 'a.pdf' }, makeContext(dir))
		expect(result.success).toBe(true)
		expect(result.output).toContain('text layer only')
	})

	it('says how to get page pictures when a scanned PDF has no renderer at all', async () => {
		emptyPath()
		setPdfPythonRendererForTesting({ interpreter: async () => undefined })
		const dir = dirWith({ 'scan.pdf': makePdf([{}]) })
		const result = await ReadFileTool.execute({ path: 'scan.pdf' }, makeContext(dir))
		expect(result.success).toBe(false)
		expect(result.error ?? result.output).toContain(
			"Page pictures need pdftoppm (poppler) or Namzu's own Python",
		)
		expect(result.error ?? result.output).toContain('Install poppler')
		// Not every install of the desktop app carries that Python.
		expect(result.error ?? result.output).not.toContain('desktop app')
		expect(result.error ?? result.output).not.toContain('runtime setup')
	})
})

// The real script, run by a real interpreter that has pypdfium2 and Pillow (the document runtime does).
// CI has none outside the packed app, so this runs where NAMZU_TEST_PDFIUM_PYTHON names one.
const realPython = process.env.NAMZU_TEST_PDFIUM_PYTHON
describe.skipIf(!realPython)('the render script with a real pypdfium2', () => {
	it('renders real pages, fits one to a size, and names a bad file and a page past the end', async () => {
		const { renderPdfPageFittedWithPython, renderPdfPagesWithPython } = await import(
			'../pdf-render-python.js'
		)
		const folder = mkdtempSync(join(tmpdir(), 'namzu-real-pdfium-'))
		const bytes = makePdf([{ body: textAt('one', 72, 700) }, { body: textAt('two', 72, 700) }])
		const deps: PdfRenderDeps = { interpreter: async () => realPython }
		const signal = new AbortController().signal
		const all = await renderPdfPagesWithPython(bytes, 1, undefined, folder, 100, signal, deps)
		expect(all).toEqual({ ok: true, names: ['page-0001.jpg', 'page-0002.jpg'] })
		const fitted = await renderPdfPageFittedWithPython(bytes, 2, 300, 400, folder, signal, deps)
		expect(fitted).toBe('page-0002.jpg')
		const outside = await renderPdfPagesWithPython(bytes, 5, 6, folder, 100, signal, deps)
		expect(outside).toMatchObject({ ok: false, reason: 'range', pageCount: 2 })
		const damaged = await renderPdfPagesWithPython(
			Buffer.from('not a pdf at all'),
			1,
			1,
			folder,
			100,
			signal,
			deps,
		)
		expect(damaged).toMatchObject({ ok: false, reason: 'damaged' })
		expect(spawnSync(realPython as string, ['-c', 'print(1)']).status).toBe(0)
	})
})
