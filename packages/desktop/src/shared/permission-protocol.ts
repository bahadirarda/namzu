import { readCardAllows } from './conversation-allows.js'
import type {
	BrowserActView,
	BrowserFieldView,
	PermissionResponse,
	PermissionView,
	WorkflowReviewView,
} from './protocol.js'

/** What a person can type to redirect the agent; the card keeps its own prefix inside this. */
export const PERMISSION_FEEDBACK_MAX = 4_000
/** The CLI may be another version, so a preview is checked and bounded before it reaches a window. */
const PREVIEW_MAX_CHARS = 1_100_000
const MAX_CALLS = 64

/** The words a settings change is shown in, bounded; a call without them is drawn as any other. */
function readSettingChange(
	value: unknown,
): { setting: string; from: string; to: string } | undefined {
	if (!record(value)) return undefined
	const setting = text(value.setting, 120)
	const from = text(value.from, 700)
	const to = text(value.to, 700)
	return setting && from && to ? { setting, from, to } : undefined
}

/** The review of a workflow start, bounded; one that is not in this shape is drawn as any other call. */
function readWorkflowReview(value: unknown): WorkflowReviewView | undefined {
	if (!record(value) || typeof value.script !== 'string' || value.script.length > 300_000)
		return undefined
	const limits = record(value.limits) ? value.limits : undefined
	const concurrency = limits?.concurrency
	const agents = limits?.agents
	if (typeof concurrency !== 'number' || typeof agents !== 'number') return undefined
	const phases = (Array.isArray(value.phases) ? value.phases : [])
		.slice(0, 40)
		.flatMap((phase: unknown) => {
			if (!record(phase)) return []
			const title = text(phase.title, 200)
			const detail = text(phase.detail, 400)
			return title ? [{ title, ...(detail ? { detail } : {}) }] : []
		})
	const name = text(value.name, 200)
	const description = text(value.description, 600)
	const unreadable = text(value.unreadable, 400)
	const shownAs = text(value.shownAs, 300)
	const resume = record(value.resume) ? value.resume : undefined
	const count = (item: unknown) =>
		typeof item === 'number' && Number.isFinite(item) && item >= 0 ? Math.floor(item) : 0
	return {
		...(name ? { name } : {}),
		...(description ? { description } : {}),
		...(unreadable ? { unreadable } : {}),
		phases,
		limits: { concurrency: count(concurrency), agents: count(agents) },
		...(shownAs ? { shownAs } : {}),
		script: value.script,
		...(value.scriptCut === true ? { scriptCut: true as const } : {}),
		...(resume
			? {
					resume: {
						resumable: resume.resumable === true,
						reused: count(resume.reused),
						unfinished: count(resume.unfinished),
						failed: count(resume.failed),
						...(typeof resume.scriptChanged === 'boolean'
							? { scriptChanged: resume.scriptChanged }
							: {}),
						problems: (Array.isArray(resume.problems) ? resume.problems : [])
							.slice(0, 4)
							.flatMap((problem: unknown) => {
								const said = text(problem, 400)
								return said ? [said] : []
							}),
					},
				}
			: {}),
	}
}

const record = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value)

const text = (value: unknown, max: number): string | undefined =>
	typeof value === 'string' && value.trim() && value.length <= max ? value.trim() : undefined

/** What the agent said about a computer call, bounded; anything else is an ordinary call. */
function readComputerCall(value: unknown): PermissionView['calls'][number]['computer'] {
	if (!record(value)) return undefined
	const app = text(value.app, 120)
	const consequence = text(value.consequence, 300)
	// A name left out or unreadable: what is listed here is not all the call works on.
	const short = (list: unknown) =>
		list !== undefined &&
		!(Array.isArray(list) && list.length <= 8 && list.every((entry) => text(entry, 120)))
	const incomplete =
		(value.app !== undefined && !app) || short(value.apps) || short(value.browserAsk)
	const apps = Array.isArray(value.apps)
		? value.apps
				.slice(0, 8)
				.map((entry) => text(entry, 120))
				.filter((entry): entry is string => Boolean(entry))
		: []
	const browserAsk = Array.isArray(value.browserAsk)
		? value.browserAsk
				.slice(0, 8)
				.map((entry) => text(entry, 120))
				.filter((entry): entry is string => Boolean(entry))
		: []
	const wide = value.wide === true
	return app || consequence || wide || incomplete
		? {
				...(incomplete ? { incomplete: true as const } : {}),
				...(app ? { app } : {}),
				...(apps.length > 1 ? { apps } : {}),
				...(consequence ? { consequence } : {}),
				...(browserAsk.length > 0 ? { browserAsk } : {}),
				...(value.named === true ? { named: true as const } : {}),
				...(value.wide === true ? { wide: true as const } : {}),
			}
		: undefined
}

const lineCount = (value: unknown): number | undefined =>
	typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined

