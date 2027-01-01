import { dictatesAnywhere } from '../shared/dictate-anywhere.js'
import type { EngineDeliveryView } from '../shared/engine-delivery-protocol.js'
import type { KernelNewer } from '../shared/engine-update-protocol.js'
import type { OsState } from '../shared/os-state.js'
import type { ProjectView } from '../shared/protocol.js'
import { SETTINGS_CATALOGUE } from '../shared/settings-catalogue.js'
import { LEGACY_ID_WORDS, placementOfId } from '../shared/settings-placement.js'
import {
	type DataFolderKind,
	type SettingsSection,
	isSettingsSection,
} from '../shared/settings-protocol.js'
import { LEGACY_SECTION_REDIRECTS } from '../shared/settings-sections.js'
import { threadsStillWorking } from '../shared/thread-work.js'
import type { UpdateState } from '../shared/update-protocol.js'
import { engineDetailsLines } from './engine-delivery-model.js'
import type { AddedItem } from './plugins-view-model.js'
import { foldSearchText } from './text-fold.js'
import { waitingBody } from './update-model.js'

export const SETTINGS_SECTION_TITLES: Record<SettingsSection, string> = {
	models: 'Models',
	usage: 'Usage',
	general: 'General',
	appearance: 'Appearance',
	'your-namzu': 'Your Namzu',
	capabilities: 'Capabilities',
	'computer-use': 'Computer use',
	notifications: 'Notifications',
	privacy: 'Privacy',
	plugins: 'Plugins',
	projects: 'Projects',
	terminal: 'Terminal',
	keyboard: 'Keyboard',
	desktop: 'Desktop app',
	about: 'About',
}

/** One line under each section's title, so every page opens with the same header height. */
export const SETTINGS_SECTION_SUBTITLES: Record<SettingsSection, string> = {
	models: 'Connect providers and choose default models.',
	usage: 'Account usage and spending limits.',
	general: 'Startup, conversations and region.',
	appearance: 'Theme, typography and accessibility.',
	'your-namzu': 'Personal instructions, memory and learning.',
	capabilities: 'Web browsing, tools and task automation.',
	'computer-use': 'Choose how Namzu sees and controls your screen.',
	notifications: 'Alerts when Namzu is in the background.',
	privacy: 'Screen recording, history and data sharing.',
	plugins: 'Extensions, skills, connectors and hooks.',
	projects: 'Project folders and trust.',
	terminal: 'The terminal tabs in this app.',
	keyboard: 'App and system shortcuts.',
	desktop: 'How Namzu starts, stays awake, speaks and updates.',
	about: 'Versions, system details and data folders.',
}

/** Changes that need a restart carry a separate badge on their row. */
const NEW_CONVERSATIONS_NOTE = 'Most changes apply to new conversations.'
export const SETTINGS_SECTION_APPLY_NOTE: Partial<Record<SettingsSection, string>> = {
	models: NEW_CONVERSATIONS_NOTE,
	'your-namzu': NEW_CONVERSATIONS_NOTE,
	capabilities: NEW_CONVERSATIONS_NOTE,
	projects: NEW_CONVERSATIONS_NOTE,
}

/** Sections whose rows all come from the engine's own description, so none is listed here. */
export const ENGINE_ONLY_SECTIONS: readonly SettingsSection[] = []

/** The line under the heading while a search is showing results. */
export const SETTINGS_SEARCH_SUBTITLE = 'Matches from every section.'

/**
 * The left column's groups, top to bottom, with a hairline between them. Models and Usage come
 * first because nothing else works without a provider; what you set for yourself comes next
 * (the app, you, what Namzu may do, what it tells you, what it keeps); what you add and where
 * Namzu works follows; the facts about this install end the list.
 */
export const SETTINGS_NAV_GROUPS: readonly (readonly SettingsSection[])[] = [
	['models', 'usage'],
	[
		'general',
		'appearance',
		'your-namzu',
		'capabilities',
		'computer-use',
		'notifications',
		'privacy',
	],
	['plugins', 'projects', 'terminal', 'keyboard'],
	['desktop', 'about'],
]

