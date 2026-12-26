import type {
	DocumentRuntimeCheck,
	DocumentRuntimeFailure,
	DocumentRuntimeStatus,
	PythonInstallFailure,
} from '../shared/document-runtime-protocol.js'

export interface DocumentRuntimeRowView {
	title: string
	description: string
	/** `Installed · 3.12.14 · 22 libraries (+2 added)`, `Downloading… 40%`, or `Missing`. */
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

/** The same results for a Python that did not come with this copy: reinstalling cannot help it. */
const EXTERNAL_REASONS: Record<DocumentRuntimeFailure, string> = {
	missing: 'Python was not found on this computer.',
	timeout: REASONS.timeout,
	import: 'One of the Python libraries does not load.',
	start: 'Python does not start on this computer.',
}

const INSTALL_FAILURES: Record<PythonInstallFailure, string> = {
	network: 'The download did not finish. Check your internet connection.',
	checksum: 'The downloaded file was damaged or not the expected one.',
	disk: 'Python could not be saved. Check the free space on your disk.',
	unpack: 'The downloaded file could not be unpacked.',
	unsupported: 'There is no Python download for this computer.',
}

/** What the row says about itself, in one place. */
export const PYTHON_ROW_TITLE = 'Python'
export const PYTHON_ROW_DESCRIPTION =
	"Comes with Namzu. Used for documents, data work and scripts; extra packages you or Namzu add go into Namzu's own folder."
export const PYTHON_EXTERNAL_DESCRIPTION =
	"Used for documents, data work and scripts; extra packages you or Namzu add go into Namzu's own folder."
export const PYTHON_CHECK_BUTTON = 'Check'

/** Whether the status is about a Python that did not come with this copy of the app. */
function isExternal(status: DocumentRuntimeStatus): boolean {
	if (status.state === 'installed') return status.source !== 'bundled'
	if (status.state === 'installing' || status.state === 'failed') return true
	return status.external === true
}

/** What the row holds between pressing Check and its answer. */
export function checkingStatus(previous: DocumentRuntimeStatus | undefined): DocumentRuntimeStatus {
	return {
		state: 'checking',
		...(previous && isExternal(previous) ? { external: true as const } : {}),
	}
}

/**
 * Whether the status can still change by itself while the row is on screen: a check is running, or
 * a Python that does not come with this copy is not there yet.
 */
export function statusMayChange(status: DocumentRuntimeStatus): boolean {
	return status.state !== 'installed' && (status.state === 'checking' || isExternal(status))
}

function checkNote(
	check: DocumentRuntimeCheck,
	external: boolean,
): Pick<DocumentRuntimeRowView, 'note' | 'noteTone'> {
	if (check.ok) return { note: 'Checked: Python starts and every library loads.', noteTone: 'ok' }
	return { note: (external ? EXTERNAL_REASONS : REASONS)[check.reason], noteTone: 'error' }
}

export function documentRuntimeRowView(
	status: DocumentRuntimeStatus | undefined,
): DocumentRuntimeRowView {
	const external = status !== undefined && isExternal(status)
	const base = {
		title: PYTHON_ROW_TITLE,
		description: external ? PYTHON_EXTERNAL_DESCRIPTION : PYTHON_ROW_DESCRIPTION,
	}
	if (!status || status.state === 'checking')
		return {
			...base,
			status: status ? 'Checking…' : 'Looking…',
			tone: 'neutral',
			busy: true,
			busyLabel: 'Checking…',
			buttonLabel: PYTHON_CHECK_BUTTON,
		}
	if (status.state === 'installing') {
		const step = status.phase === 'downloading' ? 'Downloading…' : 'Unpacking…'
		return {
			...base,
			status: status.percent === undefined ? step : `${step} ${status.percent}%`,
			tone: 'neutral',
			note: 'Namzu is getting Python in the background.',
			busy: true,
			busyLabel: 'Installing…',
			buttonLabel: PYTHON_CHECK_BUTTON,
		}
	}
	if (status.state === 'failed')
		return {
			...base,
			status: status.reason === 'unsupported' ? 'Not available' : 'Install failed',
			tone: 'error',
			...(status.reason
				? { note: INSTALL_FAILURES[status.reason], noteTone: 'error' as const }
				: {}),
			busy: false,
			buttonLabel: PYTHON_CHECK_BUTTON,
		}
	if (status.state === 'missing')
		return {
			...base,
			status: 'Missing',
			tone: 'error',
			...(external ? {} : { note: REASONS.missing, noteTone: 'error' as const }),
			busy: false,
			buttonLabel: PYTHON_CHECK_BUTTON,
		}
	const added = status.addedCount > 0 ? ` (+${status.addedCount} added)` : ''
	return {
		...base,
		status: `Installed · ${status.pythonVersion} · ${status.packageCount} libraries${added}`,
		tone: 'ok',
		...(status.check ? checkNote(status.check, external) : {}),
		busy: false,
		buttonLabel: PYTHON_CHECK_BUTTON,
	}
}
