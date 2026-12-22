import {
	EXPORT_LEFT_OUT_SHOWN,
	type ExportLeftOut,
	type ExportOutcome,
	type ExportPreview,
	type ExportProgress,
	LEFT_OUT_REASONS,
} from '../shared/export-protocol.js'
import { formatBytes } from '../shared/storage-protocol.js'

/** The words of Export your data. Plain, and the same ones the Settings row uses. */
export const EXPORT_COPY = {
	rowDescription: 'Save your Namzu conversations and files from this computer as a zip file.',
	open: 'Export…',
	title: 'Export your data',
	description:
		'Choose how far back to go. Namzu asks where to save the file before it writes anything.',
	rangeLabel: 'Export conversations from',
	includeHeading: 'Export will include',
	includes: [
		'Your conversations, as readable text',
		'The plans Namzu wrote in them',
		'Each project’s instructions',
		'The names and folders of your projects',
	],
	notIncluded:
		'Not included: sign-ins, connector variables and secrets, settings, memory, and files inside project folders. The export keeps only the paths of those folders.',
	warning:
		'The file includes everything in your conversations, including any text you typed or pasted.',
	export: 'Export',
	cancel: 'Cancel',
	done: 'Done',
	preparing: 'Preparing…',
	showInFolder: 'Show in folder',
	privacy:
		'Anyone who opens this file can read what is in it. Keep it private, and delete it when you no longer need it.',
	leftOutHeading: 'Some items were left out',
	tooLarge:
		'This export is over the limit of 20 GB or 5,000,000 files. Choose a shorter range, then export again.',
	shorten: 'Shorten date range',
	interrupted: 'The export stopped before it finished, and no file was saved.',
	noPreview: 'No conversations in this range',
	reading: 'Counting…',
} as const

export function writingText(progress: ExportProgress | undefined): string {
	if (!progress || progress.total === 0) return EXPORT_COPY.preparing
	return `Writing ${Math.min(progress.done, progress.total)} of ${progress.total}…`
}

/** 0 to 100 for the bar; undefined while there is nothing to measure yet. */
export function progressPercent(progress: ExportProgress | undefined): number | undefined {
	if (!progress || progress.total <= 0) return undefined
	return Math.max(0, Math.min(100, Math.round((progress.done / progress.total) * 100)))
}

/** `12 conversations · 3.4 MB in total`, or the empty sentence. */
export function previewSummary(preview: ExportPreview | undefined): string {
	if (!preview) return EXPORT_COPY.reading
	if (preview.conversations === 0) return EXPORT_COPY.noPreview
	const count = `${preview.conversations} ${preview.conversations === 1 ? 'conversation' : 'conversations'}`
	return `${count} · ${formatBytes(preview.bytes)} in total`
}

/** The lines under the summary: what else the range holds. */
export function previewDetails(preview: ExportPreview | undefined): string[] {
	if (!preview || preview.conversations === 0)
		return preview?.otherEngine ? [otherEngineLine(preview.otherEngine)] : []
	const lines: string[] = []
	if (preview.projects > 0)
		lines.push(`${preview.projects} ${preview.projects === 1 ? 'project' : 'projects'}`)
	if (preview.plans > 0) lines.push(`${preview.plans} ${preview.plans === 1 ? 'plan' : 'plans'}`)
	if (preview.otherEngine > 0) lines.push(otherEngineLine(preview.otherEngine))
	return lines
}

function otherEngineLine(count: number): string {
	return `${count} ${count === 1 ? 'conversation' : 'conversations'} made with another engine will be left out`
}

/** `Name (reason)`, one line of the left-out fold. */
export function leftOutLine(item: ExportLeftOut): string {
	return `${item.name.trim() || 'Untitled'} (${LEFT_OUT_REASONS[item.reason]})`
}

/** How many more were left out than the fold names. */
export function leftOutMore(outcome: Extract<ExportOutcome, { status: 'done' }>): number {
	return Math.max(0, outcome.leftOutCount - Math.min(outcome.leftOut.length, EXPORT_LEFT_OUT_SHOWN))
}

/** The line under the file name once it is written: `namzu-export.zip · 3.4 MB · 12 conversations`. */
export function doneSummary(outcome: Extract<ExportOutcome, { status: 'done' }>): string {
	const count = `${outcome.conversations} ${outcome.conversations === 1 ? 'conversation' : 'conversations'}`
	return `${outcome.name} · ${formatBytes(outcome.bytes)} · ${count}`
}

/** The sentence for a failed export; the code is the system's, shown only for a write that failed. */
export function failureText(outcome: Extract<ExportOutcome, { status: 'failed' }>): string {
	if (outcome.code === 'interrupted' || !outcome.detail) return EXPORT_COPY.interrupted
	return `Couldn’t save the export (${outcome.detail}). Choose another folder or free up disk space, then try again.`
}

export type ExportState =
	| { kind: 'ready' }
	| { kind: 'running'; progress?: ExportProgress }
	| { kind: 'done'; outcome: Extract<ExportOutcome, { status: 'done' }> }
	| { kind: 'too-large' }
	| { kind: 'failed'; message: string }

/**
 * What the dialog shows after main answers. A cancel returns to ready with no error, a refused
 * size offers a shorter range, and a failure names what happened.
 */
export function stateAfter(outcome: ExportOutcome): ExportState {
	switch (outcome.status) {
		case 'done':
			return { kind: 'done', outcome }
		case 'cancelled':
			return { kind: 'ready' }
		case 'too-large':
			return { kind: 'too-large' }
		case 'failed':
			return { kind: 'failed', message: failureText(outcome) }
	}
}