/** The groups with only the sections that have a match; with no search, every group whole. */
export function visibleNavGroups(
	matches: readonly { section: SettingsSection }[] | undefined,
): SettingsSection[][] {
	const shown = matches ? new Set(matches.map((entry) => entry.section)) : undefined
	return SETTINGS_NAV_GROUPS.map((group) =>
		group.filter((section) => !shown || shown.has(section)),
	).filter((group) => group.length > 0)
}

/** `settings/<section>`; a bare `settings` means the first section. */
export function settingsRoute(section: SettingsSection): string {
	return `settings/${section}`
}

export function parseSettingsRoute(route: string): SettingsSection | undefined {
	const [head, section, ...rest] = route.split('/')
	if (head !== 'settings' || rest.length > 0) return undefined
	if (section === undefined || section === '') return 'general'
	if (isSettingsSection(section)) return section
	// A link from an older version names a page that has since been split: it opens its successor.
	return Object.hasOwn(LEGACY_SECTION_REDIRECTS, section)
		? LEGACY_SECTION_REDIRECTS[section]?.section
		: undefined
}

/** One searchable setting. `id` is the element id suffix the page scrolls to. */
export interface SettingsEntry {
	id: string
	section: SettingsSection
	/** The heading the row sits under on its page, so a result reads "Section > Heading". */
	heading?: string
	label: string
	description: string
	keywords?: readonly string[]
	/** A connector, plugin or skill: the result opens it on the Plugins page, not a row. */
	item?: AddedItem
}

const ITEM_HEADINGS: Readonly<Record<AddedItem['kind'], string>> = {
	connector: 'Connectors',
	plugin: 'Plugins',
	skill: 'Skills',
}

/** What a person added, as search entries under Plugins. */
export function installedEntries(items: readonly AddedItem[]): SettingsEntry[] {
	return items.map((item) => ({
		id: `item-${item.kind}-${item.key}`,
		section: 'plugins',
		heading: ITEM_HEADINGS[item.kind],
		label: item.name,
		description: '',
		item,
	}))
}

/**
 * The Desktop-owned rows, from the catalogue (`shared/settings-catalogue.ts`). The engine's rows are
 * added by `configSearchEntries`, so this file keeps no list of its own.
 */
export const SETTINGS_ENTRIES: readonly SettingsEntry[] = SETTINGS_CATALOGUE.filter(
	(entry) => !entry.hidden,
).map((entry) => ({
	id: entry.id,
	section: entry.section,
	heading: placementOfId(entry.id)?.heading ?? '',
	label: entry.label,
	description: entry.description,
	// What the page was called before the rows moved still finds them, and so do the row's choices.
	keywords: [
		...(entry.keywords ?? []),
		...(LEGACY_ID_WORDS[entry.id] ?? []),
		...(entry.control.kind === 'select' ? entry.control.options.map((option) => option.label) : []),
	],
}))

/** What decides whether a row is drawn on this machine: facts only the running app knows. */
export interface DrawnFacts {
	/**
	 * The shells a new terminal tab can open: `undefined` until main answers, `null` where there
	 * are no terminals. Main offers a choice only on Windows, the one platform whose terminals read
	 * the setting, so more than one shell means Windows.
	 */
	shells: readonly unknown[] | null | undefined
	/** This copy can update itself, so its own update rows mean something. */
	hasAppUpdater: boolean
	/** This build can fetch engines. */
	canFetchEngines: boolean
	/** How many editors were found on this computer. */
	editors?: number
	/** How many speakers the system names. */
	speakers?: number
	/** One was chosen, so the row stays to put it back. */
	speakerChosen?: boolean
	/** Dictated words are cleaned up, so the words to spell right do something. */
	cleanup?: boolean
	/** A key speaks into another app, so what happens during such a take can be set. */
	dictationKey?: boolean
	/** What the system says about the rows it applies; `null` with no host to ask, `undefined` until it answers. */
	os?: OsState | null | undefined
}

/**
 * Whether the page draws the row a search entry names. Search offers a row only where it is drawn
 * (every hit lands on and focuses a row), so the page and the search both ask this one function.
 */
