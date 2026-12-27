import type {
	MarketplaceAvailableView,
	MarketplacePluginView,
} from '../shared/customize-protocol.js'
import { type ExtensionRow, brandLine } from '../shared/extensions-view.js'
import type { ComposerPlugin } from './composer-plugins.js'
import type { ConnectorRowModel, SkillRowModel } from './customize-model.js'
import { pluginIsOff } from './customize-plugins-model.js'
import { foldedIncludes } from './text-fold.js'

/**
 * The one row model of the Plugins page and of Settings, Plugins: a plugin, a skill of your own, a
 * connector and a program added from a file all become the same row, so the two screens cannot
 * disagree about what is on. Plain data: no React and no engine call.
 */

export type PluginKind = 'plugin' | 'skill' | 'connector' | 'extension'
export type PluginFilter = 'all' | 'plugins' | 'connectors' | 'skills' | 'extensions'

/** One thing a person added, as something that can be opened on the Plugins page. */
export interface AddedItem {
	kind: 'connector' | 'plugin' | 'skill'
	/** A connector's or skill's name; a plugin's `scope:name`. */
	key: string
	name: string
}
/**
 * Owner decision (2026-12-06): one place to manage everything a person adds. Plugins, skills,
 * connectors and extensions are one list; the Extensions chip is the way to it. An extension keeps
 * its own screen (notice, licence, data it collects), so the permission story stays explicit.
 */
export const PLUGIN_FILTERS: readonly { id: PluginFilter; label: string }[] = [
	{ id: 'all', label: 'All' },
	{ id: 'plugins', label: 'Plugins' },
	{ id: 'connectors', label: 'Connectors' },
	{ id: 'skills', label: 'Skills' },
	{ id: 'extensions', label: 'Extensions' },
]

/** The kind of a row in a word, for the tag drawn on it. Separate from the badge, which is the state. */
export const KIND_LABEL: Record<'plugin' | 'skill' | 'connector' | 'extension', string> = {
	plugin: 'Plugin',
	skill: 'Skill',
	connector: 'Connector',
	extension: 'Extension',
}

export type PluginBadge =
	| 'installed-locally'
	| 'built-in'
	| 'disabled'
	| 'update-available'
	| 'needs-approval'
	| 'failed'
	| 'needs-setup'
export const BADGE_WORDS: Record<PluginBadge, string> = {
	'installed-locally': 'Installed locally',
	'built-in': 'Built in',
	disabled: 'Off',
	'update-available': 'Update available',
	'needs-approval': 'Needs your approval',
	failed: 'Failed',
	'needs-setup': 'Needs setup',
}

export type PluginShip = 'skills' | 'connectors' | 'extensions'
export type IncludedKind = 'skill' | 'connector' | 'extension'
export interface IncludedItem {
	kind: IncludedKind
	name: string
	/** Set on an included extension: the id its own screen is opened by. */
	extensionId?: string
}

export interface PluginRow {
	/** `plugin:<scope>:<name>`, `skill:<name>`, `connector:<name>` or `extension:<id>`: the page finds the source by it. */
	key: string
	kind: PluginKind
	name: string
	description: string
	badge?: PluginBadge
	ships: PluginShip[]
	author?: string
	/** Where it came from, in words: a marketplace, "Your own skills", "Built in", a publisher. */
	origin: string
	enabled: boolean
	included: IncludedItem[]
	/** Other names a search finds the row by. */
	aliases?: readonly string[]
	/** How often this machine used it in the last seven days; only skills know. */
	usage?: number
	/** Why a connector failed or needs setup, for the badge's tooltip. */
	note?: string
	/** A connector's state word where no badge says it. */
	connection?: 'Connected' | 'Not connected'
	/** The connector failed for want of a sign-in: its row says so and offers to connect. */
	signIn?: boolean
	/** The last update check in words: "Up to date", "Version 1.2.0 is available". */
	status?: string
	/** A brand pack is an extension that only names and colours the app; its tag says so. */
	brand?: true
}

/** The word of a row's kind tag: a brand pack says so, the rest as {@link KIND_LABEL}. */
export const kindWord = (row: Pick<PluginRow, 'kind' | 'brand'>): string =>
	row.brand ? 'Brand pack' : KIND_LABEL[row.kind]

/** What a plugin's subtitle says it ships, in the order skills then connectors, joined the way a person says it. */
const SHIP_WORDS: Record<PluginShip, string> = {
	skills: 'skills',
	connectors: 'connectors',
	extensions: 'extension',
}

