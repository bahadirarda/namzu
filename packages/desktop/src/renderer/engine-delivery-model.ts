import type {
	EngineDeliveryView,
	EngineProblem,
	EngineRun,
	EngineStatus,
} from '../shared/engine-delivery-protocol.js'

/**
 * The words about the engine the app runs and keeps current. Everything here is a fixed sentence
 * with a version number or a date put in; nothing from the update feed is drawn as text, and a
 * version is cut to a sane length before it is shown. Dates follow the person's own language.
 */

const MAX_VERSION_LENGTH = 40

/** A version number as plain text, never longer than a version can sensibly be. */
export function plainVersion(version: string | undefined): string | undefined {
	if (!version) return undefined
	const clean = Array.from(version)
		.filter((char) => char.charCodeAt(0) > 31 && char.charCodeAt(0) !== 127)
		.join('')
	return clean.length > MAX_VERSION_LENGTH ? `${clean.slice(0, MAX_VERSION_LENGTH)}…` : clean
}

/** `12 Nov` this year, `12 Nov 2025` another year, in the person's language. */
export function shortDate(at: number, now: number, locale?: string): string {
	const date = new Date(at)
	const sameYear = date.getFullYear() === new Date(now).getFullYear()
	return date.toLocaleDateString(locale, {
		day: 'numeric',
		month: 'short',
		...(sameYear ? {} : { year: 'numeric' }),
	})
}

const PROBLEMS: Record<EngineProblem, string> = {
	'did-not-start': 'didn’t start',
	'ended-early': 'kept stopping',
	'failed-checks': 'didn’t pass this app’s checks',
}

/**
 * The row's own line: what the engine is by default, then the one version number a person knows
 * from `namzu --version` (the command line version), then where it came from when it was updated.
 * The engine's internal (SDK) number is not drawn here; "Copy details" carries it.
 */
export function engineRowText(
	view: Pick<EngineDeliveryView, 'runs' | 'enabled'>,
	now: number,
	locale?: string,
): string {
	const { runs } = view
	const lead =
		runs.source === 'override'
			? 'A developer override is in use.'
			: view.enabled
				? 'Namzu uses its own engine and keeps it up to date.'
				: 'Namzu uses the engine that came with this app.'
	const version = plainVersion(runs.commandLine)
	const parts = [lead]
	if (version) parts.push(`Version ${version}.`)
	if (runs.source === 'managed')
		parts.push(
			runs.since !== undefined
				? `Updated by itself on ${shortDate(runs.since, now, locale)}.`
				: 'Updated by itself.',
		)
	return parts.join(' ')
}

/** The one quiet line about where the running engine came from. */
export function engineSourceText(run: EngineRun, now: number, locale?: string): string {
	if (run.source === 'override') return 'Developer override.'
	if (run.source === 'managed')
		return run.since !== undefined
			? `Updated by itself on ${shortDate(run.since, now, locale)}.`
			: 'Updated by itself.'
	return 'This app’s own engine.'
}

/** The state of the engine row in Settings > Updates. */
export function engineStatusText(
	status: EngineStatus,
	checkedText: (at: number) => string,
	now: number,
	locale?: string,
): string {
	switch (status.kind) {
		case 'off':
			return 'Off. This app runs the engine it was installed with.'
		case 'override':
			return 'A developer override is in use, so the engine is not updated.'
		case 'unknown':
			return 'Not checked yet.'
		case 'checking':
			return 'Checking for a newer engine…'
		case 'current':
			return `The engine is up to date. Last checked: ${checkedText(status.checkedAt)}.`
		case 'ready':
			return `Update ready: version ${plainVersion(status.version)} starts the next time a project opens.`
		case 'went-back': {
			const to = plainVersion(status.to)
			return `Version ${plainVersion(status.version)} ${PROBLEMS[status.problem]}${status.detail ? ` (${status.detail})` : ''}${to ? `, so Namzu kept ${to}` : ''}.`
		}
		case 'needs-newer-app':
			return 'A newer engine is out, but it needs a newer version of this app.'
		case 'cannot-check':
			return `Could not check for a newer engine since ${shortDate(status.since, now, locale)}.`
	}
}

/** Lines for "Copy details": the same facts the screens show, versions and words only. */
export function engineDetailsLines(
	view: EngineDeliveryView,
	now: number,
	locale?: string,
): string[] {
	if (!view.available) return []
	const lines = [`Engine source: ${engineSourceText(view.runs, now, locale)}`]
	if (view.runs.engine) lines.push(`Engine (SDK) version: ${plainVersion(view.runs.engine)}`)
	if (view.runs.commandLine)
		lines.push(`Namzu command line version: ${plainVersion(view.runs.commandLine)}`)
	if (view.runs.source === 'managed' && view.bundled.commandLine)
		lines.push(
			`Namzu command line (this app’s own, used if the newer one cannot start) ${plainVersion(view.bundled.commandLine)}`,
		)
	lines.push(
		`Engine updates: ${engineStatusText(view.status, (at) => shortDate(at, now, locale), now, locale)}`,
	)
	return lines
}

/**
 * The line for an engine that is installed while an older one still runs: which version, and when
 * the switch happens. `waitingFor` is given after the person asked and nothing switched: what is
 * running that the switch waits for. Undefined when the two are the same.
 */
export function engineSwitchText(
	view: Pick<EngineDeliveryView, 'installed' | 'runs'>,
	waitingFor?: readonly string[],
): string | undefined {
	const installed = plainVersion(view.installed?.commandLine)
	if (!installed || installed === plainVersion(view.runs.commandLine)) return undefined
	if (!waitingFor) return `Version ${installed} is installed. It starts when nothing is running.`
	const when = waitingFor.length
		? `${joinWords(waitingFor)} ${waitingFor.length > 1 ? 'finish' : 'finishes'}`
		: 'nothing is running'
	return `Version ${installed} is installed. It starts by itself when ${when}.`
}

/**
 * @deprecated Nothing asks this any more: "Use it now" never cuts work off. It stays while
 * engine-delivery-model.test.ts imports it.
 */
export function engineSwitchConfirm(running: readonly string[] = []) {
	const what = running.length ? joinWords(running) : 'a reply or a question'
	return {
		title: 'Restart the engine now?',
		description: `${capitalFirst(what)} ${running.length > 1 ? 'are' : 'is'} still running. Restarting the engine stops ${running.length > 1 ? 'them' : 'it'}. Your conversations stay.`,
		confirm: 'Restart now',
		cancel: 'Wait',
	} as const
}

function joinWords(items: readonly string[]): string {
	if (items.length <= 1) return items[0] ?? ''
	return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

function capitalFirst(text: string): string {
	return text.charAt(0).toUpperCase() + text.slice(1)
}
