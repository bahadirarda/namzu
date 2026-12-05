import { type DocumentFormat, documentFormatOf } from '../../shared/document-preview-protocol.js'

/** What the file pane does with a file, from its name alone. */
export type PreviewKind =
	/** Drawn by the document viewer, from the bytes. */
	| { kind: 'document'; format: Exclude<DocumentFormat, 'csv'> }
	/** Text that also has a table view beside its source. */
	| { kind: 'table' }

export function previewKindOf(path: string): PreviewKind | undefined {
	const format = documentFormatOf(path)
	if (!format) return undefined
	return format === 'csv' ? { kind: 'table' } : { kind: 'document', format }
}

/** Whether the file pane offers a toggle between a drawn view and the text. */
export function hasTableView(path: string): boolean {
	return previewKindOf(path)?.kind === 'table'
}