export function joinWords(words: readonly string[]): string {
	if (words.length <= 1) return words.join('')
	return `${words.slice(0, -1).join(', ')} & ${words[words.length - 1]}`
}

/** "Connectors & skills · By <author>", or "Skill · <origin>" for a row that is not a plugin. */
export function shipsSubtitle(row: PluginRow, withKind = true): string {
	// A row whose kind chip is drawn does not say its kind a second time.
	if (!withKind && row.kind !== 'plugin') return row.origin
	if (row.kind === 'skill') return `Skill · ${row.origin}`
	if (row.kind === 'connector') return `Connector · ${row.origin}`
	if (row.kind === 'extension') return `${kindWord(row)} · ${row.origin}`
	const ships = joinWords(
		(['connectors', 'skills', 'extensions'] as const)
			.filter((id) => row.ships.includes(id))
			.map((id) => SHIP_WORDS[id]),
	)
	if (!ships && !withKind) return row.author ? `By ${row.author}` : row.origin
	const head = ships ? `${ships[0]?.toUpperCase()}${ships.slice(1)}` : 'Plugin'
	return row.author ? `${head} · By ${row.author}` : `${head} · ${row.origin}`
}

/**
 * True when the row's second line already says what its badge would, so the badge is not drawn. A
 * plugin with an author is named by the author there, and its badge is then the one place saying it.
 */
export function badgeSaidByOrigin(row: PluginRow): boolean {
	if (!row.badge || BADGE_WORDS[row.badge] !== row.origin) return false
	return !(row.kind === 'plugin' && row.author)
}

/** "Included: a, b, c and 3 more": nothing when the row includes nothing. */
export function includedLine(row: PluginRow, limit = 3): string | undefined {
	if (row.included.length === 0) return undefined
	const names = row.included.map((item) => item.name)
	if (names.length <= limit) return `Included: ${names.join(', ')}`
	return `Included: ${names.slice(0, limit).join(', ')} and ${names.length - limit} more`
}

const LOCAL_UPLOADS = 'local-uploads'

/** A plugin's skill is named `<plugin>__<skill>` in the engine; the row says what a person would type after the plugin. */
const unprefixed = (name: string, plugin: string): string =>
	name.startsWith(`${plugin}__`) ? name.slice(plugin.length + 2) : name

/** An extension's state in the one badge the list draws: what needs the person, what failed, what is off. */
export function extensionBadge(
	extension: Pick<ExtensionRow, 'state' | 'enabled'> & Partial<Pick<ExtensionRow, 'needs'>>,
): { badge?: PluginBadge; note?: string } {
	// A fresh extension is added and off with its notice unread: that is something it needs from the person.
	if (!extension.enabled && extension.needs?.includes('notice'))
		return { badge: 'needs-approval', note: 'Read its notice and turn it on.' }
	if (!extension.enabled && extension.needs?.includes('license'))
		return {
			badge: 'needs-approval',
			note: 'It needs a licence before it can start.',
		}
	switch (extension.state) {
		case 'needs-notice':
			return {
				badge: 'needs-approval',
				note: 'Read its notice and turn it on.',
			}
		case 'needs-license':
			return {
				badge: 'needs-approval',
				note: 'It needs a licence before it can start.',
			}
		case 'license-expired':
		case 'license-revoked':
			return {
				badge: 'needs-approval',
				note: 'Its licence is no longer valid.',
			}
		case 'update-waiting':
			return {
				badge: 'needs-approval',
				note: 'An update asks for more and waits for you.',
			}
		case 'failed':
		case 'not-responding':
			return { badge: 'failed', note: 'It stopped or does not answer.' }
		default:
			return extension.enabled ? {} : { badge: 'disabled' }
	}
}

/** One badge, the most important: off beats an update, which beats where it came from. */
export function badgeOf(input: {
	off: boolean
	update: boolean
	approval?: boolean
	failed?: boolean
	setup?: boolean
	builtIn?: boolean
	local?: boolean
}): PluginBadge | undefined {
	if (input.off) return 'disabled'
	if (input.failed) return 'failed'
	if (input.setup) return 'needs-setup'
	if (input.approval) return 'needs-approval'
	if (input.update) return 'update-available'
	if (input.builtIn) return 'built-in'
	if (input.local) return 'installed-locally'
	return undefined
}