/** The answer a window sent, checked. Throws a sentence a person can read. */
export function readPermissionResponse(value: unknown): PermissionResponse {
	if (
		!record(value) ||
		(value.outcome !== 'approve' && value.outcome !== 'approve_all' && value.outcome !== 'reject')
	)
		throw new Error('Invalid approval.')
	if (value.feedback === undefined && value.note === undefined) {
		const always =
			value.outcome !== 'reject' && value.always === true ? { always: true as const } : {}
		return value.outcome === 'approve' && value.remember === true
			? { outcome: 'approve', remember: true }
			: ({ outcome: value.outcome, ...always } as PermissionResponse)
	}
	// Only a reject carries words; an approval of either kind has none.
	if (value.outcome !== 'reject') throw new Error('Invalid approval.')
	if (
		(value.feedback !== undefined && typeof value.feedback !== 'string') ||
		(value.note !== undefined && typeof value.note !== 'string')
	)
		throw new Error('Invalid approval.')
	if ((value.feedback?.length ?? 0) > PERMISSION_FEEDBACK_MAX)
		throw new Error('Keep the note under 4,000 characters.')
	// The note is kept apart from the wrapper `feedback` carries, so the record
	// holds what the person typed; it is bounded on its own.
	if ((value.note?.length ?? 0) > PERMISSION_FEEDBACK_MAX)
		throw new Error('Keep the note under 4,000 characters.')
	const feedback = value.feedback?.trim()
	const note = value.note?.trim()
	return {
		outcome: 'reject',
		...(feedback ? { feedback } : {}),
		...(note ? { note } : {}),
	}
}

const ASK_REASON_MAX = 300

/** The cause the agent gave for asking: one trimmed line of bounded length, or nothing. */
function readAskReason(value: unknown): string | undefined {
	if (typeof value !== 'string') return undefined
	const line = value.replace(/\s+/g, ' ').trim()
	if (line === '') return undefined
	return line.length > ASK_REASON_MAX
		? `${line.slice(0, ASK_REASON_MAX - 1).trimEnd()}\u2026`
		: line
}

const SED_FILES_MAX = 8
const SED_ROWS_MAX = 40
const SED_TEXT_MAX = 400

/** The preview of a `sed -i` as the card draws it: bounded in every part, or nothing. */
function readSedEdit(value: unknown): PermissionView['calls'][number]['sedEdit'] {
	if (!record(value) || !Array.isArray(value.files) || value.files.length === 0) return undefined
	if (value.files.length > SED_FILES_MAX) return undefined
	const files: NonNullable<PermissionView['calls'][number]['sedEdit']>['files'] = []
	for (const raw of value.files) {
		if (
			!record(raw) ||
			typeof raw.path !== 'string' ||
			raw.path === '' ||
			raw.path.length > 4096 ||
			lineCount(raw.changedLines) === undefined ||
			!Array.isArray(raw.rows) ||
			raw.rows.length > SED_ROWS_MAX
		)
			return undefined
		const rows: (typeof files)[number]['rows'] = []
		for (const row of raw.rows) {
			if (
				!record(row) ||
				(row.kind !== 'add' && row.kind !== 'remove') ||
				lineCount(row.line) === undefined ||
				typeof row.text !== 'string' ||
				row.text.length > SED_TEXT_MAX
			)
				return undefined
			rows.push({ kind: row.kind, line: row.line as number, text: row.text })
		}
		const more = lineCount(raw.moreLines)
		files.push({
			path: raw.path,
			changedLines: raw.changedLines as number,
			rows,
			...(more ? { moreLines: more } : {}),
		})
	}
	const suffix =
		typeof value.backupSuffix === 'string' && /^[A-Za-z0-9._~-]{1,16}$/.test(value.backupSuffix)
			? value.backupSuffix
			: undefined
	return { files, ...(suffix ? { backupSuffix: suffix } : {}) }
}

/** Which teammate or thread asks, as the engine says it; undefined for the conversation's own calls. */
export function readPermissionAsker(value: unknown): PermissionView['asker'] {
	if (!record(value)) return undefined
	const line = (entry: unknown) =>
		typeof entry === 'string'
			? entry
					.replace(/[\p{Cc}\p{Cf}]+/gu, ' ')
					.trim()
					.slice(0, 120)
			: ''
	const name = line(value.title) || line(value.name)
	if (!name) return undefined
	const sessionId =
		typeof value.sessionId === 'string' && value.sessionId.length <= 200
			? value.sessionId
			: undefined
	return {
		name,
		...(sessionId ? { sessionId } : {}),
		...(value.detached === true ? { detached: true as const } : {}),
	}
}

/** A web origin as a site question names it, or undefined. */
export function readSiteOrigin(value: unknown): string | undefined {
	if (typeof value !== 'string' || value.length > 300) return undefined
	try {
		const url = new URL(value)
		if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
		return url.origin === value ? value : undefined
	} catch {
		return undefined
	}
}

