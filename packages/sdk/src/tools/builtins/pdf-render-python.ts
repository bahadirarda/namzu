import { spawn } from 'node:child_process'
import { readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { findPythonRuntime } from '../../runtime/python-runtime.js'

/**
 * Page pictures of a PDF from the Python the app carries for documents (pypdfium2, which the document
 * runtime already holds), so a PDF's pages render on a computer with no poppler installed. `read`
 * tries `pdftoppm` first when one is on PATH; this answers when it is not.
 */

/** The longest side of a page picture, in pixels; the same cap `pdftoppm -scale-to 4096` applies. */
const MAX_SIDE = 4096
const TIMEOUT_MS = 120_000

/** What the script prints on its last line. */
export type PdfRenderOutcome =
	| { readonly ok: true; readonly names: string[] }
	| {
			readonly ok: false
			readonly reason: 'unavailable' | 'password' | 'damaged' | 'empty' | 'range' | 'failed'
			readonly pageCount?: number
			readonly detail?: string
	  }

/**
 * Read from stdin as JSON: `{ input, out, first, last, dpi, fit }`. Prints one JSON line. Pages are
 * written as `page-<n padded to 4>.jpg` so a plain sort is page order. `fit` renders the one page `first`
 * to fit inside width x height instead.
 */
export const PDF_RENDER_SCRIPT = `
import json, os, sys
options = json.load(sys.stdin)
def done(payload, code=0):
    sys.stdout.write(json.dumps(payload) + "\\n")
    sys.exit(code)
try:
    import pypdfium2 as pdfium
except Exception as error:
    done({"error": "unavailable", "detail": str(error)}, 3)
try:
    pdf = pdfium.PdfDocument(options["input"])
except Exception as error:
    text = str(error).lower()
    done({"error": "password" if "password" in text else "damaged", "detail": str(error)}, 3)
count = len(pdf)
if count == 0:
    done({"error": "empty"}, 3)
first = options["first"]
if first > count:
    done({"error": "range", "pageCount": count}, 3)
last = min(options["last"], count)
fit = options.get("fit")
pages = []
for index in range(first - 1, last):
    page = pdf[index]
    width, height = page.get_size()
    if fit:
        scale = min(fit["width"] / width, fit["height"] / height)
    else:
        scale = min(options["dpi"] / 72.0, options["maxSide"] / max(width, height))
    picture = page.render(scale=scale).to_pil().convert("RGB")
    name = "page-%04d.jpg" % (index + 1)
    picture.save(os.path.join(options["out"], name), "JPEG", quality=85)
    pages.append(name)
done({"pages": pages, "pageCount": count})
`

export interface PdfRenderDeps {
	/** The interpreter to run, or undefined when the app carries none. */
	interpreter?: () => Promise<string | undefined>
	/** Runs the script with the JSON on stdin; stdout is returned. */
	run?: (
		interpreter: string,
		script: string,
		stdin: string,
		signal: AbortSignal,
	) => Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }>
}

async function defaultInterpreter(): Promise<string | undefined> {
	return (await findPythonRuntime())?.interpreter
}

function defaultRun(
	interpreter: string,
	script: string,
	stdin: string,
	signal: AbortSignal,
): ReturnType<NonNullable<PdfRenderDeps['run']>> {
	return new Promise((resolve) => {
		const child = spawn(interpreter, ['-I', '-B', '-c', script], {
			stdio: ['pipe', 'pipe', 'pipe'],
			windowsHide: true,
			signal,
		})
		let stdout = ''
		let stderr = ''
		let timedOut = false
		const timer = setTimeout(() => {
			timedOut = true
			child.kill('SIGKILL')
		}, TIMEOUT_MS)
		child.stdout.on('data', (chunk: Buffer) => {
			if (stdout.length < 100_000) stdout += chunk.toString('utf8')
		})
		child.stderr.on('data', (chunk: Buffer) => {
			if (stderr.length < 100_000) stderr += chunk.toString('utf8')
		})
		child.on('error', (error) => {
			clearTimeout(timer)
			resolve({ code: null, stdout, stderr: stderr || error.message, timedOut })
		})
		child.on('close', (code) => {
			clearTimeout(timer)
			resolve({ code, stdout, stderr, timedOut })
		})
		child.stdin.on('error', () => {})
		child.stdin.end(stdin)
	})
}