export interface RowSources {
	plugins: readonly ComposerPlugin[]
	/** True when the plugin list is of a live conversation, where `status` says what is on. */
	live: boolean
	/** The ids of the plugins an update check found an update for. */
	updates?: ReadonlySet<string>
	/** What the last update check said, by plugin id. */
	updateText?: ReadonlyMap<string, string>
	skills?: readonly SkillRowModel[]
	connectors?: readonly ConnectorRowModel[]
	extensions?: readonly ExtensionRow[]
}

export const pluginKey = (plugin: ComposerPlugin): string => `plugin:${plugin.scope}:${plugin.name}`

export function toRows(source: RowSources): PluginRow[] {
	const rows: PluginRow[] = []
	for (const plugin of source.plugins) {
		const off = pluginIsOff(plugin, source.live)
		const skills = plugin.skills ?? []
		const servers = plugin.servers ?? []
		const carried = plugin.extensions ?? []
		// Its remote servers are listed as connectors, not among the ones its manifest starts.
		const remote = (source.connectors ?? []).filter((item) => item.plugin === plugin.name)
		const connectorNames = new Set([
			...servers.map((item) => unprefixed(item.name, plugin.name)),
			...remote.map((item) =>
				item.name.startsWith(`${plugin.name}-`)
					? item.name.slice(plugin.name.length + 1)
					: item.name,
			),
		])
		const ships: PluginShip[] = [
			...(skills.length > 0 ? (['skills'] as const) : []),
			...(connectorNames.size > 0 ? (['connectors'] as const) : []),
			...(carried.length > 0 ? (['extensions'] as const) : []),
		]
		// A plugin that carries an extension which is not on yet asks for setup: the extension is
		// added off and its own notice is read on its screen.
		const setup = carried.some(
			(item) =>
				item.state === 'added' || item.state === 'needs-notice' || item.state === 'needs-license',
		)
		const local = !plugin.marketplace || plugin.marketplace === LOCAL_UPLOADS
		rows.push({
			key: pluginKey(plugin),
			kind: 'plugin',
			name: plugin.name,
			description: plugin.description,
			badge: badgeOf({
				off,
				update: Boolean((plugin.id && source.updates?.has(plugin.id)) || plugin.updateKnown),
				local,
				setup,
			}),
			...(setup
				? {
						note: 'Its extension is added and waits for you to read its notice.',
					}
				: {}),
			ships,
			...(plugin.author ? { author: plugin.author } : {}),
			// The names its connectors are shown under elsewhere, so a search for one finds the plugin.
			...(servers.length + remote.length > 0
				? { aliases: [...servers, ...remote].map((item) => item.name) }
				: {}),
			origin: local ? 'Installed locally' : (plugin.marketplace ?? ''),
			enabled: !off,
			...(plugin.id && source.updateText?.get(plugin.id)
				? { status: source.updateText.get(plugin.id) as string }
				: {}),
			included: [
				...skills.map((item) => ({
					kind: 'skill' as const,
					name: unprefixed(item.name, plugin.name),
				})),
				...[...connectorNames].map((name) => ({
					kind: 'connector' as const,
					name,
				})),
				...carried.map((item) => ({
					kind: 'extension' as const,
					name: item.name,
					extensionId: item.id,
				})),
			],
		})
	}
	for (const skill of source.skills ?? []) {
		// A skill a plugin brought is listed in that plugin's Included line, not on its own.
		if (skill.plugin || skill.tier === 'plugin') continue
		const builtIn = skill.place === 'built-in'
		rows.push({
			key: `skill:${skill.name}`,
			kind: 'skill',
			name: skill.name,
			description: skill.description,
			badge: badgeOf({ off: skill.state === 'off', update: false, builtIn }),
			ships: ['skills'],
			origin: builtIn
				? 'Built in'
				: skill.place.startsWith('project')
					? 'This project'
					: 'Your own skills',
			enabled: skill.state !== 'off',
			included: [],
			...(skill.uses7d !== undefined ? { usage: skill.uses7d } : {}),
		})
	}
	for (const connector of source.connectors ?? []) {
		// A plugin's connector is listed in that plugin's Included line. It gets a row of its own only
		// while it wants something from the person, they turned it off, or its plugin has no row here.
		if (
			['connected', 'idle'].includes(connector.status.kind) &&
			source.plugins.some((plugin) => plugin.name === connector.plugin)
		)
			continue
		const off = connector.status.kind === 'off'
		const kind = connector.status.kind
		const connection =
			kind === 'connected'
				? ('Connected' as const)
				: (kind === 'idle' || kind === 'unused') && !connector.unread
					? ('Not connected' as const)
					: undefined
		rows.push({
			key: `connector:${connector.name}`,
			kind: 'connector',
			name: connector.name,
			description: `${connector.type} connector`,
			badge: badgeOf({
				off,
				update: false,
				approval: connector.status.kind === 'approve',
				failed: connector.status.kind === 'failed',
				setup: connector.status.kind === 'setup',
			}),
			...(connector.status.kind === 'failed' || connector.status.kind === 'setup'
				? connector.status.reason
					? { note: connector.status.reason }
					: {}
				: connector.status.kind === 'unused'
					? { note: 'Not used in this project' }
					: {}),
			...(connection ? { connection } : {}),
			...(connector.status.kind === 'failed' && connector.status.signIn ? { signIn: true } : {}),
			ships: ['connectors'],
			origin: connector.source,
			enabled: !off,
			included: [],
		})
	}
	// An extension a plugin carries is listed in that plugin's Included line, not on its own, as a skill is;
	// one that a file also added keeps its own row.
	const carriedIds = new Set(
		rows.flatMap((row) =>
			row.kind === 'plugin'
				? row.included.flatMap((item) => (item.extensionId ? [item.extensionId] : []))
				: [],
		),
	)
	for (const extension of source.extensions ?? []) {
		const fromFile = (extension.origins ?? [{ kind: 'file' as const }]).some(
			(o) => o.kind === 'file',
		)
		if (carriedIds.has(extension.id) && !fromFile) continue
		const state = extensionBadge(extension)
		rows.push({
			key: `extension:${extension.id}`,
			kind: 'extension',
			name: extension.name,
			description: extension.chip,
			badge: state.badge,
			...(state.note ? { note: state.note } : {}),
			ships: [],
			author: extension.publisher,
			origin:
				extension.kind === 'brand' && extension.brand
					? brandLine(extension.brand)
					: extension.publisher,
			enabled: extension.enabled,
			included: [],
			...(extension.kind === 'brand' ? { brand: true as const } : {}),
		})
	}
	return rows
}