/**
 * Words a page gave, as one line: nothing that reorders or hides text on screen, and no longer than
 * `max`.
 */
export function pageWords(value: unknown, max: number): string | undefined {
	if (typeof value !== 'string') return undefined
	const plain = value
		.replace(/[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, '')
		.replace(/[\p{Cc}\s]+/gu, ' ')
		.trim()
	if (!plain) return undefined
	return plain.length > max ? `${plain.slice(0, max - 1)}…` : plain
}

function readBrowserFields(value: unknown): BrowserFieldView[] | undefined {
	if (!Array.isArray(value)) return undefined
	const fields: BrowserFieldView[] = []
	for (const raw of value.slice(0, 12)) {
		if (!record(raw)) continue
		const name = pageWords(raw.name, 60)
		const shown = pageWords(raw.value, 200)
		fields.push({
			...(name ? { name } : {}),
			...(raw.hidden === true ? { hidden: true as const } : shown ? { value: shown } : {}),
		})
	}
	return fields.length > 0 ? fields : undefined
}

/** What the engine read from the page about an act, bounded; anything else is not shown. */
function readBrowserAct(value: unknown): BrowserActView | undefined {
	if (!record(value)) return undefined
	const site = readSiteOrigin(value.site)
	if (!site) return undefined
	const address = pageWords(value.address, 2_000)
	const message = pageWords(value.message, 400)
	const kind = record(value.element) ? pageWords(value.element.kind, 20) : undefined
	const name = record(value.element) ? pageWords(value.element.name, 80) : undefined
	const fields = readBrowserFields(value.fields)
	const sends = readBrowserFields(value.sends)
	const destination = readSiteOrigin(value.destination)
	return {
		site,
		...(address ? { address } : {}),
		...(kind ? { element: { kind, ...(name ? { name } : {}) } } : {}),
		...(fields ? { fields } : {}),
		...(sends ? { sends } : {}),
		...(destination ? { destination } : {}),
		...(message ? { message } : {}),
	}
}

/** The calls of a permission request, with a malformed or oversized preview dropped rather than shown. */
export function readPermissionCalls(value: unknown): PermissionView['calls'] {
	if (!Array.isArray(value)) return []
	const calls: PermissionView['calls'] = []
	for (const raw of value.slice(0, MAX_CALLS)) {
		if (!record(raw) || typeof raw.id !== 'string' || typeof raw.name !== 'string') continue
		const call: PermissionView['calls'][number] = {
			id: raw.id,
			name: raw.name,
			input: raw.input,
			isDestructive: raw.isDestructive === true,
			// Only the agent's literal word counts; anything else is an ordinary call.
			...(raw.alwaysAsk === true ? { alwaysAsk: true as const } : {}),
			...(raw.personOnly === true ? { personOnly: true as const } : {}),
			...(readAskReason(raw.askReason) ? { askReason: readAskReason(raw.askReason) } : {}),
			...(readCardAllows(raw.allows) ? { allows: readCardAllows(raw.allows) } : {}),
			...(raw.firstLook === true ? { firstLook: true as const } : {}),
			...(raw.fullAccess === true ? { fullAccess: true as const } : {}),
		}
		const site = readSiteOrigin(raw.site)
		if (site) call.site = site
		const outside = Array.isArray(raw.outsidePaths)
			? raw.outsidePaths
					.filter((path): path is string => typeof path === 'string' && path.length <= 4096)
					.slice(0, 32)
			: []
		if (outside.length > 0) call.outsidePaths = outside
		const computer = readComputerCall(raw.computer)
		if (computer) call.computer = computer
		const browser = readBrowserAct(raw.browser)
		if (browser) call.browser = browser
		const settingChange = readSettingChange(raw.settingChange)
		if (settingChange) call.settingChange = settingChange
		const workflow = readWorkflowReview(raw.workflow)
		if (workflow) call.workflow = workflow
		const sedEdit = readSedEdit(raw.sedEdit)
		if (sedEdit) call.sedEdit = sedEdit
		const preview = raw.preview
		if (
			record(preview) &&
			typeof preview.path === 'string' &&
			preview.path.length > 0 &&
			preview.path.length <= 4096 &&
			(preview.before === null || typeof preview.before === 'string') &&
			typeof preview.after === 'string' &&
			(preview.before === null || preview.before.length <= PREVIEW_MAX_CHARS) &&
			preview.after.length <= PREVIEW_MAX_CHARS
		) {
			call.preview = {
				path: preview.path,
				before: preview.before,
				after: preview.after,
				...(preview.truncated === true ? { truncated: true } : {}),
				...(lineCount(preview.added) !== undefined ? { added: lineCount(preview.added) } : {}),
				...(lineCount(preview.removed) !== undefined
					? { removed: lineCount(preview.removed) }
					: {}),
			}
		}
		calls.push(call)
	}
	return calls
}
