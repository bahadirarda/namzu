import type { BundledProgramStatus } from '../shared/bundled-programs-protocol.js'

export interface BundledProgramRowView {
	title: string
	status: 'Ready' | 'Preparing…' | 'Not working'
	tone: 'ok' | 'neutral' | 'error'
	/** What it is for, always shown. */
	purpose: string
	/** The plain reason, only when it does not work. */
	note?: string
	busy: boolean
}

/** One row of "Programs Namzu works with" for a program the app carries: one state, one sentence of why. */
export function bundledProgramRowView(program: BundledProgramStatus): BundledProgramRowView {
	const base = { title: program.title, purpose: program.purpose }
	if (program.state === 'ready') return { ...base, status: 'Ready', tone: 'ok', busy: false }
	if (program.state === 'preparing')
		return { ...base, status: 'Preparing…', tone: 'neutral', busy: true }
	return {
		...base,
		status: 'Not working',
		tone: 'error',
		note: program.reason ?? 'It is not working. Reinstall Namzu to repair it.',
		busy: false,
	}
}