/** What each chip keeps: a plugin that ships skills and servers is under both Skills and Connectors. */
export function matchesFilter(row: PluginRow, filter: PluginFilter): boolean {
	if (filter === 'all') return true
	if (filter === 'plugins') return row.kind === 'plugin'
	if (filter === 'extensions')
		return row.kind === 'extension' || (row.kind === 'plugin' && row.ships.includes('extensions'))
	if (filter === 'skills')
		return row.kind === 'skill' || (row.kind === 'plugin' && row.ships.includes('skills'))
	return row.kind === 'connector' || (row.kind === 'plugin' && row.ships.includes('connectors'))
}

/** The words people used for each kind before the page was one list: a search for them still finds the row. */
const KIND_WORDS: Record<PluginKind, string> = {
	plugin: 'plugin plugins paket customize',
	skill: 'skill skills customize',
	connector: 'connector connectors mcp tool servers tools customize',
	extension:
		'extension extensions eklenti eklentiler add-on addon add on addons manifest nzx program programs from a file',
}

export function matchesQuery(row: PluginRow, query: string): boolean {
	const term = query.trim()
	if (!term) return true
	const text = [
		row.name,
		row.description,
		row.origin,
		row.author ?? '',
		row.ships.join(' '),
		KIND_WORDS[row.kind],
		row.note ?? '',
		row.included.map((item) => item.name).join(' '),
		(row.aliases ?? []).join(' '),
	].join(' ')
	return foldedIncludes(text, term)
}

export interface RowFilters {
	filter: PluginFilter
	query: string
	/** Only rows with this badge. */
	badge?: PluginBadge
}

export function filterRows(rows: readonly PluginRow[], by: RowFilters): PluginRow[] {
	return rows.filter(
		(row) =>
			matchesFilter(row, by.filter) &&
			matchesQuery(row, by.query) &&
			(by.badge === undefined || row.badge === by.badge),
	)
}

const byName = (a: PluginRow, b: PluginRow) => a.name.localeCompare(b.name)
/** Plugins and programs first, then your skills, then connectors: what a person installed leads the page. */
const KIND_ORDER: Record<PluginKind, number> = {
	plugin: 0,
	extension: 1,
	skill: 2,
	connector: 3,
}
const byKindThenName = (a: PluginRow, b: PluginRow) =>
	KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || byName(a, b)

