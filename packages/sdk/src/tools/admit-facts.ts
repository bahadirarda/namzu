import type {
	ReviewFindingFact,
	ToolDiffHunk,
	ToolFacts,
	ToolFailureReason,
	ToolNotebookCell,
} from '../types/tool/presentation.js'
import { isEntityId } from '../utils/id.js'
import { admitSearchSources } from '../utils/search-sources.js'
import { admitSearchSample } from './search-sample.js'

const FAILURE_REASONS: readonly ToolFailureReason[] = [
	'not_found',
	'permission_denied',
	'not_a_file',
	'already_exists',
	'blocked',
	'needs_administrator',
	'unknown_tool',
	'timed_out',
	'invalid_input',
	'not_read',
	'changed_on_disk',
	'text_not_found',
	'not_unique',
	'invalid_arguments',
]

const WRITE_OPERATIONS = ['created', 'updated', 'unchanged', 'wrote'] as const

const TASK_CHANGES = [
	'added',
	'started',
	'completed',
	'failed',
	'reset',
	'removed',
	'renamed',
	'updated',
	'cleared',
] as const

/** Bounds on what a saved record is allowed to hold. */
const MAX_TEXT = 2_000
const MAX_COUNT = Number.MAX_SAFE_INTEGER

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): string | undefined {
	return typeof value === 'string' && value.length <= MAX_TEXT ? value : undefined
}

function count(value: unknown): number | undefined {
	return typeof value === 'number' &&
		Number.isSafeInteger(value) &&
		value >= 0 &&
		value <= MAX_COUNT
		? value
		: undefined
}

function flag(value: unknown): true | undefined {
	return value === true ? true : undefined
}

/** The person's own words are kept whole well past an ordinary field's bound. */
const MAX_ANSWER_TEXT = 20_000
/** The most a suggested task's instruction may be. */
const MAX_TASK_PROMPT = 32_000
/** A plan is read whole again later; only one longer than this is cut, and says so. */
const MAX_PLAN_TEXT = 60_000

function answerText(value: unknown): string | undefined {
	return typeof value === 'string' && value.length <= MAX_ANSWER_TEXT ? value : undefined
}

/**
 * The person's own words, cut rather than dropped past the bound: a dropped
 * field would leave an answered row with nothing after its arrow. The model
 * already has the whole text in the tool result; this is what is drawn.
 */
function ownWords(value: unknown): string | undefined {
	if (typeof value !== 'string') return undefined
	return value.length <= MAX_ANSWER_TEXT ? value : `${value.slice(0, MAX_ANSWER_TEXT - 1)}…`
}

function labels(value: unknown): readonly string[] | undefined {
	if (!Array.isArray(value) || value.length > 50) return undefined
	const out: string[] = []
	for (const item of value) {
		const label = answerText(item)
		if (label === undefined) return undefined
		out.push(label)
	}
	return out
}

function pick<T extends object>(entries: Record<string, unknown>): T {
	const out: Record<string, unknown> = {}
	for (const [key, value] of Object.entries(entries)) if (value !== undefined) out[key] = value
	return out as T
}

const MAX_HUNKS = 100
const MAX_HUNK_ROWS = 400
const MAX_ROW_CHARS = 600

/** Hunks read back from a record: bounded, every row marked, or dropped as a whole. */
function hunks(value: unknown): readonly ToolDiffHunk[] | undefined {
	if (!Array.isArray(value) || value.length > MAX_HUNKS) return undefined
	const out: ToolDiffHunk[] = []
	let rows = 0
	for (const entry of value) {
		if (!isRecord(entry) || !Array.isArray(entry.lines)) return undefined
		const oldStart = count(entry.oldStart)
		const oldLines = count(entry.oldLines)
		const newStart = count(entry.newStart)
		const newLines = count(entry.newLines)
		if (
			oldStart === undefined ||
			oldLines === undefined ||
			newStart === undefined ||
			newLines === undefined
		)
			return undefined
		rows += entry.lines.length
		if (rows > MAX_HUNK_ROWS) return undefined
		const lines: string[] = []
		for (const row of entry.lines) {
			if (
				typeof row !== 'string' ||
				row.length > MAX_ROW_CHARS ||
				!(row.startsWith(' ') || row.startsWith('+') || row.startsWith('-'))
			)
				return undefined
			lines.push(row)
		}
		out.push({ oldStart, oldLines, newStart, newLines, lines })
	}
	return out.length > 0 ? out : undefined
}

