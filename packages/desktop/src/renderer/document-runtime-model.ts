import type {
	DocumentRuntimeCheck,
	DocumentRuntimeFailure,
	DocumentRuntimeStatus,
} from '../shared/document-runtime-protocol.js'

export interface DocumentRuntimeRowView {
	title: string
	description: string
	/** `Installed · 3.12.14 · 22 libraries (+2 added)`, or `Missing`. */
	status: string
	tone: 'ok' | 'neutral' | 'error'
	/** The plain result of a check the person asked for. */
	note?: string
	noteTone?: 'ok' | 'error'
	busy: boolean
	/** The button reads this while it is busy. */
	busyLabel?: string
	buttonLabel: string
}

const REASONS: Record<DocumentRuntimeFailure, string> = {
	missing: 'The Python that comes with Namzu was not found. Reinstall Namzu to bring it back.',
	timeout:
		'Python did not answer in time. Your computer may be busy scanning it. Check again in a moment.',
	import: 'One of the libraries that come with Python does not load. Reinstall Namzu to repair it.',
	start: 'Python does not start on this computer. Reinstall Namzu to repair it.',
}

/** What the row says about itself, in one place. */
export const PYTHON_ROW_TITLE = 'Python'
export const PYTHON_ROW_DESCRIPTION =
	"Comes with Namzu. Used for documents, data work and scripts; extra packages you or Namzu add go into Namzu's own folder."
export const PYTHON_CHECK_BUTTON = 'Check'

function checkNote(check: DocumentRuntimeCheck): Pick<DocumentRuntimeRowView, 'note' | 'noteTone'> {
	if (check.ok) return { note: 'Checked: Python starts and every library loads.', noteTone: 'ok' }
	return { note: REASONS[check.reason], noteTone: 'error' }
}

export function documentRuntimeRowView(
	status: DocumentRuntimeStatus | undefined,
): DocumentRuntimeRowView {
	const base = { title: PYTHON_ROW_TITLE, description: PYTHON_ROW_DESCRIPTION }
	if (!status || status.state === 'checking')
		return {
			...base,
			status: status ? 'Checking…' : 'Looking…',
			tone: 'neutral',
			busy: true,
			busyLabel: 'Checking…',
			buttonLabel: PYTHON_CHECK_BUTTON,
		}
	if (status.state === 'missing')
		return {
			...base,
			status: 'Missing',
			tone: 'error',
			note: REASONS.missing,
			noteTone: 'error',
			busy: false,
			buttonLabel: PYTHON_CHECK_BUTTON,
		}
	const added = status.addedCount > 0 ? ` (+${status.addedCount} added)` : ''
	return {
		...base,
		status: `Installed · ${status.pythonVersion} · ${status.packageCount} libraries${added}`,
		tone: 'ok',
		...(status.check ? checkNote(status.check) : {}),
		busy: false,
		buttonLabel: PYTHON_CHECK_BUTTON,
	}
}