/**
 * Whether a conversation in this app can ask the person a question with choices. It can: the agent's
 * question tool is mounted for a conversation here and the question is drawn as a card, so the
 * Questions notification row changes what happens and is drawn.
 */
export const DESKTOP_ASKS_QUESTIONS = true

export function supportsCameraNotch(os: OsState | null | undefined): boolean {
	return os?.platform === 'darwin'
}

export function entryIsDrawn(id: string, facts: DrawnFacts): boolean {
	switch (id) {
		case 'screen-task-notch':
			return supportsCameraNotch(facts.os)
		case 'notify-question':
			return DESKTOP_ASKS_QUESTIONS
		// Windows only: elsewhere the shell is the person's login shell and nothing is read.
		case 'terminal-shell':
			return (facts.shells?.length ?? 0) > 1
		case 'terminal-restore':
			return facts.shells !== null
		case 'dictate-anywhere-shortcut':
		case 'dictate-anywhere-hold':
			return dictatesAnywhere(facts.os?.platform)
		case 'dictate-anywhere-mute':
			return dictatesAnywhere(facts.os?.platform) && facts.dictationKey === true
		case 'dictation-words':
			return facts.cleanup === true
		case 'speaker':
			return (facts.speakers ?? 0) > 1 || facts.speakerChosen === true
		// A choice between editors means something only when there are two.
		case 'open-files-in':
			return (facts.editors ?? 0) > 1
		case 'auto-download':
		case 'install-when-idle':
			return facts.hasAppUpdater
		// The rows the system applies are drawn only where it can: the answer says which.
		case 'run-on-startup':
			return facts.os?.loginItem !== undefined
		case 'system-tray':
			return facts.os !== null && facts.os !== undefined
		case 'pause-on-metered':
			return facts.os?.metered !== undefined
		// The recorder exists on Windows; the page keeps its row on Linux with a note that says so.
		case 'screen-recording':
			return facts.os?.platform !== 'darwin'
		case 'engine-delivery':
		case 'keep-engine':
			return facts.canFetchEngines
		// Shown as “Run hooks” in its own place, so the plain setting is not a second result.
		case 'cfg-disableHooks':
			return false
		default:
			return true
	}
}

function words(value: string): string[] {
	return foldSearchText(value)
		.split(/[^\p{L}\p{N}]+/u)
		.filter(Boolean)
}

/**
 * Entries whose label, description, keywords or section name contain every word typed (as a
 * word prefix). A label match ranks above a description match; the registry order breaks ties.
 */
export function searchSettings(
	query: string,
	entries: readonly SettingsEntry[] = SETTINGS_ENTRIES,
): SettingsEntry[] {
	const wanted = words(query)
	if (!wanted.length) return []
	const scored: { entry: SettingsEntry; score: number; index: number }[] = []
	entries.forEach((entry, index) => {
		const label = words(entry.label)
		// Something a person added is found by its name alone: its page's words would list them all.
		const rest = entry.item
			? []
			: [
					...words(entry.description),
					...(entry.keywords ?? []).flatMap(words),
					...words(SETTINGS_SECTION_TITLES[entry.section]),
					...words(entry.heading ?? ''),
				]
		let score = 0
		for (const word of wanted) {
			if (label.some((item) => item.startsWith(word))) score += 2
			else if (rest.some((item) => item.startsWith(word))) score += 1
			else return
		}
		scored.push({ entry, score, index })
	})
	return scored.sort((a, b) => b.score - a.score || a.index - b.index).map((item) => item.entry)
}

/**
 * A result's name in pieces, with the start of each word the query matched marked, so a person sees
 * which letters matched.
 */
export function matchedParts(label: string, query: string): { text: string; match: boolean }[] {
	const wanted = words(query)
	const parts: { text: string; match: boolean }[] = []
	let done = 0
	for (const found of label.matchAll(/[\p{L}\p{N}\p{M}]+/gu)) {
		const folded = foldSearchText(found[0])
		const length = Math.max(0, ...wanted.filter((w) => folded.startsWith(w)).map((w) => w.length))
		if (length === 0) continue
		// The typed letters are folded ones: count the name's own letters until they are covered.
		let end = 0
		for (const letter of found[0]) {
			if (foldSearchText(found[0].slice(0, end)).length >= length) break
			end += letter.length
		}
		if (found.index > done) parts.push({ text: label.slice(done, found.index), match: false })
		parts.push({ text: found[0].slice(0, end), match: true })
		done = found.index + end
	}
	if (done < label.length) parts.push({ text: label.slice(done), match: false })
	return parts
}

