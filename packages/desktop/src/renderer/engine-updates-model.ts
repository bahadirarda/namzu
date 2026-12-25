import { isProgramBehind } from '../shared/engine-update-protocol.js'
import type {
	EngineCheckFailure,
	EngineUpdateId,
	EngineUpdateItem,
	EngineUpdatesState,
} from '../shared/engine-update-protocol.js'
import { lastCheckedText } from './settings-model.js'

/** What one row of Settings ▸ Updates shows, decided from the item alone so a test can read it. */
export interface EngineRowView {
	title: string
	/** `0.154.0 → 0.162.0`, `0.162.0`, or a plain statement when nothing is known. */
	versions: string
	/** The state in words, also read to a screen reader. */
	status: string
	tone: 'neutral' | 'attention' | 'error'
	/** The muted line: how it was installed, or why Namzu does not run the update. */
	note: string
	/** The button the state calls for. */
	action?: 'update' | 'retry' | 'install'
	/** The update server did not answer for this installed program: one note says so for all rows. */
	unreachable?: true
	/** The update server answered with an error or something unreadable: one note says so for all rows. */
	serverError?: true
	/** The button is busy and cannot be pressed again. */
	busy: boolean
	/** The program is installed but has no account signed in: the row offers its sign-in. */
	signedOut?: boolean
}

/** What a row needs to know about the check beyond its own item. */
export interface EngineRowContext {
	/** The engine said no account is signed in (see `engine-sign-in.ts`). */
	signedOut?: boolean
	/** Why the latest check got no answer, when it did not. */
	failure?: EngineCheckFailure
	/** The time the last check answered, and the time to count from. */
	checkedAt?: number
	now?: number
}

export function engineRowView(
	item: EngineUpdateItem,
	options: EngineRowContext = {},
): EngineRowView {
	const view = rowView(item, options)
	if (!options.signedOut || item.missing) return view
	const sentence = `Signed out \u2014 sign in to ${item.name}`
	// A version that cannot be compared is explained by the missing account; otherwise the row keeps
	// its own state and adds the sentence beside it.
	return item.status === 'unknown'
		? { ...view, status: sentence, tone: 'attention', note: '', signedOut: true }
		: {
				...view,
				note: [view.note, `${sentence}.`].filter(Boolean).join(' \u00b7 '),
				signedOut: true,
			}
}

function rowView(item: EngineUpdateItem, context: EngineRowContext): EngineRowView {
	// The command line that comes with the app is the one About lists; a copy installed on its own
	// is a different program with its own version, and the row says so.
	const title =
		item.id === 'namzu-cli' && !item.bundled && !item.missing
			? `${item.name} (installed separately)`
			: item.name
	if (item.missing) {
		// The state is said once, in the status line. Namzu's own command line is never offered here.
		const installable = item.id !== 'namzu-cli'
		if (item.installing)
			return {
				title,
				versions: '',
				status: 'Installing…',
				tone: 'neutral',
				note: 'Namzu is installing it in the background. This can take a minute.',
				busy: true,
			}
		if (item.error && item.status === 'failed')
			return {
				title,
				versions: '',
				status: 'Install failed',
				tone: 'error',
				note: item.error,
				...(installable ? { action: 'install' as const } : {}),
				busy: false,
			}
		return {
			title,
			versions: '',
			status: 'Not installed',
			tone: 'neutral',
			note: installable
				? 'Choose Install and Namzu sets it up for you. If you installed it some other way, choose Check again.'
				: 'Choose Check again to look for the program on this computer.',
			...(installable ? { action: 'install' as const } : {}),
			busy: false,
		}
	}
	// The command line that comes with the app is behind the registry: the row says so and says how
	// the newer one arrives. It offers nothing to press and names nothing to run: a number the
	// registry returned is never a reason to install anything.
	// Fetched and waiting is not "up to date": what runs is still the older one.
	if (item.bundled && item.installed && item.downloaded)
		return {
			title,
			versions: item.installed,
			status: 'Downloaded, not running yet',
			tone: 'neutral',
			note: `Running ${item.installed}. ${item.downloaded} is downloaded and starts by itself.`,
			busy: false,
		}
	if (item.bundled && item.installed && item.newerThanBundled)
		return {
			title,
			versions: item.installed,
			status: 'A newer version is available',
			tone: 'attention',
			note: item.selfUpdates
				? `Running ${item.installed}. The newest known is ${item.newerThanBundled}. It arrives by itself, or with an update of this app.`
				: `Bundled with this app: ${item.installed}. The newest known is ${item.newerThanBundled}. It arrives with an update of this app.`,
			busy: false,
		}
	const versions =
		item.installed && item.latest && item.status === 'available'
			? `${item.installed} → ${item.latest}`
			: (item.installed ?? 'Version unknown')
	const base = item.note ?? ''
	const note = [
		base,
		item.updated ? 'Open conversations use the new version after they restart.' : '',
	]
		.filter(Boolean)
		.join(' · ')
	switch (item.status) {
		case 'updating':
			return {
				title,
				versions,
				status: 'Updating…',
				tone: 'neutral',
				// The update runs in the background unless a terminal tab was opened for it.
				note: item.tabId
					? 'The update is running in its own terminal tab.'
					: 'The update is running in the background.',
				busy: true,
			}
		case 'available':
			return {
				title,
				versions,
				status: 'Update available',
				tone: 'attention',
				note,
				...(item.runnable ? { action: 'update' as const } : {}),
				busy: false,
			}
		case 'failed':
			return {
				title,
				versions,
				status: 'Update failed',
				tone: 'error',
				note:
					item.error ??
					(item.tabId
						? `${item.name} update failed. The terminal tab shows why.`
						: `${item.name} update failed. Try again, or update it the way you installed it.`),
				...(item.runnable ? { action: 'retry' as const } : {}),
				busy: false,
			}
		case 'current':
			return { title, versions, status: 'Up to date', tone: 'neutral', note, busy: false }
		default: {
			const since = (at: number | undefined) =>
				at === undefined ? '' : `Last checked ${lastCheckedText(at, context.now ?? Date.now())}.`
			// The answer is older than a week: it is not news, but it is better than nothing.
			if (item.installed && item.lastKnown)
				return {
					title,
					versions,
					status: `Newest known: ${item.lastKnown.version}`,
					tone: 'neutral',
					note: since(item.lastKnown.checkedAt),
					busy: false,
				}
			const serverSide = context.failure?.kind === 'http' || context.failure?.kind === 'invalid'
			return {
				title,
				versions,
				status: item.installed ? 'Could not check' : 'Version unknown',
				tone: 'neutral',
				// Say which side did not answer: the update server, or the program itself. The server
				// case carries only the time: the section says what went wrong once above the list.
				note: item.installed
					? since(context.checkedAt)
					: `${item.name} didn\u2019t answer when asked for its version.`,
				...(item.installed && !serverSide ? { unreachable: true as const } : {}),
				...(item.installed && serverSide ? { serverError: true as const } : {}),
				busy: false,
			}
		}
	}
}

