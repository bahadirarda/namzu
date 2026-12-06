import type { BundledProgramStatus } from '../shared/bundled-programs-protocol.js'

export interface BundledProgramRowView {
	title: string
	status: 'Installed' | 'Missing'
	tone: 'ok' | 'error'
	/** What it is for, always shown. */
	purpose: string
	/** The plain reason, only when its files are missing. */
	note?: string
}

/** One row of "Programs Namzu works with" for a program the app carries: Installed or Missing, read from files; nothing is started. */
export function bundledProgramRowView(program: BundledProgramStatus): BundledProgramRowView {
	const base = { title: program.title, purpose: program.purpose }
	if (program.state === 'ready') return { ...base, status: 'Installed', tone: 'ok' }
	return {
		...base,
		status: 'Missing',
		tone: 'error',
		note: program.reason ?? 'It was not found. Reinstall Namzu to repair it.',
	}
}