/** Settings, Plugins: what is on, then what is off. */
export function splitActive(rows: readonly PluginRow[]): {
	active: PluginRow[]
	inactive: PluginRow[]
} {
	return {
		active: rows.filter((row) => row.enabled).sort(byKindThenName),
		inactive: rows.filter((row) => !row.enabled).sort(byKindThenName),
	}
}

export type PageSectionId = 'yours' | 'marketplaces' | 'most-used' | 'built-in'
export const PAGE_SECTION_TITLES: Record<PageSectionId, string> = {
	yours: 'Your plugins',
	marketplaces: 'From your marketplaces',
	'most-used': 'Most used',
	'built-in': 'Built in',
}

/** The heading of the first section follows the chip; All lists every kind, so it says only Yours (a skill is not a plugin). */
export const YOURS_TITLE: Record<PluginFilter, string> = {
	all: 'Yours',
	plugins: 'Your plugins',
	connectors: 'Your connectors',
	skills: 'Your skills',
	extensions: 'Your extensions',
}

/** What an empty first section says, per chip. It is drawn only when that section has no row. */
export function emptyWords(filter: PluginFilter, searching: boolean): string {
	if (searching) return 'No plugins match your filters.'
	switch (filter) {
		case 'plugins':
			return 'No plugins yet. A plugin is a package of skills, connectors and more.'
		case 'connectors':
			return 'No connectors yet. A connector gives Namzu more tools.'
		case 'skills':
			return 'No skills yet. A skill is one thing Namzu knows how to do.'
		case 'extensions':
			return 'No extensions yet. An extension is a signed program you add from a file or a plugin.'
		default:
			return 'Nothing added yet. Add a plugin, a connector, a skill or an extension.'
	}
}

/**
 * The rows of the full page. Yours: everything you added. Most used: what this machine used most in
 * the last week, from its own history and nothing remote; with no use yet it is the built-in
 * skills, so a new install never shows an empty page.
 */
export function pageSections(rows: readonly PluginRow[]): {
	yours: PluginRow[]
	mostUsed: { id: 'most-used' | 'built-in'; rows: PluginRow[] }
	/** The built-in rows the Most used section does not already show, so none is hidden once something has been used. */
	builtIn: PluginRow[]
} {
	const yours = rows.filter((row) => row.badge !== 'built-in').sort(byKindThenName)
	const used = rows
		.filter((row) => (row.usage ?? 0) > 0)
		.sort((a, b) => (b.usage ?? 0) - (a.usage ?? 0) || byName(a, b))
	const builtIn = rows.filter((row) => row.badge === 'built-in').sort(byName)
	if (used.length > 0)
		return {
			yours,
			mostUsed: { id: 'most-used', rows: used },
			builtIn: builtIn.filter((row) => !used.includes(row)),
		}
	return { yours, mostUsed: { id: 'built-in', rows: builtIn }, builtIn: [] }
}

/** A plugin a marketplace offers that is not installed yet, as a card. */
export interface OfferCard {
	key: string
	marketplace: string
	plugin: MarketplacePluginView
}

export function offerCards(
	available: Readonly<Record<string, MarketplaceAvailableView | { error: string }>>,
	query: string,
	filter: PluginFilter = 'all',
): OfferCard[] {
	const cards: OfferCard[] = []
	for (const [marketplace, read] of Object.entries(available)) {
		if (!('plugins' in read)) continue
		for (const plugin of read.plugins) {
			if (plugin.installedAt.length > 0) continue
			// A marketplace entry does not say what it ships, so a chip other than All asks the words.
			if (
				filter !== 'all' &&
				filter !== 'plugins' &&
				!foldedIncludes(
					`${plugin.name} ${plugin.description ?? ''}`,
					filter === 'skills' ? 'skill' : filter === 'extensions' ? 'extension' : 'connector',
				)
			)
				continue
			if (
				query.trim() &&
				!foldedIncludes(`${plugin.name} ${plugin.description ?? ''} ${plugin.author ?? ''}`, query)
			)
				continue
			cards.push({
				key: `offer:${marketplace}:${plugin.id}`,
				marketplace,
				plugin,
			})
		}
	}
	return cards.sort((a, b) => a.plugin.name.localeCompare(b.plugin.name))
}

/** How many a section draws before Show all. */
export const SECTION_LIMIT = 6
export const limited = <T>(items: readonly T[], all: boolean): T[] =>
	all ? [...items] : items.slice(0, SECTION_LIMIT)