/**
 * The one line above the rows when the latest check got no answer, worded by what went wrong, with
 * the time of the last good answer when there was one.
 */
export function engineCheckNote(
	state: EngineUpdatesState,
	now: number = Date.now(),
): string | undefined {
	const failure = state.checkFailure
	const rowsLost = state.items.some((item) => item.status === 'unknown' && item.installed)
	if (!failure && !rowsLost) return undefined
	const lead =
		failure && failure.kind !== 'network'
			? 'The update server answered with an error. Try again later.'
			: 'Namzu can\u2019t reach the update server. Check your connection and choose Check for updates.'
	return state.checkedAt === undefined
		? lead
		: `${lead} Last checked ${lastCheckedText(state.checkedAt, now)}.`
}

/** The programs that are behind, in the order Settings lists them. */
export function availableEngineUpdates(state: EngineUpdatesState | undefined): EngineUpdateItem[] {
	return (state?.items ?? []).filter(isProgramBehind)
}

export type EngineBadge = { visible: false } | { visible: true; label: string; tooltip: string }

function joinNames(names: string[]): string {
	if (names.length <= 1) return names[0] ?? ''
	return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

/** The rail button for programs that are behind. The app's own update keeps priority over it. */
export function engineBadge(state: EngineUpdatesState | undefined): EngineBadge {
	const behind = availableEngineUpdates(state)
	if (behind.length === 0) return { visible: false }
	const names = joinNames(behind.map((item) => item.name))
	return {
		visible: true,
		label: `Updates available for ${names}. Open Settings to update.`,
		tooltip: `Update available for ${names}`,
	}
}

export function engineAnnouncement(
	previous: EngineUpdatesState | undefined,
	next: EngineUpdatesState | undefined,
): string {
	const before = new Set(
		availableEngineUpdates(previous).map((item) => `${item.id}@${item.latest}`),
	)
	const fresh = availableEngineUpdates(next).filter(
		(item) => !before.has(`${item.id}@${item.latest}`),
	)
	return fresh.length === 0
		? ''
		: `Update available for ${joinNames(fresh.map((item) => item.name))}.`
}

/** The small line under an engine row of the model popup. */
export function engineUpdateNote(
	state: EngineUpdatesState | undefined,
	engine: string,
): string | undefined {
	const item = state?.items.find((candidate) => candidate.id === (engine as EngineUpdateId))
	if (!item || !isProgramBehind(item)) return undefined
	return item.latest ? `Update available (${item.latest})` : 'Update available'
}

/**
 * The toast for versions the person has not been told about. Several found at once share one
 * toast, so a second never sits unreadable behind the first.
 */
export function engineToastText(
	announcements: readonly { name: string; version: string }[] | { name: string; version: string },
): string {
	const list = Array.isArray(announcements) ? announcements : [announcements]
	if (list.length === 1) return `${list[0]?.name} ${list[0]?.version} is available`
	return `Updates available for ${joinNames(list.map((item) => item.name))}`
}
