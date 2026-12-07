/**
 * Export your data: what the window asks for and what main answers. The window names a date range;
 * main reads the conversations, asks where to save in a native dialog, writes the zip and says how
 * it went. The window never names a path to write, and never receives file contents.
 */

export const EXPORT_RANGES = ['last-30', 'last-90', 'all'] as const
export type ExportRange = (typeof EXPORT_RANGES)[number]

export const EXPORT_RANGE_LABELS: Record<ExportRange, string> = {
	'last-30': 'Last 30 days',
	'last-90': 'Last 90 days',
	all: 'Everything',
}

/** 20 GiB and 5,000,000 files: past either, the export is refused and a shorter range is offered. */
export const EXPORT_MAX_BYTES = 20 * 1024 * 1024 * 1024
export const EXPORT_MAX_FILES = 5_000_000
/** How many left-out items the report names; the rest are counted. */
export const EXPORT_LEFT_OUT_SHOWN = 5

export function isExportRange(value: unknown): value is ExportRange {
	return typeof value === 'string' && (EXPORT_RANGES as readonly string[]).includes(value)
}

/** What a range would hold, read live while the person chooses. */
export interface ExportPreview {
	range: ExportRange
	conversations: number
	/** Size on disk of the conversations and plans that would be written. */
	bytes: number
	/** Projects whose instructions would be included. */
	projects: number
	plans: number
	/** Conversations made with another engine: they cannot be read here and are left out. */
	otherEngine: number
}

export interface ExportProgress {
	done: number
	total: number
}

export interface ExportLeftOut {
	/** The conversation's or file's name, as the sidebar shows it. */
	name: string
	reason: 'other-engine' | 'unreadable' | 'too-large' | 'name'
}

export type ExportOutcome =
	| {
			status: 'done'
			path: string
			name: string
			bytes: number
			conversations: number
			leftOut: ExportLeftOut[]
			/** All items left out, of which `leftOut` names the first few. */
			leftOutCount: number
	  }
	| { status: 'cancelled' }
	| { status: 'too-large' }
	| { status: 'failed'; code: 'interrupted' | 'write'; detail?: string }

export const LEFT_OUT_REASONS: Record<ExportLeftOut['reason'], string> = {
	'other-engine': 'made with another engine',
	unreadable: 'could not be read',
	'too-large': 'too large',
	name: 'has a name that cannot be used',
}

/** `namzu-export-20261208.zip`, then `-2`, `-3` and so on; a timestamp after 100. */
export function exportFileName(date: Date, taken: (name: string) => boolean): string {
	const stamp = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`
	const first = `namzu-export-${stamp}.zip`
	if (!taken(first)) return first
	for (let n = 2; n <= 100; n++) {
		const candidate = `namzu-export-${stamp}-${n}.zip`
		if (!taken(candidate)) return candidate
	}
	const time = `${String(date.getHours()).padStart(2, '0')}${String(date.getMinutes()).padStart(2, '0')}${String(date.getSeconds()).padStart(2, '0')}`
	return `namzu-export-${stamp}-${time}.zip`
}

/** The start of a range, in milliseconds; 0 for everything. */
export function exportCutoff(range: ExportRange, now: number): number {
	if (range === 'all') return 0
	return now - (range === 'last-30' ? 30 : 90) * 24 * 60 * 60 * 1000
}
