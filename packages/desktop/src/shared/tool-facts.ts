import type { ToolDiffHunk, ToolFacts, ToolFailureReason, ToolNotebookCell } from '@namzu/sdk'

/**
 * The closed shape of what a tool reported about a call, read back from a saved conversation.
 *
 * The same rules as the SDK's `admitToolFacts`, kept here because the renderer must not pull the
 * whole SDK in at runtime for one function. A command's streams are never kept in a saved
 * conversation, so a restored row is headlined by its exit code and never shows output.
 */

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
const MAX_TEXT = 2_000
/** The engine's own bounds for a person's answer and for a plan kept with its decision. */
const MAX_ANSWER_TEXT = 20_000
const MAX_PLAN_TEXT = 60_000

/** A saved search's sources as the row keeps them: web addresses only. */
export function publicSources(value: unknown): { url: string; title?: string }[] | undefined {
	if (!Array.isArray(value)) return undefined
	const sources = value.slice(0, 20).flatMap((entry) => {
		if (!record(entry)) return []
		const { url, title } = entry
		if (typeof url !== 'string' || url.length > 2048 || !/^https?:\/\//i.test(url)) return []
		return [{ url, ...(typeof title === 'string' && title.length <= 300 ? { title } : {}) }]
	})
	return sources.length ? sources : undefined
}

/** What a question call asked, kept when there is no record of what was answered. */
export interface AskedQuestion {
	question: string
	header?: string
}

const record = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value)
const text = (value: unknown): string | undefined =>
	typeof value === 'string' && value.length <= MAX_TEXT ? value : undefined
const count = (value: unknown): number | undefined =>
	typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
const flag = (value: unknown): true | undefined => (value === true ? true : undefined)
const answer = (value: unknown): string | undefined =>
	typeof value === 'string' && value.length <= MAX_ANSWER_TEXT ? value : undefined
const labels = (value: unknown): string[] | undefined =>
	Array.isArray(value) && value.length <= 50 && value.every((item) => answer(item) !== undefined)
		? (value as string[])
		: undefined

/** The questions a call asked, as a list a screen can draw; a shape that does not read is none. */
export function publicAsked(value: unknown): AskedQuestion[] | undefined {
	if (!Array.isArray(value) || value.length === 0 || value.length > 12) return undefined
	const asked: AskedQuestion[] = []
	for (const entry of value) {
		if (!record(entry)) return undefined
		const question = answer(entry.question)
		if (!question) return undefined
		const header = text(entry.header)
		asked.push({ question, ...(header ? { header } : {}) })
	}
	return asked
}

const MAX_HUNKS = 100
const MAX_HUNK_ROWS = 400
const MAX_ROW_CHARS = 600

/** The rows a change is drawn from: bounded, every row marked, or dropped as a whole. */
function hunks(value: unknown): readonly ToolDiffHunk[] | undefined {
	if (!Array.isArray(value) || value.length > MAX_HUNKS) return undefined
	const out: ToolDiffHunk[] = []
	let rows = 0
	for (const entry of value) {
		if (!record(entry) || !Array.isArray(entry.lines)) return undefined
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
			if (typeof row !== 'string' || row.length > MAX_ROW_CHARS || !/^[ +-]/.test(row))
				return undefined
			lines.push(row)
		}
		out.push({ oldStart, oldLines, newStart, newLines, lines })
	}
	return out.length > 0 ? out : undefined
}

const MAX_CELL_SOURCE_CHARS = 20_000

function cell(value: unknown): ToolNotebookCell | undefined {
	if (!record(value)) return undefined
	const change = (['replaced', 'inserted', 'deleted'] as const).find((it) => it === value.change)
	const type = (['code', 'markdown', 'raw'] as const).find((it) => it === value.type)
	const source = value.source
	if (!change || !type || typeof source !== 'string' || source.length > MAX_CELL_SOURCE_CHARS)
		return undefined
	return compact<ToolNotebookCell>({ change, type, source, truncated: flag(value.truncated) })
}

function compact<T extends object>(entries: Record<string, unknown>): T {
	const out: Record<string, unknown> = {}
	for (const [key, value] of Object.entries(entries)) if (value !== undefined) out[key] = value
	return out as T
}

