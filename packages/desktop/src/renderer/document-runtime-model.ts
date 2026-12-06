import type {
	DocumentRuntimeFailure,
	DocumentRuntimeStatus,
} from '../shared/document-runtime-protocol.js'

export interface DocumentRuntimeRowView {
	title: string
	/** `Python 3.12.14 · 22 libraries · 2 added`, only when it is known. */
	versions?: string
	status: string
	tone: 'ok' | 'neutral' | 'error'
	/** The plain reason, only when it does not work. */
	note?: string
	busy: boolean
}

const REASONS: Record<DocumentRuntimeFailure, string> = {
	missing:
		'The document programs that come with Namzu were not found. Reinstall Namzu to bring them back.',
	timeout: 'Python took too long to start. Check again in a moment.',
	import: 'One of the document libraries does not load. Reinstall Namzu to repair it.',
	start: 'Python does not start on this computer. Reinstall Namzu to repair it.',
}

export function documentRuntimeRowView(
	status: DocumentRuntimeStatus | undefined,
): DocumentRuntimeRowView {
	const title = 'Python for documents'
	if (!status || status.state === 'checking')
		return { title, status: 'Checking…', tone: 'neutral', busy: true }
	if (status.state === 'ready')
		return {
			title,
			versions: `Python ${status.pythonVersion} · ${status.packageCount} libraries${
				status.addedCount > 0 ? ` · ${status.addedCount} added` : ''
			}`,
			status: 'Ready',
			tone: 'ok',
			busy: false,
		}
	return { title, status: 'Not working', tone: 'error', note: REASONS[status.reason], busy: false }
}