/** A person-readable time since `at`, from an injected clock. */
export function lastCheckedText(at: number | undefined, now: number): string {
	if (at === undefined) return 'Not checked yet'
	const seconds = Math.max(0, Math.round((now - at) / 1000))
	if (seconds < 60) return 'Just now'
	const minutes = Math.round(seconds / 60)
	if (minutes < 60) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`
	const hours = Math.round(minutes / 60)
	if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`
	const days = Math.round(hours / 24)
	return `${days} ${days === 1 ? 'day' : 'days'} ago`
}

export interface UpdateStatusView {
	text: string
	/** The one button the state calls for, if any. */
	action?: 'check' | 'download' | 'restart' | 'retry' | 'cancel'
	/** Another copy of Namzu holds the update and may be closed on the person's word. */
	closeCopies?: boolean
	/** A check cannot start while one is running or an update is in flight. */
	canCheck: boolean
}

/**
 * `checked` is whether this copy has made a check since it started. Before one, "up to date" would
 * be a claim nothing backs, so the idle state says it has not looked.
 */
export function updateStatusView(state: UpdateState, checked = true): UpdateStatusView {
	switch (state.status) {
		case 'disabled':
			return {
				text: 'This copy doesn’t update itself.',
				canCheck: false,
			}
		case 'idle':
			return {
				text: state.rolledBack
					? `Namzu ${state.rolledBack} didn’t start, so you still have this version.`
					: checked
						? 'Up to date.'
						: 'Not checked yet.',
				action: 'check',
				canCheck: true,
			}
		case 'checking':
			return { text: 'Checking for updates…', canCheck: false }
		case 'available':
			return {
				text: `Update available: version ${state.version}.`,
				action: 'download',
				canCheck: false,
			}
		case 'downloading':
			return {
				text:
					state.percent >= 100
						? 'Preparing the update…'
						: `Downloading the update (${state.percent}%).`,
				canCheck: false,
			}
		case 'ready':
			if (state.error)
				return {
					text: `Update didn’t finish. ${state.error}`,
					action: 'retry',
					...(state.closable ? { closeCopies: true } : {}),
					canCheck: false,
				}
			if (state.waiting)
				return {
					text: `Update waiting. ${waitingBody(state.waiting)}.`,
					action: 'cancel',
					canCheck: false,
				}
			return {
				text: `Namzu ${state.version} is ready. Restart to update.`,
				action: 'restart',
				canCheck: false,
			}
		case 'installing':
			return {
				text: state.phase === 'restarting' ? 'Restarting to update…' : 'Installing the update…',
				canCheck: false,
			}
		case 'error':
			return { text: state.message, action: 'check', canCheck: true }
	}
}

/** `win32 x64` in words a person recognises: `Windows (64-bit Intel or AMD)`. */
export function platformText(platform: string): string {
	const [os = '', arch = ''] = platform.trim().split(/\s+/u)
	const system =
		os === 'win32' ? 'Windows' : os === 'darwin' ? 'macOS' : os === 'linux' ? 'Linux' : os
	const chip =
		arch === 'x64'
			? '64-bit Intel or AMD'
			: arch === 'arm64'
				? 'ARM'
				: arch === 'ia32'
					? '32-bit'
					: arch
	return chip ? `${system} (${chip})` : system || 'Unknown'
}