export function publicFacts(value: unknown): ToolFacts | undefined {
	if (!record(value)) return undefined
	switch (value.kind) {
		case 'delegate': {
			const id = value.childSessionId
			const status = value.childStatus
			return compact<ToolFacts>({
				kind: 'delegate',
				description: text(value.description)?.slice(0, 240),
				childSessionId: typeof id === 'string' && /^[a-f0-9-]{36}$/i.test(id) ? id : undefined,
				childStatus:
					typeof status === 'string' &&
					[
						'pending',
						'running',
						'completed',
						'failed',
						'canceled',
						'rejected',
						'input-required',
					].includes(status)
						? status
						: undefined,
				paused: value.paused === true ? true : undefined,
			})
		}
		case 'command':
			return compact<ToolFacts>({
				kind: 'command',
				command: text(value.command),
				// The words the row was headed with, and what a non-zero code means when it is an answer.
				description: text(value.description),
				exitNote: text(value.exitNote),
				exitCode:
					typeof value.exitCode === 'number' && Number.isSafeInteger(value.exitCode)
						? value.exitCode
						: undefined,
				timedOut: flag(value.timedOut),
				signal: text(value.signal),
				binary:
					record(value.binary) && count(value.binary.bytes) !== undefined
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
			return compact<ToolFacts>({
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
			return compact<ToolFacts>({
				kind: 'search',
				pattern,
				path: text(value.path),
				matches: count(value.matches),
				filesMatched: count(value.filesMatched),
				filesSearched: count(value.filesSearched),
				sample: publicSample(value.sample),
				truncated: flag(value.truncated),
			})
		}
		case 'list': {
			const pattern = text(value.pattern)
			if (pattern === undefined) return undefined
			return compact<ToolFacts>({
				kind: 'list',
				pattern,
				path: text(value.path),
				count: count(value.count),
				sample: publicSample(value.sample),
				truncated: flag(value.truncated),
			})
		}
		case 'edit':
			return compact<ToolFacts>({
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
			return compact<ToolFacts>({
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
				if (!record(file)) return undefined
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
			const generated = record(value.generatedImage) ? text(value.generatedImage.prompt) : undefined
			return compact<ToolFacts>({
				kind: 'shared',
				files,
				caption: text(value.caption),
				generatedImage: generated === undefined ? undefined : { prompt: generated },
			})
		}
		case 'questions': {
			const outcome =
				value.outcome === 'answered' ||
				value.outcome === 'discussed' ||
				value.outcome === 'unanswered'
					? value.outcome
					: undefined
			if (!outcome || !Array.isArray(value.questions)) return undefined
			if (value.questions.length === 0 || value.questions.length > 8) return undefined
			type Question = Extract<ToolFacts, { kind: 'questions' }>['questions'][number]
			const questions: Question[] = []
			for (const entry of value.questions) {
				if (!record(entry) || typeof entry.answered !== 'boolean') return undefined
				const asked = answer(entry.question)
				if (asked === undefined) return undefined
				// A question is bounded as one; an older build saved what it was given.
				const question = asked.length > MAX_TEXT ? `${asked.slice(0, MAX_TEXT - 1)}…` : asked
				questions.push(
					compact<Question>({
						question,
						header: answer(entry.header),
						unit: answer(entry.unit),
						options: labels(entry.options),
						picked: labels(entry.picked),
						freeText: answer(entry.freeText),
						answered: entry.answered,
					}),
				)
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
			if (!decision || typeof plan !== 'string' || plan.length > MAX_PLAN_TEXT) return undefined
			if (typeof revision !== 'string' || !/^[0-9a-f]{64}$/.test(revision)) return undefined
			return compact<ToolFacts>({
				kind: 'plan',
				decision,
				plan,
				clipped: flag(value.clipped),
				revision,
				mode: answer(value.mode)?.slice(0, 40),
				feedback: answer(value.feedback),
			})
		}
		case 'thread': {
			const name = text(value.name)
			const title = text(value.title)
			if (!name || !title) return undefined
			return { kind: 'thread', name: name.slice(0, 200), title: title.slice(0, 200) }
		}
		case 'findings': {
			if (!Array.isArray(value.findings)) return undefined
			const findings = value.findings.slice(0, 32).flatMap((item) => {
				if (!record(item)) return []
				const file = text(item.file)?.slice(0, 1_024)
				const title = text(item.title)?.slice(0, 120)
				const summary = text(item.summary)?.slice(0, 1_000)
				if (!file || !title || !summary) return []
				const failure = text(item.failure)?.slice(0, 1_000)
				const line = item.line
				const outcome = item.outcome
				return [
					{
						file,
						...(Number.isSafeInteger(line) && (line as number) > 0 ? { line: line as number } : {}),
						title,
						summary,
						...(failure ? { failure } : {}),
						...(outcome === 'fixed' || outcome === 'skipped' || outcome === 'no_change_needed'
							? { outcome }
							: {}),
					},
				]
			})
			return { kind: 'findings', findings } as ToolFacts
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
			const prompt = typeof value.prompt === 'string' ? value.prompt : ''
			if (!taskId || !title || !tldr || !prompt || prompt.length > 32_000) return undefined
			return { kind: 'task_suggestion', taskId, title, tldr, prompt }
		}
		case 'task_withdrawn': {
			const taskId = text(value.taskId)
			return taskId ? { kind: 'task_withdrawn', taskId } : undefined
		}
		case 'task_change': {
			const change = TASK_CHANGES.find((candidate) => candidate === value.change)
			const subject = text(value.subject)
			return change ? compact<ToolFacts>({ kind: 'task_change', change, subject }) : undefined
		}
		case 'search_sources': {
			const sources = publicSources(value.sources)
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
			const url = typeof value.url === 'string' ? value.url : ''
			return url.length <= 2_000 && /^https?:\/\/\S+$/i.test(url)
				? { kind: 'page', url }
				: undefined
		}
		case 'memory': {
			const note = typeof value.note === 'string' ? value.note : undefined
			if (!note) return undefined
			const cut = note.length > 20_000 || value.truncated === true
			return {
				kind: 'memory',
				note: note.slice(0, 20_000),
				...(cut ? { truncated: true as const } : {}),
				...(typeof value.error === 'string' && value.error
					? { error: value.error.slice(0, 2_000) }
					: {}),
			}
		}
		case 'failure': {
			const reason = FAILURE_REASONS.find((candidate) => candidate === value.reason)
			if (reason === undefined) return undefined
			return compact<ToolFacts>({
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

function publicSample(value: unknown) {
	if (!Array.isArray(value)) return undefined
	const entries = value.slice(0, 20).flatMap((entry) => {
		if (!entry || typeof entry.path !== 'string' || entry.path.length > 960) return []
		const line = count(entry.line)
		return [
			{
				path: entry.path,
				...(line ? { line } : {}),
				...(typeof entry.text === 'string'
					? {
							text: Array.from(entry.text.slice(0, 320)).slice(0, 160).join(''),
						}
					: {}),
			},
		]
	})
	return entries.length ? entries : undefined
}
