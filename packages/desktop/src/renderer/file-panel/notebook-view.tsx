import { useMemo } from 'react'
import { ChevronRightIcon } from '../icons.js'
import { type DocumentOptions, MarkdownContent } from '../message.js'
import { type Notebook, type NotebookCell, type NotebookOutput, fenced } from './notebook.js'
import './notebook-view.css'

// Nothing runs in the frame and nothing is fetched into it; only what the file itself holds draws.
const HTML_POLICY =
	"default-src 'none'; base-uri 'none'; connect-src 'none'; form-action 'none'; frame-src 'none'; img-src data:; object-src 'none'; script-src 'none'; style-src 'unsafe-inline'"

/** A saved HTML output without what could run or leave the frame. */
function frameDocument(html: string, dark: boolean): string {
	const parsed = new DOMParser().parseFromString(html, 'text/html')
	for (const element of parsed.querySelectorAll(
		'script, meta, base, link, iframe, frame, object, embed, portal',
	))
		element.remove()
	for (const element of parsed.querySelectorAll('*'))
		for (const { name, value } of [...element.attributes]) {
			const address = /^(href|src|srcset|action|formaction|poster|background|xlink:href|ping)$/i
			if (/^on/i.test(name)) element.removeAttribute(name)
			else if (address.test(name) && !/^\s*(#|data:image\/)/i.test(value))
				element.removeAttribute(name)
		}
	const styles = [...parsed.head.querySelectorAll('style')].map((style) => style.outerHTML)
	return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${HTML_POLICY}"><meta name="color-scheme" content="${dark ? 'dark' : 'light'}"><style>html,body{margin:0;background:transparent;color:CanvasText;font:13px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}body{padding:12px}img,svg,canvas,video{max-width:100%;height:auto}table{border-collapse:collapse}th,td{border:1px solid color-mix(in srgb,CanvasText 18%,transparent);padding:4px 6px}</style>${styles.join('')}</head><body>${parsed.body.innerHTML}</body></html>`
}

function RawOutput({ text }: { text: string }) {
	return (
		<details className="notebook-raw">
			<summary>Raw output</summary>
			<pre>{text}</pre>
		</details>
	)
}

function HtmlOutput({ html, dark }: { html: string; dark: boolean }) {
	const source = useMemo(() => frameDocument(html, dark), [html, dark])
	return (
		<div>
			<iframe
				className="notebook-html"
				title="Notebook HTML output"
				sandbox=""
				loading="lazy"
				srcDoc={source}
				style={{ colorScheme: dark ? 'dark' : 'light' }}
			/>
			<RawOutput text={html} />
		</div>
	)
}

function Output({
	output,
	dark,
	options,
}: { output: NotebookOutput; dark: boolean; options: DocumentOptions }) {
	switch (output.type) {
		case 'image':
			return (
				<img
					className="notebook-picture"
					src={output.src}
					alt={`Notebook output ${output.number}`}
				/>
			)
		case 'html':
			return <HtmlOutput html={output.html} dark={dark} />
		case 'markdown':
			return <MarkdownContent text={output.markdown} document={options} settled />
		case 'json':
			return <MarkdownContent text={fenced(output.text, 'json')} settled />
		case 'error': {
			const said = output.message ? `${output.name}: ${output.message}` : output.name
			return (
				<div className="notebook-error">
					<p>{said}</p>
					<RawOutput text={output.traceback ? `${said}\n${output.traceback}` : said} />
				</div>
			)
		}
		default:
			return <pre className="notebook-text">{output.text}</pre>
	}
}

const CELL_KIND = { code: 'Code', markdown: 'Markdown', raw: 'Raw' } as const

function Cell({
	cell,
	number,
	total,
	language,
	dark,
	options,
}: {
	cell: NotebookCell
	number: number
	total: number
	language: string
	dark: boolean
	options: DocumentOptions
}) {
	const title = cell.title ?? `${CELL_KIND[cell.kind]} cell ${number}`
	const empty = !cell.source.trim()
	return (
		<details className="notebook-cell" open>
			<summary>
				<ChevronRightIcon aria-hidden="true" />
				<span className="notebook-cell-title" title={title}>
					{title}
				</span>
				<span className="notebook-cell-at">
					Cell {number} of {total}
				</span>
				{cell.run !== undefined && <span className="notebook-cell-run">Run {cell.run}</span>}
			</summary>
			<div className="notebook-source">
				{empty ? (
					<p className="notebook-empty">
						Empty {cell.kind === 'markdown' ? 'Markdown' : cell.kind} cell
					</p>
				) : cell.kind === 'markdown' ? (
					<MarkdownContent text={cell.source} document={options} settled />
				) : (
					<MarkdownContent
						text={fenced(cell.source, cell.kind === 'code' ? language : 'Raw')}
						settled
					/>
				)}
			</div>
			{cell.outputs.length > 0 && (
				<div className="notebook-outputs">
					{cell.outputs.map((output, index) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: an output is its place in the saved list.
						<Output key={index} output={output} dark={dark} options={options} />
					))}
				</div>
			)}
		</details>
	)
}

/** A notebook's cells with the outputs saved in them, read only. */
export function NotebookView({
	notebook,
	name,
	dark,
	options,
}: {
	notebook: Notebook
	/** The file's name, which titles a notebook that names none itself. */
	name: string
	dark: boolean
	options: DocumentOptions
}) {
	const total = notebook.cells.length + notebook.left
	return (
		<div className="notebook-view">
			<header className="notebook-header">
				<strong>{notebook.title ?? name.replace(/\.ipynb$/i, '')}</strong>
				<span>
					IPYNB · {total} {total === 1 ? 'cell' : 'cells'}
				</span>
			</header>
			{total === 0 ? (
				<p className="file-view-note">This notebook does not contain any cells</p>
			) : (
				notebook.cells.map((cell, index) => (
					<Cell
						// biome-ignore lint/suspicious/noArrayIndexKey: a cell is its place in the file.
						key={index}
						cell={cell}
						number={index + 1}
						total={total}
						language={notebook.language}
						dark={dark}
						options={options}
					/>
				))
			)}
		</div>
	)
}