const CELL_CHANGES = ['replaced', 'inserted', 'deleted'] as const
const CELL_TYPES = ['code', 'markdown', 'raw'] as const
/** The longest address, or reason, a record carries. */
const MAX_PAGE_ADDRESS_CHARS = 2_000

/** The most of one notebook cell a record carries. */
export const MAX_CELL_SOURCE_CHARS = 20_000

function cell(value: unknown): ToolNotebookCell | undefined {
	if (!isRecord(value)) return undefined
	const change = CELL_CHANGES.find((candidate) => candidate === value.change)
	const type = CELL_TYPES.find((candidate) => candidate === value.type)
	const source = value.source
	if (!change || !type || typeof source !== 'string' || source.length > MAX_CELL_SOURCE_CHARS)
		return undefined
	return pick<ToolNotebookCell>({ change, type, source, truncated: flag(value.truncated) })
}

/**
 * Read a recorded `ToolFacts` back into the closed shape, or `undefined` when
 * it is not one. A journal is read by hosts that did not write it, and an
 * extension field must not travel on into a screen.
 *
 * The text of a command's streams is a live-only convenience and a saved
 * conversation does not keep it, so it is dropped here: what remains is
 * enough to headline the row ("Ran npm test, failed (exit 1)") and never the
 * output itself.
 */