async function run(
	bytes: Buffer,
	directory: string,
	options: Record<string, unknown>,
	signal: AbortSignal,
	deps: PdfRenderDeps,
): Promise<PdfRenderOutcome> {
	const interpreter = await (deps.interpreter ?? defaultInterpreter)()
	if (!interpreter) return { ok: false, reason: 'unavailable' }
	const input = join(directory, 'in.pdf')
	await writeFile(input, bytes)
	const result = await (deps.run ?? defaultRun)(
		interpreter,
		PDF_RENDER_SCRIPT,
		JSON.stringify({ input, out: directory, maxSide: MAX_SIDE, ...options }),
		signal,
	)
	if (result.timedOut)
		return {
			ok: false,
			reason: 'failed',
			detail: 'Rendering the PDF took too long and was stopped.',
		}
	const line = result.stdout
		.split(/\r?\n/)
		.reverse()
		.find((text) => text.trim().startsWith('{'))
	let reply: Record<string, unknown> | undefined
	try {
		reply = line ? (JSON.parse(line) as Record<string, unknown>) : undefined
	} catch {
		reply = undefined
	}
	if (!reply)
		return { ok: false, reason: 'failed', detail: result.stderr.trim().split(/\r?\n/).at(-1) }
	if (typeof reply.error === 'string') {
		const reason = reply.error
		const pageCount = typeof reply.pageCount === 'number' ? reply.pageCount : undefined
		const detail = typeof reply.detail === 'string' ? reply.detail : undefined
		if (reason === 'password' || reason === 'damaged' || reason === 'empty' || reason === 'range')
			return {
				ok: false,
				reason,
				...(pageCount !== undefined ? { pageCount } : {}),
				...(detail ? { detail } : {}),
			}
		return { ok: false, reason: 'unavailable', ...(detail ? { detail } : {}) }
	}
	if (result.code !== 0)
		return { ok: false, reason: 'failed', detail: result.stderr.trim().split(/\r?\n/).at(-1) }
	const names = (await readdir(directory)).filter((name) => /^page-\d+\.jpg$/.test(name)).sort()
	return names.length === 0
		? { ok: false, reason: 'failed', detail: 'No pages were rendered.' }
		: { ok: true, names }
}

/** Pages `first` to `last` of `bytes` as JPEG files in `directory`, named `page-NNNN.jpg`. */
export function renderPdfPagesWithPython(
	bytes: Buffer,
	first: number,
	last: number | undefined,
	directory: string,
	dpi: number,
	signal: AbortSignal,
	deps: PdfRenderDeps = {},
): Promise<PdfRenderOutcome> {
	return run(
		bytes,
		directory,
		{ first, last: last !== undefined && Number.isFinite(last) ? last : 1_000_000, dpi },
		signal,
		deps,
	)
}

/** One page re-rendered to fit inside `width` x `height`; the JPEG file's name is returned. */
export async function renderPdfPageFittedWithPython(
	bytes: Buffer,
	page: number,
	width: number,
	height: number,
	directory: string,
	signal: AbortSignal,
	deps: PdfRenderDeps = {},
): Promise<string | undefined> {
	const outcome = await run(
		bytes,
		directory,
		{ first: page, last: page, dpi: 72, fit: { width, height } },
		signal,
		deps,
	)
	return outcome.ok
		? outcome.names.find((name) => name === `page-${String(page).padStart(4, '0')}.jpg`)
		: undefined
}