/** The facts a person pastes into a support request: versions only, never a path or a name. */
export function aboutDetailsText(
	info: {
		version: string
		cliVersion?: string
		installedCliVersion?: string
		sdkVersion?: string
		platform: string
	},
	newer: KernelNewer = {},
	engine?: { view: EngineDeliveryView; now: number; locale?: string },
): string {
	// Only when this build can fetch engines does the text say which one runs; otherwise it is the
	// bundled one, as it has always been.
	const fetched = engine?.view.available === true ? engine.view : undefined
	const running = fetched?.runs
	const own = !running || running.source === 'bundled'
	return [
		`Namzu Desktop ${info.version}`,
		own
			? `Namzu command line (bundled with this app) ${running?.commandLine ?? info.cliVersion ?? 'not found'}`
			: `Namzu command line ${running.commandLine ?? 'not found'}`,
		...(newer.cli
			? [`A newer command line exists (${newer.cli}); it arrives with an update of this app`]
			: []),
		...(info.installedCliVersion
			? [`Namzu command line (installed separately) ${info.installedCliVersion}`]
			: []),
		`Namzu engine ${(running ? (running.engine ?? info.sdkVersion) : info.sdkVersion) ?? 'not found'}`,
		...(newer.engine
			? [`A newer engine exists (${newer.engine}); it arrives with an update of this app`]
			: []),
		...(engine && fetched ? engineDetailsLines(fetched, engine.now, engine.locale) : []),
		platformText(info.platform),
	].join('\n')
}

export function projectTrustText(project: ProjectView): string {
	if (project.missing) return 'Folder not found'
	if (project.status === 'connecting') return 'Connecting'
	if (project.status === 'error') return 'Needs reconnecting'
	return project.trusted ? 'Trusted' : 'Not trusted yet'
}

/** The confirmation the spec words exactly. */
export function projectRemovalCopy(
	project: Pick<ProjectView, 'name' | 'missing'>,
	workingThreads = 0,
): {
	title: string
	description: string
	actionLabel: string
	pendingLabel: string
} {
	const quoted = `\u201c${project.name}\u201d`
	const stops = workingThreads
		? ` ${threadsStillWorking(workingThreads)}; removing the project stops ${workingThreads === 1 ? 'it' : 'them'}.`
		: ''
	return {
		title: `Remove ${quoted} from Namzu?`,
		description: project.missing
			? `Namzu can\u2019t find the folder for ${quoted}. This only removes the project from Namzu. Nothing on your computer is deleted.`
			: `This removes ${quoted} from Namzu and takes the folder off Namzu\u2019s trusted list and forgets what this app recorded about it, so Namzu asks again if you add it back. Its open tabs close. Files on your computer and existing conversations won\u2019t be deleted.${stops}`,
		actionLabel: 'Remove project',
		pendingLabel: 'Removing\u2026',
	}
}

/** What to tell a person after a removal, honest about a folder that stays trusted. */
export function removalNotice(
	name: string,
	trust: import('../shared/protocol.js').ProjectUntrust,
): string {
	if (trust.state === 'still-trusted')
		return trust.by
			? `Removed \u201c${name}\u201d. The folder is still trusted through ${trust.by}.`
			: `Removed \u201c${name}\u201d. The folder is still trusted through a parent folder.`
	if (trust.state === 'not-connected')
		return `Removed \u201c${name}\u201d. It wasn’t connected, so its trust entry was left as it was.`
	if (trust.state === 'unsupported')
		return `Removed \u201c${name}\u201d. This version of Namzu can’t update its trust list, so the folder stays trusted.`
	return `Removed \u201c${name}\u201d.`
}

/** What deleting each data folder does, so a person knows which are safe to clear. */
export const DATA_FOLDER_NOTES: Record<DataFolderKind, { safe: boolean; text: string }> = {
	app: {
		safe: false,
		text: 'Your settings, open tabs, drafts, project list and trusted-folders.json (what the app remembers about each trusted folder). Deleting it resets the app.',
	},
	namzu: {
		safe: false,
		text: 'Your conversations, Pals, scheduled tasks and trust.json (the folders you trusted). Keep this folder.',
	},
	diagnostics: { safe: true, text: 'Logs for support. Safe to delete.' },
	crashes: {
		safe: true,
		text: 'Reports saved on this computer if Namzu closes unexpectedly. Nothing is sent anywhere. Safe to delete.',
	},
	speech: {
		safe: true,
		text: 'The downloaded voice. Safe to delete; it downloads again when needed.',
	},
}