export function admitToolFacts(value: unknown): ToolFacts | undefined {
	if (!isRecord(value)) return undefined
	switch (value.kind) {
		case 'delegate': {
			const id = value.childSessionId
			const status = value.childStatus
			return pick<ToolFacts>({
				kind: 'delegate',
				description: text(value.description)?.slice(0, 240),
				childSessionId: isEntityId(id, 'session') ? id : undefined,
				childStatus:
					status === 'pending' ||
					status === 'running' ||
					status === 'completed' ||
					status === 'failed' ||
					status === 'canceled' ||
					status === 'rejected' ||
					status === 'input-required'
						? status
						: undefined,
				paused: flag(value.paused) === true ? true : undefined,
			})
		}
		case 'command':
			return pick<ToolFacts>({
				kind: 'command',
				command: text(value.command),
				description: text(value.description)?.slice(0, 240),
				exitCode:
					typeof value.exitCode === 'number' && Number.isSafeInteger(value.exitCode)
						? value.exitCode
						: undefined,
				exitNote: text(value.exitNote),
				timedOut: flag(value.timedOut),
				signal: text(value.signal),
				binary:
					isRecord(value.binary) && count(value.binary.bytes) !== undefined
						? { bytes: count(value.binary.bytes) }
						: undefined,
				background: flag(value.background),
				continued: flag(value.continued),
				jobId: text(value.jobId),
				timeLimitMs: count(value.timeLimitMs),
				shell: value.shell === 'powershell' ? 'powershell' : undefined,
			})
		case 'read': {
			const path = text(value.path)
			if (path === undefined) return undefined
			return pick<ToolFacts>({
				kind: 'read',
				path,
				binary: flag(value.binary),
				bytes: count(value.bytes),
				totalLines: count(value.totalLines),
				returnedLines: count(value.returnedLines),
				partial: flag(value.partial),
			})
		}
		case 'search': {
			const pattern = text(value.pattern)
			if (pattern === undefined) return undefined
			return pick<ToolFacts>({
				kind: 'search',
				pattern,
				path: text(value.path),
				matches: count(value.matches),
				filesMatched: count(value.filesMatched),
				filesSearched: count(value.filesSearched),
				sample: admitSearchSample(value.sample),
				truncated: flag(value.truncated),
			})
		}
		case 'list': {
			const pattern = text(value.pattern)
			if (pattern === undefined) return undefined
			return pick<ToolFacts>({
				kind: 'list',
				pattern,
				path: text(value.path),
				count: count(value.count),
				sample: admitSearchSample(value.sample),
				truncated: flag(value.truncated),
			})
		}
		case 'edit':
			return pick<ToolFacts>({
				kind: 'edit',
				path: text(value.path),
				replacements: count(value.replacements),
				added: count(value.added),
				removed: count(value.removed),
				hunks: hunks(value.hunks),
				hunksTruncated: flag(value.hunksTruncated),
				cell: cell(value.cell),
			})
		case 'write': {
			const path = text(value.path)
			const operation = WRITE_OPERATIONS.find((candidate) => candidate === value.operation)
			if (path === undefined || operation === undefined) return undefined
			return pick<ToolFacts>({
				kind: 'write',
				path,
				operation,
				bytes: count(value.bytes),
				added: count(value.added),
				removed: count(value.removed),
				hunks: hunks(value.hunks),
				hunksTruncated: flag(value.hunksTruncated),
			})
		}
		case 'shared': {
			if (!Array.isArray(value.files) || value.files.length === 0 || value.files.length > 50)
				return undefined
			const files: { path: string; real?: string; bytes?: number }[] = []
			for (const file of value.files) {
				if (!isRecord(file)) return undefined
				const path = text(file.path)
				if (path === undefined) return undefined
				const bytes = count(file.bytes)
				const real = text(file.real)
				files.push({
					path,
					...(real === undefined ? {} : { real }),
					...(bytes === undefined ? {} : { bytes }),
				})
			}
			const generated = isRecord(value.generatedImage)
				? text(value.generatedImage.prompt)
				: undefined
			return pick<ToolFacts>({
				kind: 'shared',
				files,
				caption: text(value.caption),
				generatedImage: generated === undefined ? undefined : { prompt: generated },
			})
		}
		case 'questions': {
			const outcome =
				value.outcome === 'discussed' ||
				value.outcome === 'answered' ||
				value.outcome === 'unanswered'
					? value.outcome
					: undefined
			if (outcome === undefined || !Array.isArray(value.questions)) return undefined
			if (value.questions.length === 0 || value.questions.length > 8) return undefined
			const questions: {
				question: string
				header?: string
				unit?: string
				options?: readonly string[]
				picked?: readonly string[]
				freeText?: string
				answered: boolean
			}[] = []
			for (const entry of value.questions) {
				if (!isRecord(entry)) return undefined
				const asked = answerText(entry.question)
				if (asked === undefined || typeof entry.answered !== 'boolean') return undefined
				// A question is bounded as one; an older build saved what it was given.
				const question = asked.length > MAX_TEXT ? `${asked.slice(0, MAX_TEXT - 1)}…` : asked
				const header = answerText(entry.header)
				const unit = answerText(entry.unit)
				const options = labels(entry.options)
				const picked = labels(entry.picked)
				const freeText = ownWords(entry.freeText)
				questions.push({
					question,
					...(header === undefined ? {} : { header }),
					...(unit === undefined ? {} : { unit }),
					...(options === undefined ? {} : { options }),
					...(picked === undefined ? {} : { picked }),
					...(freeText === undefined ? {} : { freeText }),
					answered: entry.answered,
				})
			}
			return { kind: 'questions', outcome, questions }
		}
		case 'plan': {
			const decision =
				value.decision === 'approved' ||
				value.decision === 'kept-planning' ||
				value.decision === 'handed-over'
					? value.decision
					: undefined
			const { plan, revision } = value
			if (
				decision === undefined ||
				typeof plan !== 'string' ||
				typeof revision !== 'string' ||
				!/^[0-9a-f]{64}$/.test(revision)
			)
				return undefined
			const long = plan.length > MAX_PLAN_TEXT
			return pick<ToolFacts>({
				kind: 'plan',
				decision,
				plan: long ? `${plan.slice(0, MAX_PLAN_TEXT - 1)}…` : plan,
				clipped: long || value.clipped === true ? true : undefined,
				revision,
				mode: answerText(value.mode)?.slice(0, 40),
				feedback: ownWords(value.feedback),
			})
		}
		case 'thread': {
			const name = text(value.name)
			const title = text(value.title)
			if (!name || !title) return undefined
			return { kind: 'thread', name: name.slice(0, 200), title: title.slice(0, 200) }
		}
		case 'async_questions': {
			const asked = value.questions
			if (!Array.isArray(asked) || asked.length === 0 || asked.length > 32) return undefined
			const questions: { title: string; options?: string[] }[] = []
			for (const entry of asked) {
				const title = text((entry as { title?: unknown } | null)?.title)
				if (!title) return undefined
				const options = (entry as { options?: unknown }).options
				if (options === undefined) {
					questions.push({ title })
					continue
				}
				if (!Array.isArray(options) || options.length > 32) return undefined
				const kept = options.map(text)
				if (kept.some((option) => !option)) return undefined
				questions.push({ title, options: kept as string[] })
			}
			return { kind: 'async_questions', questions }
		}
		case 'task_suggestion': {
			const taskId = text(value.taskId)
			const title = text(value.title)
			const tldr = text(value.tldr)
			const prompt = value.prompt
			if (!taskId || !title || !tldr) return undefined
			if (typeof prompt !== 'string' || !prompt || prompt.length > MAX_TASK_PROMPT) return undefined
			return { kind: 'task_suggestion', taskId, title, tldr, prompt }
		}
		case 'task_withdrawn': {
			const taskId = text(value.taskId)
			return taskId ? { kind: 'task_withdrawn', taskId } : undefined
		}
		case 'task_change': {
			const change = TASK_CHANGES.find((candidate) => candidate === value.change)
			const subject = text(value.subject)
			return change ? { kind: 'task_change', change, ...(subject ? { subject } : {}) } : undefined
		}
		case 'search_sources': {
			const sources = admitSearchSources(value.sources)
			return sources ? { kind: 'search_sources', sources } : undefined
		}
		case 'thread_suggestions': {
			if (!Array.isArray(value.items) || value.items.length === 0) return undefined
			const items: { title: string; summary?: string }[] = []
			for (const item of value.items.slice(0, 6)) {
				const title = text((item as { title?: unknown } | null)?.title)
				if (!title) return undefined
				const summary = text((item as { summary?: unknown }).summary)
				items.push({
					title: title.slice(0, 200),
					...(summary ? { summary: summary.slice(0, 500) } : {}),
				})
			}
			return { kind: 'thread_suggestions', items }
		}
		case 'page': {
			const url = text(value.url)
			return url && url.length <= MAX_PAGE_ADDRESS_CHARS && /^https?:\/\/\S+$/i.test(url)
				? { kind: 'page', url }
				: undefined
		}
		case 'memory': {
			const note = typeof value.note === 'string' ? value.note : undefined
			if (!note) return undefined
			const cut = note.length > MAX_CELL_SOURCE_CHARS || value.truncated === true
			return {
				kind: 'memory',
				note: note.slice(0, MAX_CELL_SOURCE_CHARS),
				...(cut ? { truncated: true as const } : {}),
				...(typeof value.error === 'string' && value.error
					? { error: value.error.slice(0, MAX_PAGE_ADDRESS_CHARS) }
					: {}),
			}
		}
		case 'findings': {
			if (!Array.isArray(value.findings)) return undefined
			const findings: ReviewFindingFact[] = []
			for (const item of value.findings.slice(0, 32)) {
				if (!isRecord(item)) return undefined
				const file = text(item.file)
				const title = text(item.title)
				const summary = text(item.summary)
				if (!file || !title || !summary) return undefined
				const line = count(item.line)
				const failure = text(item.failure)
				const outcome = item.outcome
				findings.push({
					file: file.slice(0, 1_024),
					...(line ? { line } : {}),
					title: title.slice(0, 120),
					summary: summary.slice(0, 1_000),
					...(failure ? { failure: failure.slice(0, 1_000) } : {}),
					...(outcome === 'fixed' || outcome === 'skipped' || outcome === 'no_change_needed'
						? { outcome }
						: {}),
				})
			}
			return { kind: 'findings', findings }
		}
		case 'failure': {
			const reason = FAILURE_REASONS.find((candidate) => candidate === value.reason)
			if (reason === undefined) return undefined
			return pick<ToolFacts>({
				kind: 'failure',
				reason,
				subject: text(value.subject),
				note: text(value.note),
				refusedBy:
					value.refusedBy === 'permissions' ||
					value.refusedBy === 'auto_mode' ||
					value.refusedBy === 'hook'
						? value.refusedBy
						: undefined,
			})
		}
		default:
			return undefined
	}
}
