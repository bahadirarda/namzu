/**
 * A notebook file (`.ipynb`, nbformat 4) read into what is shown of it: its cells and the outputs
 * saved in them. Reading is all that happens; no cell is ever run. Every list and every text is
 * cut at a bound, so a file cannot ask for an endless page.
 */
import { plainHeading } from '../document-outline.js'

export const isNotebookPath = (path: string) => /\.ipynb$/i.test(path)

export const NOTEBOOK_MAX_CELLS = 1_000
export const NOTEBOOK_MAX_OUTPUTS = 100
export const NOTEBOOK_MAX_TEXT = 100_000

export type NotebookOutput =
	| { type: 'text'; text: string }
	| { type: 'image'; src: string; number: number }
	| { type: 'html'; html: string }
	| { type: 'markdown'; markdown: string }
	| { type: 'json'; text: string }
	| { type: 'error'; name: string; message: string; traceback: string }

export interface NotebookCell {
	kind: 'code' | 'markdown' | 'raw'
	title?: string
	source: string
	/** Which run of the session made the saved outputs. */
	run?: number
	outputs: NotebookOutput[]
}

export interface Notebook {
	title?: string
	/** The language the code cells are written in, as the file names it. */
	language: string
	cells: NotebookCell[]
	/** Cells past the bound, which are not shown. */
	left: number
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	value !== null && typeof value === 'object' && !Array.isArray(value)

/** A field written as one string or as its lines. */
function joined(value: unknown): string | undefined {
	if (typeof value === 'string') return value
	return Array.isArray(value) && value.every((line) => typeof line === 'string')
		? value.join('')
		: undefined
}

const cut = (text: string) =>
	text.length > NOTEBOOK_MAX_TEXT ? `${text.slice(0, NOTEBOOK_MAX_TEXT)}\n…` : text

// The colour codes a terminal reads are not words.
// biome-ignore lint/suspicious/noControlCharactersInRegex: the escape character begins each code
const TERMINAL_CODES = /\x1b\[[0-9;?]*[ -/]*[@-~]/g
const plain = (text: string) => cut(text.replace(TERMINAL_CODES, ''))

function pictureOf(data: Record<string, unknown>): string | undefined {
	for (const mime of ['image/png', 'image/jpeg'] as const) {
		const encoded = joined(data[mime])?.replace(/\s/g, '')
		if (encoded && /^[A-Za-z0-9+/]+=*$/.test(encoded)) return `data:${mime};base64,${encoded}`
	}
	// Half a character cannot be written into an address.
	const drawing = joined(data['image/svg+xml'])?.replace(
		/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
		'\uFFFD',
	)
	// Shown as a picture, where nothing in it runs or is fetched.
	return drawing ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(drawing)}` : undefined
}

function outputOf(value: unknown, number: number): NotebookOutput | undefined {
	if (!isRecord(value)) return undefined
	if (value.output_type === 'stream') {
		const text = joined(value.text)
		return text === undefined ? undefined : { type: 'text', text: plain(text) }
	}
	if (value.output_type === 'error')
		return {
			type: 'error',
			name: typeof value.ename === 'string' ? value.ename.slice(0, 200) : 'Error',
			message: typeof value.evalue === 'string' ? plain(value.evalue) : '',
			traceback: plain(
				Array.isArray(value.traceback)
					? value.traceback.filter((line) => typeof line === 'string').join('\n')
					: (joined(value.traceback) ?? ''),
			),
		}
	if (value.output_type !== 'display_data' && value.output_type !== 'execute_result')
		return undefined
	const data = value.data
	if (!isRecord(data)) return undefined
	const src = pictureOf(data)
	if (src) return { type: 'image', src, number }
	const html = joined(data['text/html'])
	if (html?.trim()) return { type: 'html', html: cut(html) }
	const markdown = joined(data['text/markdown'])
	if (markdown?.trim()) return { type: 'markdown', markdown: cut(markdown) }
	const text = joined(data['text/plain'])
	if (text !== undefined) return { type: 'text', text: plain(text) }
	const json = data['application/json'] ?? data['application/vnd.vega.v5+json']
	return json === undefined || json === null
		? undefined
		: { type: 'json', text: cut(JSON.stringify(json, null, 2)) }
}

function headingOf(markdown: string): string | undefined {
	const line = markdown.split(/\r?\n/).find((item) => /^\s*#{1,6}\s+/.test(item))
	return line ? plainHeading(line.trim().replace(/^#{1,6}\s+/, '')) || undefined : undefined
}

function cellOf(value: unknown): NotebookCell {
	const cell = isRecord(value) ? value : {}
	const kind =
		cell.cell_type === 'code' ? 'code' : cell.cell_type === 'markdown' ? 'markdown' : 'raw'
	const source = cut(joined(cell.source) ?? '')
	const named = isRecord(cell.metadata) ? cell.metadata.title : undefined
	const title =
		(typeof named === 'string' && named.trim().slice(0, 200)) ||
		(kind === 'markdown' ? headingOf(source) : undefined)
	const outputs: NotebookOutput[] = []
	if (kind === 'code' && Array.isArray(cell.outputs)) {
		const saved: unknown[] = cell.outputs
		for (const [index, item] of saved.slice(0, NOTEBOOK_MAX_OUTPUTS).entries()) {
			const output = outputOf(item, index + 1)
			if (output) outputs.push(output)
		}
		// A run ends in its failure or its result: past the limit, the last one takes the last place.
		const last = saved.length > NOTEBOOK_MAX_OUTPUTS ? outputOf(saved.at(-1), saved.length) : null
		if (last) outputs.splice(NOTEBOOK_MAX_OUTPUTS - 1, 1, last)
	}
	return {
		kind,
		...(title ? { title } : {}),
		source,
		...(kind === 'code' && Number.isSafeInteger(cell.execution_count)
			? { run: cell.execution_count as number }
			: {}),
		outputs,
	}
}

/** The notebook in `text`; undefined when it is not one, and the file is then shown as text. */
export function parseNotebook(text: string): Notebook | undefined {
	let value: unknown
	try {
		value = JSON.parse(text.replace(/^\uFEFF/, ''))
	} catch {
		return undefined
	}
	if (!isRecord(value) || !Array.isArray(value.cells)) return undefined
	const metadata = isRecord(value.metadata) ? value.metadata : {}
	const info = isRecord(metadata.language_info) ? metadata.language_info.name : undefined
	const kernel = isRecord(metadata.kernelspec) ? metadata.kernelspec.language : undefined
	const language = [info, kernel].find(
		(name): name is string => typeof name === 'string' && /^[\w+#.-]{1,30}$/.test(name),
	)
	const title = typeof metadata.title === 'string' ? metadata.title.trim().slice(0, 200) : ''
	return {
		...(title ? { title } : {}),
		language: language ?? 'python',
		cells: value.cells.slice(0, NOTEBOOK_MAX_CELLS).map(cellOf),
		left: Math.max(0, value.cells.length - NOTEBOOK_MAX_CELLS),
	}
}

/** Source as a fenced block of Markdown, fenced by more backticks than the source holds in a row. */
export function fenced(source: string, language: string): string {
	const longest = Math.max(2, ...(source.match(/`+/g) ?? []).map((run) => run.length))
	const fence = '`'.repeat(longest + 1)
	return `${fence}${language}\n${source.replace(/\n$/, '')}\n${fence}`
}
