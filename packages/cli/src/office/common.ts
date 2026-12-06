import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import JSZip from 'jszip'

/** A failure the person can act on, in plain words; the entry points print it and exit 1. */
export class OfficeError extends Error {}

/** Read a spec file: JSON written by the model. */
export function readSpec(path: string): unknown {
	let text: string
	try {
		text = readFileSync(path, 'utf8')
	} catch {
		throw new OfficeError(`The description file ${path} could not be read.`)
	}
	try {
		return JSON.parse(text.replace(/^﻿/, ''))
	} catch (e) {
		throw new OfficeError(`The description file is not valid JSON: ${(e as Error).message}`)
	}
}

/** Write through a sibling file and a rename, so a failed run never leaves half a document. */
export function writeAtomic(path: string, data: Uint8Array): void {
	const tmp = join(dirname(path), `.${Math.random().toString(36).slice(2)}.tmp`)
	try {
		writeFileSync(tmp, data)
		renameSync(tmp, path)
	} catch (e) {
		rmSync(tmp, { force: true })
		const code = (e as NodeJS.ErrnoException).code
		if (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') {
			throw new OfficeError(
				`The file ${path} cannot be changed right now. It may be open in another program: close it and try again.`,
			)
		}
		if (code === 'ENOENT') throw new OfficeError(`The folder for ${path} does not exist.`)
		throw e
	}
}

export async function openZip(path: string): Promise<JSZip> {
	let bytes: Buffer
	try {
		bytes = readFileSync(path)
	} catch {
		throw new OfficeError(`The file ${path} was not found.`)
	}
	try {
		return await JSZip.loadAsync(bytes)
	} catch {
		throw new OfficeError(`${path} is not a valid Office file (it does not open as a package).`)
	}
}

export function escapeXml(text: string): string {
	return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export function unescapeXml(text: string): string {
	return text
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&amp;/g, '&')
}

/** Every part whose name matches, in a stable order (slides sort by their number). */
export function partNames(zip: JSZip, pattern: RegExp): string[] {
	return Object.keys(zip.files)
		.filter((n) => pattern.test(n))
		.sort(
			(a, b) => Number(a.match(/(\d+)\.xml$/)?.[1] ?? 0) - Number(b.match(/(\d+)\.xml$/)?.[1] ?? 0),
		)
}

/** The text of each `<a:p>` / `<w:p>` paragraph in a part, one string per paragraph. */
export function paragraphs(xml: string, tag: 'w' | 'a'): string[] {
	const out: string[] = []
	const para = new RegExp(`<${tag}:p[ >][\\s\\S]*?</${tag}:p>`, 'g')
	const run = new RegExp(`<${tag}:t(?: [^>]*)?>([\\s\\S]*?)</${tag}:t>`, 'g')
	for (const p of xml.match(para) ?? []) {
		let text = ''
		for (const m of p.matchAll(run)) text += unescapeXml(m[1] ?? '')
		out.push(text)
	}
	return out
}

/**
 * Replace text inside a package's text parts. Only text that sits inside one run is found; the
 * count says how many places changed so a caller can tell "nothing matched" from success.
 */
export async function replaceInParts(
	path: string,
	pattern: RegExp,
	tag: 'w' | 'a',
	find: string,
	replacement: string,
): Promise<number> {
	if (find === '') throw new OfficeError('The text to find is empty.')
	const zip = await openZip(path)
	const run = new RegExp(`(<${tag}:t(?: [^>]*)?>)([\\s\\S]*?)(</${tag}:t>)`, 'g')
	let count = 0
	for (const name of partNames(zip, pattern)) {
		const xml = await zip.file(name)?.async('string')
		if (xml === undefined) continue
		const next = xml.replace(run, (_all, open: string, body: string, close: string) => {
			const text = unescapeXml(body)
			if (!text.includes(find)) return _all
			count += text.split(find).length - 1
			return `${open}${escapeXml(text.split(find).join(replacement))}${close}`
		})
		if (next !== xml) zip.file(name, next)
	}
	if (count > 0) {
		writeAtomic(path, await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }))
	}
	return count
}

/** Check that every XML part parses as balanced markup; returns the first broken part, if any. */
export async function brokenPart(zip: JSZip): Promise<string | undefined> {
	for (const name of Object.keys(zip.files)) {
		if (!/\.(xml|rels)$/.test(name) || zip.files[name]?.dir) continue
		const xml = (await zip.file(name)?.async('string')) ?? ''
		const stack: string[] = []
		for (const m of xml.matchAll(/<(\/?)([A-Za-z_][\w:.-]*)[^>]*?(\/?)>/g)) {
			if (m[3] === '/') continue
			if (m[1] === '/') {
				if (stack.pop() !== m[2]) return name
			} else stack.push(m[2] ?? '')
		}
		if (stack.length > 0) return name
	}
	return undefined
}

export function outputPath(path: string | undefined, ext: string): string {
	if (!path) throw new OfficeError('Say where to save the file.')
	if (!path.toLowerCase().endsWith(ext)) {
		throw new OfficeError(`The file name must end in ${ext} (got ${path}).`)
	}
	return path
}

/** Printed to stderr whenever a helper starts: the helpers stay for one release, then go. */
export const DEPRECATION_NOTICE =
	'Deprecated: this Namzu document helper is retired and will be removed in the next major release. Use python with python-docx, openpyxl or python-pptx; the document skill shows how.'

export function say(line: string): void {
	process.stdout.write(`${line}\n`)
}

/** Run an entry point: print a plain failure instead of a stack, and exit 1. */
export async function run(main: () => Promise<void>): Promise<void> {
	// A reader that stops early (`... read f.docx | head`) closes the pipe: end quietly, no stack.
	process.stdout.on('error', (e: NodeJS.ErrnoException) => {
		if (e.code === 'EPIPE') process.exit(0)
		throw e
	})
	process.stderr.write(`${DEPRECATION_NOTICE}\n`)
	try {
		await main()
	} catch (e) {
		const message =
			e instanceof OfficeError ? e.message : `Something went wrong: ${(e as Error).message}`
		process.stderr.write(`${message}\n`)
		process.exitCode = 1
	}
}
