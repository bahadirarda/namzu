import { Dialog } from '@base-ui/react/dialog'
import { KeyboardIcon } from 'lucide-react'
import {
	Bell,
	Bot,
	Gauge,
	KeyRound,
	Monitor,
	MousePointer2,
	ShieldCheck,
	SquareTerminal,
	Wrench,
} from 'lucide-react'
import { TimerOff } from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react'
import { appZoomChoices } from '../shared/app-zoom.js'
import { CODE_FONT_SIZE_DEFAULT, type CodeThemeKey } from '../shared/code-themes.js'
import { bindingHint } from '../shared/commands.js'
import {
	type ComposerEnterBehavior,
	type FollowUpBehavior,
	followUpChords,
	ownQueueKey,
} from '../shared/composer-sending.js'
import type { ComputerAllowedApp } from '../shared/computer-protocol.js'
import { dictatesAnywhere, dictationKeyChosen, holdKeyChoices } from '../shared/dictate-anywhere.js'
import { addedWords, pastedLines } from '../shared/dictation-words.js'
import {
	NOTICE_SOUND_FILES,
	NOTICE_SOUND_MAX_BYTES,
	NOTICE_SOUND_MAX_SECONDS,
	NOTICE_SOUND_REFUSED,
	type NoticeSound,
	customNoticeSound,
	isMacNoticeSound,
	wavOf,
} from '../shared/notification-sound.js'
import { type OsState, meteredLine, trayHelp, trayName } from '../shared/os-state.js'
import type { DesktopApi, MacHelperStatus, ProjectView } from '../shared/protocol.js'
import {
	type CatalogueEntry,
	type CatalogueOption,
	DESKTOP_KEYED_ENTRIES,
	FINISHED_NOTICE_AFTER_SECONDS,
	FONT_FAMILY_PREFIX,
	RESPONSE_FONT_MATCH,
	appliesText,
	catalogueEntry,
	isSafeFontName,
	storedFamily,
} from '../shared/settings-catalogue.js'
import { placementOfId } from '../shared/settings-placement.js'
import type {
	AgentBrowserPlace,
	BannerLevel,
	BrowserCookieScope,
	ContrastChoice,
	DataFolderKind,
	DesktopInfo,
	DesktopSettings,
	HomeScene,
	MotionChoice,
	NoticeLevel,
	SettingsSection,
	StartupBehavior,
	TranscriptDetail,
	TranscriptTextSize,
	TranscriptWidth,
} from '../shared/settings-protocol.js'
import { DICTATION_CHOICES, primaryShortcutModifier } from '../shared/shortcuts.js'
import type { UpdateInfo } from '../shared/update-protocol.js'
import { AppSwitch } from './app-switch.js'
import { AppearanceReset } from './appearance-reset.js'
import { BrandAbout } from './brand-about.js'
import { readBrand } from './brand.js'
import { BrowserDataDialog } from './browser-data-dialog.js'
import { BrowsingHistoryDialog } from './browsing-history-dialog.js'
import { CodePreview } from './code-preview.js'
import {
	CONFIG_GROUP_SECTIONS,
	OWN_ROW_CONFIG_PATHS,
	computerUseEnabled,
	configSearchEntries,
	configSettingsFor,
} from './config-settings-model.js'
import { ConfigSettingsGroup, type PageRows } from './config-settings-section.js'
import { ConnectedBrowsersRow } from './connected-browsers.js'
import { copyPlainText } from './copy-button.js'
import { DecisionModelSection } from './decision-model-section.js'
import {
	engineRowText,
	engineSourceText,
	engineStatusText,
	engineSwitchText,
	plainVersion,
} from './engine-delivery-model.js'
import { EngineUpdateRows, type EngineUpdateTarget } from './engine-updates-section.js'
import { ExportDialog } from './export-dialog.js'
import { EXPORT_COPY } from './export-model.js'
import { ExtensionsSection } from './extensions-section.js'
import { selectExtension, useExtensionsSnapshot } from './extensions-store.js'
import { useEditors } from './file-panel/open-in.js'
import { ComputerUseFirstTry, attentionCopy } from './first-run-extras.js'
import { FontChoice } from './font-choice.js'
import { HooksRows } from './hooks-section.js'
import {
	DownloadIcon,
	FoldersIcon,
	type IconComponent,
	InfoIcon,
	MonitorIcon,
	MoonIcon,
	PuzzleIcon,
	SearchIcon,
	SettingsIcon,
	SunIcon,
	XIcon,
} from './icons.js'
import {
	FAMILY_PREFIX,
	INTERFACE_FONT_CHOICES,
	familyOf,
	parseInterfaceFont,
	useInterfaceFont,
} from './interface-font.js'
import { LocalListeningSettingsContent } from './local-listening-settings.js'
import { LocalSpeechSettingsContent } from './local-speech-settings.js'
import { MacHelperCard, watchMacHelper } from './mac-helper-card.js'
import { MemoryRows } from './memory-section.js'
import { ModelLibrary } from './model-library.js'
import { ModelsSection } from './models-section.js'
import {
	type ModelSettingsTarget,
	NewConversationModelSetting,
} from './new-conversation-model-setting.js'
import { middleEllipsis, tildePath } from './path-display.js'
import type { AddedItem, PluginFilter } from './plugins-view-model.js'
import { backgroundSwitch } from './schedule-model.js'
import { setScheduleService, useSchedule } from './schedule-store.js'
import { SettingsConfirmDialog } from './settings-confirm-dialog.js'
import { SettingsSectionHeader, TextSummary, useDiscardGuard } from './settings-dialog.js'
import { domLanding, landOnSetting } from './settings-landing.js'
import {
	DATA_FOLDER_NOTES,
	DESKTOP_ASKS_QUESTIONS,
	SETTINGS_ENTRIES,
	SETTINGS_SEARCH_SUBTITLE,
	SETTINGS_SECTION_APPLY_NOTE,
	SETTINGS_SECTION_SUBTITLES,
	SETTINGS_SECTION_TITLES,
	type SettingsEntry,
	type UpdateStatusView,
	aboutDetailsText,
	entryIsDrawn,
	installedEntries,
	lastCheckedText,
	matchedParts,
	platformText,
	projectTrustText,
	searchSettings,
	supportsCameraNotch,
	updateStatusView,
	visibleNavGroups,
} from './settings-model.js'
import {
	Row,
	RowFailures,
	SegmentedControl,
	SelectControl,
	SettingsCard,
	Switch,
} from './settings-row.js'
import { CommandShortcutsSection } from './settings-shortcut.js'
import { ShortcutBox } from './settings-shortcut.js'
import { StoragePanel, TrustedFoldersPanel } from './settings-storage.js'
import { SetupImportControl } from './setup-import.js'
import type { Appearance } from './sidebar.js'
import { useSpeakerNames } from './speakers.js'
import { Button } from './ui/button.js'
import { Input } from './ui/input.js'
import { useUnsavedWork } from './unsaved-work.js'
import { type UpdateControls, restartNowNote } from './update-model.js'
import { UpdateNotice, preparingRestart, usePressedRestart } from './update-notice.js'
import type { UsageLimitsControl } from './usage-limits-popover.js'
import { UsageSection } from './usage-section.js'
import { useClock } from './use-clock.js'
import { type ConfigSettingsControls, useConfigSettings } from './use-config-settings.js'
import { useDataExport } from './use-data-export.js'
import { useDecisionModel } from './use-decision-model.js'
import type { DesktopSettingsControls } from './use-desktop-settings.js'
import { type EngineDeliveryControls, useEngineDelivery } from './use-engine-delivery.js'
import { useEngineUpdates } from './use-engine-updates.js'
import { useHooksView } from './use-hooks-view.js'
import { type InstalledAt, useInstalledNames } from './use-installed-names.js'
import type { LocalListeningControls } from './use-local-listening.js'
import type { LocalSpeechControls } from './use-local-speech.js'
import { useSavedMemories, useStandingInstructions } from './use-memory-controls.js'
import { useOsState } from './use-os-state.js'
import { useProviderConnections } from './use-provider-connections.js'
import { useStorageUsage, useTrustedFolders } from './use-storage-views.js'
import { failureKind, listMicrophoneNames } from './voice-capture.js'
import { WorktreesPanel } from './worktrees-panel.js'
import './settings-page.css'

const SECTION_ICONS: Record<SettingsSection, IconComponent> = {
	models: KeyRound as IconComponent,
	usage: Gauge as IconComponent,
	general: SettingsIcon,
	appearance: SunIcon,
	'your-namzu': Bot as IconComponent,
	capabilities: Wrench as IconComponent,
	'computer-use': MousePointer2 as IconComponent,
	notifications: Bell as IconComponent,
	privacy: ShieldCheck as IconComponent,
	plugins: PuzzleIcon,
	projects: FoldersIcon,
	terminal: SquareTerminal as IconComponent,
	keyboard: KeyboardIcon as IconComponent,
	desktop: Monitor as IconComponent,
	about: InfoIcon,
}

/**
 * The settings search, above the sections. Arrows move through what it found and Enter opens it. A
 * narrow dialog collapses it to an icon button that opens the field over the page.
 */
function SettingsSearchField({
	query,
	onQuery,
	open,
	onOpen,
	inputRef,
	toggleRef,
	active,
	onMove,
	onEnter,
}: {
	query: string
	onQuery: (query: string) => void
	open: boolean
	onOpen: (open: boolean) => void
	inputRef: React.RefObject<HTMLInputElement | null>
	toggleRef: React.RefObject<HTMLButtonElement | null>
	/** The id of the highlighted result, while there is one. */
	active?: string
	onMove: (by: 1 | -1) => void
	onEnter: () => void
}) {
	return (
		<div className="settings-nav-search" data-open={open ? 'true' : undefined}>
			<Button
				ref={toggleRef}
				variant="ghost-muted"
				size="icon-xs"
				className="settings-nav-search-toggle"
				aria-label="Open settings search"
				onClick={() => {
					onOpen(true)
					requestAnimationFrame(() => inputRef.current?.focus())
				}}
			>
				<SearchIcon aria-hidden="true" />
			</Button>
			<div className="settings-nav-search-field">
				<SearchIcon aria-hidden="true" />
				<input
					ref={inputRef}
					type="search"
					aria-label="Search settings"
					aria-activedescendant={active}
					placeholder="Search"
					value={query}
					autoComplete="off"
					spellCheck={false}
					onChange={(event) => onQuery(event.target.value)}
					onKeyDown={(event) => {
						if (event.nativeEvent.isComposing || !query.trim()) return
						if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
							event.preventDefault()
							onMove(event.key === 'ArrowDown' ? 1 : -1)
						} else if (event.key === 'Enter') {
							event.preventDefault()
							onEnter()
						}
					}}
					onBlur={() => {
						if (!query) onOpen(false)
					}}
				/>
				{query && (
					<Button
						variant="ghost-muted"
						size="icon-xs"
						aria-label="Clear settings search"
						onClick={() => {
							onQuery('')
							inputRef.current?.focus()
						}}
					>
						<XIcon aria-hidden="true" />
					</Button>
				)}
			</div>
		</div>
	)
}

/** A narrow window shows the icons alone: the button under the pointer then says its page's name. */
export function nameIfHidden(button: {
	title: string
	querySelector(selector: string): {
		clientWidth: number
		scrollWidth: number
		textContent: string | null
	} | null
}) {
	const name = button.querySelector('span')
	// Hidden or cut short, the name takes more room than it is drawn in.
	button.title = name && name.scrollWidth > name.clientWidth ? (name.textContent ?? '') : ''
}

/**
 * The left column under the search: the sections in groups with a hairline between them. While a
 * search is typed only the sections with a match are listed. It never scrolls.
 */
export function SettingsSidebar({
	section,
	onSection,
	matches,
}: {
	section: SettingsSection
	onSection: (section: SettingsSection) => void
	/** The search results; their sections are the ones listed. Absent: every section. */
	matches?: readonly SettingsEntry[]
}) {
	const groups = visibleNavGroups(matches)
	const nav = useRef<HTMLElement>(null)
	// A title has to be there before focus arrives, so it follows the column's width.
	useEffect(() => {
		const column = nav.current
		if (!column) return
		const name = () => {
			for (const button of column.querySelectorAll('button')) nameIfHidden(button)
		}
		name()
		if (typeof ResizeObserver === 'undefined') return
		const observer = new ResizeObserver(name)
		observer.observe(column)
		return () => observer.disconnect()
	})
	return (
		<div className="settings-sidebar-content">
			<nav ref={nav} className="settings-sidebar-navigation" aria-label="Settings sections">
				{groups.map((group, index) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: the groups are a fixed list
					<div key={index} className="settings-nav-group">
						{group.map((id) => {
							const Icon = SECTION_ICONS[id]
							return (
								<button
									key={id}
									type="button"
									aria-current={section === id ? 'page' : undefined}
									onClick={() => onSection(id)}
								>
									<Icon aria-hidden="true" />
									<span>{SETTINGS_SECTION_TITLES[id]}</span>
								</button>
							)
						})}
					</div>
				))}
				{groups.length === 0 && <p className="settings-nav-empty">No section matches.</p>}
			</nav>
		</div>
	)
}

export interface SettingsPageProps {
	/** Opens a page in the conversation's browser; absent where there is none. */
	onOpenAddress?: (address: string) => void
	section: SettingsSection
	onSection: (section: SettingsSection, focusId?: string) => void
	/** A setting the page should scroll to and focus after it renders, from a search result. */
	focusId?: string
	/** Changes with every ask to open Settings, so a search typed earlier gives way to the one asked for. */
	request?: number
	settings: DesktopSettingsControls
	appearance: Appearance
	onAppearanceChange: (value: Appearance) => void
	/** Ordinary projects only: no Pal workspace, no chat. */
	projects: ProjectView[]
	onRemoveProject?: (project: ProjectView, trigger: HTMLElement | null) => void
	/** Points a project whose folder is gone at its new place; absent where the window cannot ask. */
	onLocateProject?: (project: ProjectView) => void
	/** Absent in a window that has no updater. */
	update?: UpdateControls & { info?: UpdateInfo }
	/** Where an engine update's terminal tab opens: this pane and the project in front. */
	engineTarget?: EngineUpdateTarget
	/**
	 * Where the conversation in front reads its plugins and connectors, when that is not the project
	 * alone: its session, and the folder of its own copy of the project.
	 */
	installedAt?: InstalledAt
	/** Where the page puts its way of asking whether a save is still on its way, for the dialog. */
	pendingSave?: { current: ConfigSettingsControls['pendingSave'] }
	modelSettingsTarget?: ModelSettingsTarget
	/** The conversation in front, so a paused subscription is shown for it. */
	activeSessionId?: string
	speech: LocalSpeechControls
	/** The downloaded voice input engine (speech to text). */
	listening: LocalListeningControls
	info?: DesktopInfo
	infoError?: string
	onOpenFolder?: (kind: DataFolderKind) => void
	/** Closes Settings and shows the Plugins page, on a chip when one is named; absent where there is no such page. */
	onOpenPlugins?: (chip?: PluginFilter, item?: AddedItem) => void
	/** The usage limits the Usage section lists; absent where the window has none to show. */
	usage?: UsageLimitsControl
	/** The clock is passed in so relative times are deterministic in tests. */
	now: number
}

type ShellChoice = { value: string; label: string }

/** The shells a new terminal tab can open; `undefined` until main answers, `null` where there are no terminals. */
function useTerminalShells(): ShellChoice[] | null | undefined {
	const bridge = typeof window === 'undefined' ? undefined : window.namzu
	const [shells, setShells] = useState<ShellChoice[]>()
	useEffect(() => {
		let live = true
		void bridge?.terminalShells?.().then(
			(list) => live && setShells(list),
			() => undefined,
		)
		return () => {
			live = false
		}
	}, [bridge])
	return bridge?.terminalShells ? shells : null
}

/** What the dialog's search needs from the engine's rows and the machine, and what it found. */
interface SettingsSearch {
	query: string
	results: SettingsEntry[]
	shells: ShellChoice[] | null | undefined
	config: ConfigSettingsControls
	hasAppUpdater: boolean
	os: OsState | null | undefined
}

function useSettingsSearch(query: string, props: SettingsPageProps): SettingsSearch {
	const { update } = props
	const projectId = props.engineTarget?.projectId
	const projectName = openProjectName(props)
	const shells = useTerminalShells()
	const os = useOsState(typeof window === 'undefined' ? undefined : window.namzu)
	const read = useConfigSettings(
		typeof window === 'undefined' ? undefined : window.namzu,
		true,
		projectId,
	)
	if (props.pendingSave) props.pendingSave.current = read.pendingSave
	const config = projectName ? { ...read, projectName } : read
	const delivery = useEngineDelivery()
	const editors = useEditors(typeof window === 'undefined' ? undefined : window.namzu)
	const speakers = useSpeakerNames()
	// A row that does nothing here is neither shown nor found by search.
	const hasAppUpdater = update !== undefined && update.state.status !== 'disabled'
	const facts = {
		shells,
		hasAppUpdater,
		canFetchEngines: delivery !== undefined,
		editors: editors.length,
		speakers: speakers.length,
		speakerChosen: Boolean(props.settings.settings?.speaker),
		cleanup: props.settings.settings?.dictationCleanup === true,
		dictationKey: chosenKey(os?.platform, props.settings.settings),
		os,
	}
	// What a person added is found too, where the Plugins page can be opened at it.
	const added = useInstalledNames(
		typeof window === 'undefined' ? undefined : window.namzu,
		projectId,
		Boolean(props.onOpenPlugins) && query.trim().length > 0,
		props.installedAt,
	)
	const results = searchSettings(query, [
		...[...SETTINGS_ENTRIES, ...configSearchEntries(config.view)].filter((entry) =>
			entryIsDrawn(entry.id, facts),
		),
		...(props.onOpenPlugins ? installedEntries(added) : []),
	])
	return { query, results, shells, config, hasAppUpdater, os }
}

/** The Plugins page's chip for each kind of thing a person added. */
const ITEM_CHIPS: Readonly<Record<AddedItem['kind'], PluginFilter>> = {
	connector: 'connectors',
	plugin: 'plugins',
	skill: 'skills',
}

/** The rows of this page that hold one of the preferences a refused change named. */
export function failedRows(
	failed: readonly (keyof DesktopSettings)[],
	section: SettingsSection,
): string[] {
	return DESKTOP_KEYED_ENTRIES.filter(
		(entry) => failed.includes(entry.key) && placementOfId(entry.id)?.section === section,
	).map((entry) => entry.id)
}

/** The open project's name: the one whose config file the engine settings are read with. */
const openProjectName = (props: SettingsPageProps) =>
	props.projects.find((project) => project.id === props.engineTarget?.projectId)?.name

/** The page's content on its own: the search is typed elsewhere and passed in as `query`. */
export function SettingsPage(props: SettingsPageProps & { query?: string }) {
	const search = useSettingsSearch(props.query ?? '', props)
	return <SettingsContent {...props} search={search} />
}

/** Where a search result leads: its row in Settings, or the thing added on the Plugins page. */
function openResult(
	entry: SettingsEntry,
	props: Pick<SettingsPageProps, 'onSection' | 'onOpenPlugins'>,
) {
	if (entry.item) return props.onOpenPlugins?.(ITEM_CHIPS[entry.item.kind], entry.item)
	// An extension's screen left open would stand where this row is drawn.
	if (entry.section === 'plugins') selectExtension(undefined)
	props.onSection(entry.section, entry.id)
}

const resultId = (entry: SettingsEntry) => `settings-result-${entry.id.replace(/\s+/g, '-')}`

function SettingsContent(
	props: SettingsPageProps & {
		search: SettingsSearch
		onQuery?: (query: string) => void
		/** The result the arrows are on. */
		highlighted?: SettingsEntry
	},
) {
	const { section, focusId, search } = props
	const { query, results, shells, config, hasAppUpdater, os } = search
	const searching = query.trim().length > 0
	// An extension's own screen names the extension; the list under Extensions has the page's header.
	const openExtension = useExtensionsSnapshot().selected !== undefined && section === 'plugins'
	const page = useRef<HTMLElement>(null)
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new target or section is the trigger.
	useEffect(() => {
		if (!focusId || searching) return
		return landOnSetting(focusId, page.current, domLanding())
	}, [focusId, section, searching, props.request, config.view !== undefined])
	// A refused change is said under the row it was made in; the top of the page keeps what has no row
	// here (a failed read, or a change made on another page).
	const rowFailures = new Map(
		searching
			? []
			: failedRows(props.settings.failed ?? [], section).map((id) => [id, props.settings.error]),
	)
	return (
		<section
			key={section}
			ref={page}
			id="settings-content"
			className="settings-page"
			aria-label="Settings"
			tabIndex={-1}
		>
			<div className="settings-page-content">
				<RowFailures.Provider value={rowFailures}>
					{/* An open extension's screen draws its own header: it names the extension. The list under
				    Extensions has this one. */}
					{(searching || !openExtension) && (
						<header className="settings-page-header">
							<div>
								<h1>{searching ? 'Search results' : SETTINGS_SECTION_TITLES[section]}</h1>
								<p>{searching ? SETTINGS_SEARCH_SUBTITLE : SETTINGS_SECTION_SUBTITLES[section]}</p>
							</div>
							{!searching && section === 'appearance' && (
								<AppearanceReset settings={props.settings} config={config} />
							)}
						</header>
					)}
					{/* Only an engine that leaves open conversations as they are says its rows wait for a new one. */}
					{!searching &&
						SETTINGS_SECTION_APPLY_NOTE[section] &&
						configSettingsFor(config.view, section).some(
							(row) => row.appliesWhen === 'next-conversation',
						) && (
							<p className="settings-note settings-section-note">
								{SETTINGS_SECTION_APPLY_NOTE[section]}
							</p>
						)}
					{props.settings.error && rowFailures.size === 0 && (
						<p role="alert" className="settings-error">
							{props.settings.error}
						</p>
					)}
					{searching ? (
						<section aria-label="Search results" className="settings-results">
							<h2 className="settings-section-title">
								{results.length
									? `${results.length} ${results.length === 1 ? 'result' : 'results'}`
									: 'No results'}
							</h2>
							{results.length === 0 && (
								<p className="settings-help">
									No setting matches “{query.trim()}”. Try a shorter word, like “update” or “theme”.
								</p>
							)}
							<ul>
								{results.map((entry) => (
									<li key={entry.id}>
										<button
											type="button"
											id={resultId(entry)}
											data-active={entry.id === props.highlighted?.id || undefined}
											onClick={() => {
												props.onQuery?.('')
												openResult(entry, props)
											}}
										>
											<span className="settings-result-label">
												{matchedParts(entry.label, query).map((part, index) =>
													part.match ? (
														// biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one name, in order
														<mark key={index}>{part.text}</mark>
													) : (
														part.text
													),
												)}
											</span>
											<span className="settings-result-section">
												{SETTINGS_SECTION_TITLES[entry.section]}
												{entry.heading ? ` › ${entry.heading}` : ''}
											</span>
											{entry.description && (
												<span className="settings-result-description">{entry.description}</span>
											)}
										</button>
									</li>
								))}
							</ul>
						</section>
					) : (
						<SectionBody
							{...props}
							shells={shells}
							hasAppUpdater={hasAppUpdater}
							config={config}
							os={os}
						/>
					)}
				</RowFailures.Provider>
			</div>
		</section>
	)
}

export interface SettingsDialogProps extends SettingsPageProps {
	onClose: () => void
	/** Where the focus goes when the dialog closes: the control that opened it. */
	returnFocus?: () => HTMLElement | null
	/** A confirmation another part of the app asks while Settings is open; it stacks above this dialog. */
	stacked?: ReactNode
}

/**
 * Settings as a dialog over the app: a title band, the search and the sections on the left, the
 * chosen section on the right. The app behind is inert and dimmed. Esc clears a typed search first
 * and then closes; so do the X button and a click on the dimmed area.
 */
export function SettingsDialog({ onClose, returnFocus, stacked, ...props }: SettingsDialogProps) {
	const search = useRef<HTMLInputElement>(null)
	const searchToggle = useRef<HTMLButtonElement>(null)
	const pendingSave = useRef<ConfigSettingsControls['pendingSave']>(undefined)
	const { popup, guard, question } = useDiscardGuard(() => pendingSave.current?.())
	const openPlugins = props.onOpenPlugins
	const openAddress = props.onOpenAddress
	const [query, setQuery] = useState('')
	// Only a narrow dialog shows the field behind an icon; this is whether that icon was pressed.
	const [searchOpen, setSearchOpen] = useState(false)
	// biome-ignore lint/correctness/useExhaustiveDependencies: an ask from outside is the trigger
	useEffect(() => setQuery(''), [props.section, props.focusId, props.request])
	// Ctrl+F (Cmd+F on macOS) goes to the search, as in a browser's page find. On a Mac, Control+F
	// moves the caret in a text box and is left to it.
	useEffect(() => {
		const mac = /Mac/.test(navigator.platform)
		const onKey = (event: KeyboardEvent) => {
			if (!primaryShortcutModifier(event, mac) || event.altKey || event.shiftKey) return
			if (event.key.toLowerCase() !== 'f') return
			event.preventDefault()
			setSearchOpen(true)
			requestAnimationFrame(() => search.current?.focus())
		}
		document.addEventListener('keydown', onKey)
		return () => document.removeEventListener('keydown', onKey)
	}, [])
	return (
		<Dialog.Root
			open
			onOpenChange={(open, details) => {
				if (open) return
				if (details.reason === 'escape-key' && query) {
					setQuery('')
					details.cancel()
					return
				}
				// Only a field opened over the page from its icon is something to close before the dialog.
				const field = search.current?.parentElement
				if (
					details.reason === 'escape-key' &&
					searchOpen &&
					field &&
					getComputedStyle(field).position === 'absolute'
				) {
					setSearchOpen(false)
					requestAnimationFrame(() => searchToggle.current?.focus())
					details.cancel()
					return
				}
				if (!guard(onClose)) details.cancel()
			}}
		>
			<Dialog.Portal>
				<Dialog.Backdrop className="settings-dialog-scrim" />
				<Dialog.Viewport className="settings-dialog-viewport">
					<Dialog.Popup
						ref={popup}
						className="settings-dialog"
						aria-modal="true"
						// The update page is where a restart is pressed: it must not hold that restart itself.
						// Other sections may hold a draft, so they count like any dialog.
						data-update-passable={
							props.section === 'desktop' && query.trim() === '' ? '' : undefined
						}
						// A narrow dialog keeps the field behind its icon, and a hidden field takes no focus.
						initialFocus={() =>
							props.focusId ? false : search.current?.offsetParent ? search.current : true
						}
						finalFocus={returnFocus}
					>
						<header className="settings-dialog-title">
							<Dialog.Title>Settings</Dialog.Title>
							<Dialog.Close
								className="settings-dialog-close"
								aria-label="Close settings"
								render={<Button variant="ghost-muted" size="icon-xs" />}
							>
								<XIcon aria-hidden="true" />
							</Dialog.Close>
						</header>
						<SettingsDialogLayout
							{...props}
							// The Plugins page takes this one's place, so it is a way of closing too.
							{...(openPlugins
								? { onOpenPlugins: (chip, item) => void guard(() => openPlugins(chip, item)) }
								: {})}
							// Opening a visited page closes this one too.
							{...(openAddress
								? { onOpenAddress: (address) => void guard(() => openAddress(address)) }
								: {})}
							query={query}
							onQuery={setQuery}
							searchOpen={searchOpen}
							onSearchOpen={setSearchOpen}
							searchRef={search}
							searchToggleRef={searchToggle}
							pendingSave={pendingSave}
						/>
						{stacked}
						{question}
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}

function SettingsDialogLayout({
	query,
	onQuery: setQuery,
	searchOpen,
	onSearchOpen,
	searchRef,
	searchToggleRef,
	...props
}: SettingsPageProps & {
	query: string
	onQuery: (query: string) => void
	searchOpen: boolean
	onSearchOpen: (open: boolean) => void
	searchRef: React.RefObject<HTMLInputElement | null>
	searchToggleRef: React.RefObject<HTMLButtonElement | null>
}) {
	const search = useSettingsSearch(query, props)
	const searching = query.trim().length > 0
	// The result the arrows are on, for the search as typed now: typing starts again at the first.
	// Kept by name, not place: results still loading may arrive above it.
	const [moved, setMoved] = useState({ query: '', id: '' })
	const count = searching ? search.results.length : 0
	const at =
		moved.query === query
			? Math.max(
					search.results.findIndex((entry) => entry.id === moved.id),
					0,
				)
			: 0
	const highlighted = count > 0 ? search.results[at] : undefined
	const highlightedId = highlighted ? resultId(highlighted) : undefined
	useEffect(() => {
		if (highlightedId) document.getElementById(highlightedId)?.scrollIntoView({ block: 'nearest' })
	}, [highlightedId])
	// A restart that waits can be taken back from here while the update page's own block is away.
	const update = props.update
	const waitingElsewhere =
		update?.state.status === 'ready' &&
		update.state.waiting !== undefined &&
		(props.section !== 'desktop' || searching)
	// Taking it back removes the foot and the control that was pressed: the focus stays in Settings.
	const cancelFromFoot = () => {
		update?.onCancel?.()
		document.getElementById('settings-content')?.focus()
	}
	return (
		<div className="settings-dialog-body">
			<aside className="settings-dialog-nav" aria-label="Settings navigation">
				<SettingsSearchField
					query={query}
					onQuery={setQuery}
					open={searchOpen}
					onOpen={onSearchOpen}
					inputRef={searchRef}
					toggleRef={searchToggleRef}
					active={highlightedId}
					onMove={(by) => {
						const next = search.results[(at + by + count) % count]
						if (next) setMoved({ query, id: next.id })
					}}
					onEnter={() => {
						if (!highlighted) return
						setMoved({ query: '', id: '' })
						setQuery('')
						openResult(highlighted, props)
					}}
				/>
				<SettingsSidebar
					section={props.section}
					onSection={(section) => {
						setQuery('')
						// The Plugins entry is the Plugins page itself; the section here is reached from it.
						if (section === 'plugins' && props.onOpenPlugins) props.onOpenPlugins()
						else props.onSection(section)
					}}
					matches={searching ? search.results : undefined}
				/>
				{waitingElsewhere && update && (
					<div className="settings-update-foot">
						<UpdateNotice
							controls={{ ...update, onCancel: cancelFromFoot }}
							inSettings
							onFocusLost={() => document.getElementById('settings-content')?.focus()}
						/>
						{/* The icon-only column has no room for the row: one button takes the restart back.
						    Going to the update page instead would end what holds it, this dialog. */}
						<Button
							variant="ghost-muted"
							size="icon"
							className="settings-update-foot-button"
							aria-label="Don’t restart"
							title="Update waiting. Don’t restart"
							onClick={cancelFromFoot}
						>
							<TimerOff aria-hidden="true" />
						</Button>
					</div>
				)}
			</aside>
			<SettingsContent {...props} search={search} onQuery={setQuery} highlighted={highlighted} />
		</div>
	)
}

/**
 * The sections that draw the engine's own rows under the app's. A section the engine files a row
 * under but that is missing here shows nothing: the row exists and no one can reach it.
 */
export const ENGINE_ROW_SECTIONS: readonly SettingsSection[] = CONFIG_GROUP_SECTIONS

interface SectionProps extends SettingsPageProps {
	shells: ShellChoice[] | null | undefined
	hasAppUpdater: boolean
	config: ConfigSettingsControls
	os: OsState | null | undefined
}

/** The page heading above is the section's name, so the body does not repeat it. */
function SectionBody(props: SectionProps) {
	return (
		<div className="settings-section" data-section={props.section}>
			<SectionRows {...props} />
		</div>
	)
}

/**
 * One page: the app's own rows and the engine's, under the headings `settings-placement.ts` gives
 * the page. A page whose rows are mostly the app's own (Appearance, About) draws them in blocks;
 * the engine's rows join the heading they are placed under.
 */
function SectionRows(props: SectionProps) {
	const { section, config } = props
	const rows = (blocks: readonly PageRows[], omit?: readonly string[]) => (
		<ConfigSettingsGroup section={section} config={config} blocks={blocks} omit={omit} />
	)
	switch (section) {
		case 'models':
			return <ModelsPage {...props} />
		case 'usage':
			return rows([
				{
					heading: 'Your usage limits',
					hideHeading: true,
					card: false,
					before: <UsageSection control={props.usage} />,
				},
			])
		case 'general':
			return rows([
				{ heading: 'When Namzu starts', hideHeading: true, before: <GeneralSection {...props} /> },
				{ heading: 'Conversations', before: <ConversationRows {...props} /> },
				{ heading: 'Import', before: <ImportRow /> },
			])
		case 'appearance':
			return rows([
				{ heading: 'Theme and fonts', hideHeading: true, before: <ThemeAndFontRows {...props} /> },
				{ heading: 'Conversation', before: <ConversationLookRows {...props} /> },
				{ heading: 'Code', before: <CodeLookRows {...props} /> },
				{ heading: 'Accessibility', before: <AccessibilityRows {...props} /> },
				{ heading: 'Popups', before: <PopupRows {...props} /> },
			])
		case 'your-namzu':
			return <YourNamzuRows {...props} />
		case 'capabilities':
			return rows([
				{
					heading: 'Web and browser',
					after: <BuiltInBrowserRows {...props} />,
				},
			])
		case 'computer-use':
			return rows([
				{
					heading: 'Computer Use bar',
					after: <ScreenTaskRows settings={props.settings} os={props.os} />,
				},
				{
					heading: 'App permissions',
					after: <AllowedAppsRow />,
					before: (
						<>
							{computerUseEnabled(config.saved) ? (
								<MacHelperCard
									api={typeof window === 'undefined' ? undefined : window.namzu}
									placement="settings"
								/>
							) : null}
							<ComputerUseFirstTry
								api={typeof window === 'undefined' ? undefined : window.namzu}
								settings={props.settings.settings}
								enabled={config.saved ? computerUseEnabled(config.saved) : undefined}
								target={{
									projectId: props.engineTarget?.projectId,
									sessionId: props.activeSessionId,
								}}
							/>
						</>
					),
				},
				{ heading: 'Models and diagnostics' },
			])
		case 'notifications':
			return rows([
				{
					heading: 'Conversations',
					before: <NotificationsSection {...props} />,
				},
			])
		case 'privacy':
			return rows([
				{
					heading: 'Privacy controls',
					hideHeading: true,
					card: false,
					// There is no recorder on a Mac.
					before: props.os?.platform === 'darwin' ? null : <PrivacySection {...props} />,
				},
			])
		case 'plugins':
			return <PluginsPage {...props} />
		case 'projects':
			return rows(
				[
					{ heading: 'Your projects', before: <ProjectsSection {...props} /> },
					{ heading: 'Git', before: <GitRows {...props} /> },
					{ heading: 'Worktrees', before: <WorktreesRow /> },
				],
				OWN_ROW_CONFIG_PATHS,
			)
		case 'terminal':
			return rows([
				{
					heading: 'Terminal tab',
					...(props.shells === null ? {} : { before: <TerminalSettings {...props} /> }),
				},
			])
		case 'keyboard':
			return rows([
				{ heading: 'Message box', before: <MessageBoxRows {...props} /> },
				{
					heading: 'Command shortcuts',
					hideHeading: true,
					card: false,
					before: <CommandShortcutsSection settings={props.settings} />,
				},
				{ heading: 'Global shortcuts', before: <GlobalShortcutRows {...props} /> },
			])
		case 'desktop':
			return rows([
				{ heading: 'Updates', card: false, before: <UpdatesRows {...props} /> },
				...(props.os?.loginItem
					? [{ heading: 'Startup', before: <StartupRows {...props} /> }]
					: []),
				{ heading: 'Keep awake', before: <KeepAwakeRows {...props} /> },
				{ heading: 'Voice', hideHeading: true, card: false, before: <SpeechSection {...props} /> },
				{ heading: 'System', before: <SystemRows {...props} /> },
				{ heading: 'Namzu engine', before: <NamzuEngineRows {...props} /> },
				{
					heading: 'Storage',
					before: (
						<>
							<StorageRow />
							<ExportRow />
						</>
					),
				},
			])
		case 'about':
			return rows([
				{
					heading: 'About Namzu',
					hideHeading: true,
					card: false,
					before: <AboutSection {...props} />,
				},
			])
	}
}

/**
 * Models: the providers, the model a new conversation starts with, and the decision model. The
 * decision model's own section replaces the file-only row once the engine can describe it; an
 * engine that cannot keeps the row that points at the config file.
 */
function ModelsPage(props: SectionProps) {
	const bridge = typeof window === 'undefined' ? undefined : window.namzu
	const decision = useDecisionModel(bridge, props.activeSessionId)
	const own = decision.loading || decision.view !== null
	return (
		<ConfigSettingsGroup
			section="models"
			config={props.config}
			omit={own ? ['decision'] : undefined}
			blocks={[
				{ heading: 'Your models', hideHeading: true, card: false, before: <ModelsContainer /> },
				{
					heading: 'Choosing a model',
					before: (
						<NewConversationModelSetting
							settings={props.settings}
							target={props.modelSettingsTarget}
						/>
					),
				},
				{
					heading: 'Local model library',
					before:
						bridge?.voiceModels && bridge.voiceModelAction ? (
							<ModelLibrary
								api={bridge}
								config={props.config}
								decision={decision}
								onSection={props.onSection}
							/>
						) : (
							<p className="settings-note settings-section-note" id="setting-model-library">
								The model library is unavailable in this window. Reopen Namzu Desktop to try again.
							</p>
						),
				},
				{
					heading: 'Decision model',
					...(own ? { before: <DecisionModelSection control={decision} /> } : {}),
				},
			]}
		/>
	)
}

/** Your Namzu: what Namzu knows about you, how it replies and what it learns. */
function YourNamzuRows(props: SectionProps) {
	const { engineTarget, projects } = props
	const bridge = typeof window === 'undefined' ? undefined : window.namzu
	const projectId = engineTarget?.projectId
	const [open, setOpen] = useState(false)
	const instructions = useStandingInstructions(bridge)
	const memory = useSavedMemories(bridge, projectId, open)
	const common = {
		instructions,
		memory: { ...memory, open, setOpen },
		hasProject: projectId !== undefined,
		projectName: projects.find((project) => project.id === projectId)?.name,
	}
	return (
		<ConfigSettingsGroup
			section="your-namzu"
			config={props.config}
			blocks={[
				...(instructions.supported
					? [
							{
								heading: 'Instructions',
								hideHeading: true,
								before: <MemoryRows {...common} only="instructions" />,
							},
						]
					: []),
				...(memory.supported
					? [{ heading: 'Memory', before: <MemoryRows {...common} only="memory" /> }]
					: []),
			]}
		/>
	)
}

/**
 * Plugins: only the plugin settings. The list of what you have plugged in, connectors included, is
 * the Plugins page (the sidebar), so here one line and a button open it; a program's own screen
 * still opens here, because it holds settings.
 */
function PluginsPage(props: SectionProps) {
	const snap = useExtensionsSnapshot()
	const onOpen = props.onOpenPlugins
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new ask to open Settings is the trigger.
	useEffect(() => {
		// A link or a search result for connectors or extensions is that chip of the Plugins page.
		if (props.focusId === 'plugins-manage') onOpen?.('all')
		if (props.focusId === 'mcpServers') onOpen?.('connectors')
		if (props.focusId === 'plugins-extensions') onOpen?.('extensions')
	}, [props.focusId, props.request])
	const hooks: PageRows[] = [{ heading: 'Hooks', before: <HooksContainer {...props} /> }]
	const bridge = typeof window === 'undefined' ? undefined : window.namzu
	// Nothing is drawn here: a search result for these lands on the page's own anchors.
	const top = (
		<div id="setting-plugins-manage">
			<div id="setting-plugins-extensions" />
			<div id="setting-mcpServers" />
		</div>
	)
	return (
		<>
			{snap.selected === undefined && top}
			{snap.selected === undefined && (
				<ConfigSettingsGroup
					section="plugins"
					config={props.config}
					omit={OWN_ROW_CONFIG_PATHS}
					blocks={hooks}
				/>
			)}
			<ExtensionsSection api={bridge} embedded={snap.selected === undefined} listless />
		</>
	)
}

/**
 * The browser beside a conversation: what opens in it, how long its sign-ins last, where a link in a
 * reply goes, and the table of the browsers Namzu can use. They sit in Tools after the engine's own
 * Browser rows, because they are about the same thing from the app's side; the engine's Site
 * permissions do not govern this pane, which opens any web address a person or a link gives it.
 */
function BuiltInBrowserRows({ settings, onOpenAddress }: SectionProps) {
	const saved = settings.settings
	const cookies = catalogueEntry('browser-cookies').control as {
		options: readonly CatalogueOption[]
	}
	const agentBrowser = catalogueEntry('agent-browser').control as {
		options: readonly CatalogueOption[]
	}
	const bridge = typeof window === 'undefined' ? undefined : window.namzu
	return (
		<>
			<CatalogueRow id="browser-auto-open">
				<AppSwitch
					settings={settings}
					settingKey="autoOpenFiles"
					label={labelOf('browser-auto-open')}
					checked={saved?.autoOpenFiles ?? true}
					disabled={!saved}
					onChange={(value) => void settings.change({ autoOpenFiles: value })}
				/>
			</CatalogueRow>
			<CatalogueRow id="browser-cookies">
				<SelectControl
					label={labelOf('browser-cookies')}
					value={saved?.browserCookies ?? 'conversation'}
					disabled={!saved}
					onChange={(value) =>
						void settings.change({ browserCookies: value as BrowserCookieScope })
					}
				>
					{cookies.options.map((option) => (
						<option
							key={option.value}
							value={option.value}
							data-default={defaultMarked('browser-cookies', option.value, option.label)}
						>
							{option.label}
						</option>
					))}
				</SelectControl>
			</CatalogueRow>
			<CatalogueRow id="agent-browser">
				<SelectControl
					label={labelOf('agent-browser')}
					value={saved?.agentBrowser ?? 'pane'}
					disabled={!saved}
					onChange={(value) => void settings.change({ agentBrowser: value as AgentBrowserPlace })}
				>
					{agentBrowser.options.map((option) => (
						<option
							key={option.value}
							value={option.value}
							data-default={defaultMarked('agent-browser', option.value, option.label)}
						>
							{option.label}
						</option>
					))}
				</SelectControl>
			</CatalogueRow>
			<CatalogueRow id="open-links-in-browser">
				<AppSwitch
					settings={settings}
					settingKey="openLinksInBrowser"
					label={labelOf('open-links-in-browser')}
					checked={saved?.openLinksInBrowser ?? true}
					disabled={!saved}
					onChange={(value) => void settings.change({ openLinksInBrowser: value })}
				/>
			</CatalogueRow>
			<CatalogueRow id="open-local-links-in-browser">
				<AppSwitch
					settings={settings}
					settingKey="openLocalLinksInBrowser"
					label={labelOf('open-local-links-in-browser')}
					checked={saved?.openLocalLinksInBrowser ?? true}
					disabled={!saved}
					onChange={(value) => void settings.change({ openLocalLinksInBrowser: value })}
				/>
			</CatalogueRow>
			<BrowsingHistoryRow onOpen={onOpenAddress} />
			<BrowsingDataRow />
			<AllowedSitesRow />
			<ConnectedBrowsersRow bridge={bridge} />
		</>
	)
}

function HooksContainer({ engineTarget, projects, config }: SectionProps) {
	const bridge = typeof window === 'undefined' ? undefined : window.namzu
	const projectId = engineTarget?.projectId
	const hooks = useHooksView(bridge, projectId)
	return (
		<HooksRows
			hooks={hooks}
			config={config}
			projectName={projects.find((project) => project.id === projectId)?.name}
		/>
	)
}

function ModelsContainer() {
	const bridge = typeof window === 'undefined' ? undefined : window.namzu
	return <ModelsSection connections={useProviderConnections(bridge, true)} />
}

const STARTUP_CHOICES = (
	catalogueEntry('startup').control as { options: readonly CatalogueOption[] }
).options.map((option) => ({
	value: option.value as StartupBehavior,
	label: option.label,
	shortLabel: option.value === 'continue' ? 'Resume' : 'Home screen',
}))

/** Whether a change to this row waits for a restart, which the row's badge says. */
function waitsForRestart(entry: CatalogueEntry): boolean {
	return entry.appliesWhen === 'next-start' || entry.appliesWhen === 'next-launch'
}

/**
 * The short line under a row's description. The default is marked inside the control and the
 * section note covers the common apply time, so only a row whose apply differs from its section
 * says so here; a row that waits for a restart carries a badge instead.
 */
function catalogueMeta(entry: CatalogueEntry): string {
	// The engine switch already explains when the newer version starts.
	return waitsForRestart(entry) || entry.id === 'keep-engine' ? '' : (entry.appliesNote ?? '')
}

export function ScreenTaskRows({
	settings,
	os,
}: { settings: DesktopSettingsControls; os?: OsState | null }) {
	const toggles = [
		['screen-task-replies', 'screenTaskReplies'],
		['screen-task-notch', 'screenTaskNotch'],
		['screen-task-full-access', 'screenTaskFullAccess'],
		['screen-task-continuous-voice', 'screenTaskContinuousVoice'],
		['screen-task-voice-sounds', 'screenTaskVoiceSounds'],
		['voice-history-recall', 'voiceHistoryRecall'],
	] as const
	return (
		<>
			{settings.confirmation?.patch.screenTaskFullAccess === true && (
				<SettingsConfirmDialog
					copy={{
						title: 'Turn on full access for the Computer Use bar?',
						description:
							'The bar can use your mouse and keyboard without asking, except before a step that sends, deletes or pays. Screenshots may be sent to the selected model. Operating system permissions still apply. Turning full access on or off ends the current bar session.',
						confirm: 'Turn on full access',
						cancel: 'Cancel',
					}}
					onConfirm={settings.confirm}
					onCancel={settings.dismiss}
				/>
			)}
			{toggles
				.filter(([id]) => id !== 'screen-task-notch' || supportsCameraNotch(os))
				.map(([id, key]) => (
					<CatalogueRow key={id} id={id}>
						<AppSwitch
							settings={settings}
							settingKey={key}
							label={labelOf(id)}
							checked={settings.settings?.[key] ?? Boolean(catalogueEntry(id).default)}
							disabled={!settings.settings}
							onChange={(value) => void settings.change({ [key]: value })}
						/>
					</CatalogueRow>
				))}
		</>
	)
}

/** A catalogue row's name, so a control's accessible name is the row's label. */
function labelOf(id: string): string {
	return catalogueEntry(id).label
}

/** Whether a drop-down marks this choice as the default one in its list. */
export function defaultMarked(id: string, value: string, text: string): boolean {
	// A choice already called Default (the code colours) is not marked twice.
	return String(catalogueEntry(id).default) === value && !/^default$/i.test(text.trim())
}

/** A row whose label, help, default and apply time all come from the settings catalogue. */
function CatalogueRow({
	id,
	stacked,
	below,
	children,
	label,
	description,
	child,
	note,
}: {
	id: string
	/** A line about the value now chosen, drawn under the row's own help. */
	note?: string
	stacked?: boolean
	below?: ReactNode
	children?: ReactNode
	/** The name this system calls it, when it differs from the catalogue's. */
	label?: string
	/** What it does on this system, when the catalogue's words are for every system. */
	description?: string
	child?: boolean
}) {
	const entry = catalogueEntry(id)
	return (
		<Row
			id={id}
			label={label ?? entry.label}
			child={child}
			description={description ?? entry.description}
			meta={[catalogueMeta(entry), note].filter(Boolean).join(' ')}
			badge={
				// The startup label and the restore-tabs description already give the timing.
				waitsForRestart(entry) && id !== 'startup' && id !== 'terminal-restore'
					? { text: 'After restart', sentence: appliesText(entry) }
					: undefined
			}
			stacked={stacked}
			below={below}
		>
			{children}
		</Row>
	)
}

export function GeneralSection({ settings }: SectionProps) {
	const value = settings.settings?.startup
	return (
		<CatalogueRow id="startup">
			<SegmentedControl<StartupBehavior>
				label={labelOf('startup')}
				value={value}
				options={STARTUP_CHOICES}
				disabled={!settings.settings}
				onChange={(choice) => void settings.change({ startup: choice })}
			/>
		</CatalogueRow>
	)
}

/** A drop-down's choices, from the catalogue so the page and the validator agree. */
const choicesOf = (id: string) =>
	(catalogueEntry(id).control as { options: readonly CatalogueOption[] }).options

/** Decodes a chosen file and hands it to the app as a WAV; refuses what is too large or too long. */
async function importNoticeSound(file: File): Promise<string> {
	const save = window.namzu?.saveNotificationSound
	if (!save || file.size > NOTICE_SOUND_MAX_BYTES) throw new Error(NOTICE_SOUND_REFUSED)
	const decoded = await new OfflineAudioContext(1, 1, 48_000).decodeAudioData(
		await file.arrayBuffer(),
	)
	if (decoded.duration >= NOTICE_SOUND_MAX_SECONDS) throw new Error(NOTICE_SOUND_REFUSED)
	const channels = Array.from({ length: decoded.numberOfChannels }, (_, index) =>
		decoded.getChannelData(index),
	)
	const id = await save(wavOf(channels, decoded.sampleRate))
	const name = file.name.replace(/\p{Cc}/gu, '').slice(0, 200) || 'Custom'
	return `custom:${id}:${name}`
}

function NotificationSoundRow({
	settings,
	blocked,
}: {
	settings: DesktopSettingsControls
	blocked: boolean
}) {
	const saved = settings.settings
	const sound = saved?.notificationSound ?? 'system'
	const custom = customNoticeSound(sound)
	const picker = useRef<HTMLInputElement>(null)
	const [refused, setRefused] = useState(false)
	// A later choice wins over a file that is still being read.
	const latest = useRef(0)
	const mac = isMacKeyboard()
	// A file is kept and played on macOS and Windows.
	const takesFiles = mac || (typeof navigator !== 'undefined' && /Win/.test(navigator.platform))
	return (
		<CatalogueRow
			id="notify-sound"
			below={
				refused ? (
					<p role="alert" className="settings-error">
						{NOTICE_SOUND_REFUSED}
					</p>
				) : undefined
			}
		>
			<SelectControl
				label={labelOf('notify-sound')}
				value={sound}
				disabled={!saved || blocked}
				onChange={(value) => {
					setRefused(false)
					latest.current += 1
					if (value === 'choose') picker.current?.click()
					else void settings.change({ notificationSound: value as NoticeSound })
				}}
			>
				{choicesOf('notify-sound')
					.filter((option) => mac || !isMacNoticeSound(option.value))
					.map((option) => (
						<option
							key={option.value}
							value={option.value}
							data-default={defaultMarked('notify-sound', option.value, option.label)}
						>
							{option.label}
						</option>
					))}
				{custom && <option value={sound}>{custom.name}</option>}
				{takesFiles && <option value="choose">Choose custom sound…</option>}
			</SelectControl>
			<input
				ref={picker}
				type="file"
				accept={NOTICE_SOUND_FILES}
				hidden
				onChange={(event) => {
					const file = event.currentTarget.files?.[0]
					// The same file can be chosen again after a change of mind.
					event.currentTarget.value = ''
					if (!file) return
					latest.current += 1
					const mine = latest.current
					void importNoticeSound(file).then(
						(value) => {
							if (mine === latest.current)
								return settings.change({ notificationSound: value as NoticeSound })
						},
						() => setRefused(true),
					)
				}}
			/>
		</CatalogueRow>
	)
}

/** Every row here is about this computer: the icon count, the banners and their sound. */
export function NotificationsSection({
	settings,
	os,
}: {
	settings: DesktopSettingsControls
	os?: OsState | null
}) {
	const saved = settings.settings
	const ready = saved !== undefined
	// The system shows none of them. On Windows the choices about banners wait for that to change;
	// on a Mac they stay usable, and the row alone says why nothing arrives.
	const blocked = os?.notificationsBlocked === true
	const mac = os?.platform === 'darwin'
	const held = blocked && !mac
	// A page that has said they are off keeps the row, and says they are on once they are allowed.
	const [wasBlocked, setWasBlocked] = useState(blocked)
	if (blocked && !wasBlocked) setWasBlocked(true)
	const levelRow = (
		id: string,
		value: string,
		onChange: (value: string) => void,
		child?: boolean,
		badgeNeedsAttention?: boolean,
	) => (
		<CatalogueRow id={id} child={child}>
			<SelectControl
				label={labelOf(id)}
				value={value}
				disabled={!ready || held}
				onChange={onChange}
			>
				{choicesOf(id).map((option) => (
					<option
						key={option.value}
						value={option.value}
						data-default={defaultMarked(id, option.value, option.label)}
						// The icon count belongs to Draw attention, so Badge only does nothing while that is off.
						disabled={
							badgeNeedsAttention === true &&
							option.value === 'badge' &&
							value !== 'badge' &&
							saved?.attentionSignals === false
						}
					>
						{option.label}
					</option>
				))}
			</SelectControl>
		</CatalogueRow>
	)
	return (
		<>
			{(blocked || wasBlocked) && (
				<Row
					id="notifications-blocked"
					label={blocked ? 'Notifications are off' : 'Notifications are on'}
					description={
						!blocked
							? undefined
							: mac
								? 'Turn them on for Namzu in System Settings to receive them.'
								: 'Turn them on for Namzu in Windows Settings to use the choices below.'
					}
				>
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={() => void window.namzu?.openNotificationSettings?.()}
					>
						{mac ? 'Open System Settings' : 'Open Windows Settings'}
					</Button>
				</Row>
			)}
			<CatalogueRow id="attention-signals" description={attentionCopy(navigator.platform).does}>
				<AppSwitch
					settings={settings}
					settingKey="attentionSignals"
					label={labelOf('attention-signals')}
					checked={saved?.attentionSignals ?? true}
					disabled={!ready}
					onChange={(value) => void settings.change({ attentionSignals: value })}
				/>
			</CatalogueRow>
			{levelRow(
				'notify-permission',
				saved?.notifyPermission ?? 'banner',
				(value) => void settings.change({ notifyPermission: value as NoticeLevel }),
				undefined,
				true,
			)}
			{/* Questions: a conversation in this app can ask one, so the row is drawn. */}
			{DESKTOP_ASKS_QUESTIONS &&
				levelRow(
					'notify-question',
					saved?.notifyQuestion ?? 'banner',
					(value) => void settings.change({ notifyQuestion: value as NoticeLevel }),
					undefined,
					true,
				)}
			{levelRow(
				'notify-task-complete',
				saved?.notifyTaskComplete ?? 'banner',
				(value) => void settings.change({ notifyTaskComplete: value as BannerLevel }),
			)}
			<CatalogueRow id="notify-long-reply" child>
				<SecondsInput
					value={saved?.notifyLongReplySeconds ?? FINISHED_NOTICE_AFTER_SECONDS}
					disabled={!ready || held || saved?.notifyTaskComplete === 'off'}
					onCommit={(value) => void settings.change({ notifyLongReplySeconds: value })}
				/>
			</CatalogueRow>
			{levelRow(
				'notify-error',
				saved?.notifyError ?? 'banner',
				(value) => void settings.change({ notifyError: value as BannerLevel }),
			)}
			<NotificationSoundRow settings={settings} blocked={held} />
		</>
	)
}

/** The seconds a reply must take before its end notifies. An empty box is the default. */
export function SecondsInput({
	value,
	disabled,
	onCommit,
}: { value: number; disabled?: boolean; onCommit: (value: number) => void }) {
	const control = catalogueEntry('notify-long-reply').control as {
		min: number
		max: number
		unit: string
	}
	const shown = value === FINISHED_NOTICE_AFTER_SECONDS ? '' : String(value)
	const [draft, setDraft] = useState(shown)
	useEffect(() => setDraft(shown), [shown])
	const text = draft.trim()
	useUnsavedWork(draft !== shown, 'An unsaved setting')
	const parsed = text === '' ? FINISHED_NOTICE_AFTER_SECONDS : Number(text)
	const invalid =
		!Number.isInteger(parsed) || /\D/.test(text) || parsed < control.min || parsed > control.max
	const messageId = useId()
	const commit = () => {
		if (invalid) return
		if (parsed !== value) onCommit(parsed)
		setDraft(parsed === FINISHED_NOTICE_AFTER_SECONDS ? '' : String(parsed))
	}
	return (
		<div className="settings-seconds">
			<input
				type="text"
				inputMode="numeric"
				className="settings-config-input"
				aria-label={labelOf('notify-long-reply')}
				aria-invalid={invalid || undefined}
				aria-describedby={invalid ? messageId : undefined}
				placeholder={String(FINISHED_NOTICE_AFTER_SECONDS)}
				maxLength={4}
				value={draft}
				disabled={disabled}
				onChange={(event) => setDraft(event.target.value)}
				onBlur={commit}
				onKeyDown={(event) => {
					if (event.key === 'Enter') commit()
					if (escapeRevertsDraft(event.key, draft, shown)) {
						event.stopPropagation()
						setDraft(shown)
					}
				}}
			/>
			<span className="settings-note">{control.unit}</span>
			{invalid && (
				<span id={messageId} data-invalid role="alert">
					{`Enter a whole number from ${control.min} to ${control.max}. Escape goes back to the saved one.`}
				</span>
			)}
		</div>
	)
}

/** What to know before choosing PowerShell for a terminal tab. */
export const POWERSHELL_NOTE = 'Can drop some typed Turkish capitals.'

/**
 * The terminal tabs in this window: the shell a plain tab opens and whether tabs come back after a
 * restart. The rows that follow in the section (the terminal app, the command line) are the
 * engine's own. The shell row appears only where there is a real choice, which is Windows; with one
 * shell it would have nothing to click. Where there are no terminals the heading goes too.
 */
export function TerminalSettings({
	settings,
	shells,
}: {
	settings: DesktopSettingsControls
	shells: ShellChoice[] | null | undefined
}) {
	if (shells === null) return null
	const current = settings.settings?.terminalShell
	const choices = shells ?? []
	return (
		<>
			{choices.length > 1 && (
				<CatalogueRow
					id="terminal-shell"
					note={
						choices.some((choice) => choice.value === 'powershell') ? POWERSHELL_NOTE : undefined
					}
				>
					{choices.length <= 4 ? (
						<SegmentedControl<string>
							label={labelOf('terminal-shell')}
							value={current}
							options={choices.map((choice) => ({
								value: choice.value,
								label: choice.label,
							}))}
							disabled={!settings.settings}
							onChange={(choice) =>
								void settings.change({ terminalShell: choice as DesktopSettings['terminalShell'] })
							}
						/>
					) : (
						<SelectControl
							label={labelOf('terminal-shell')}
							value={current ?? ''}
							disabled={!settings.settings}
							onChange={(choice) =>
								void settings.change({ terminalShell: choice as DesktopSettings['terminalShell'] })
							}
						>
							{!current && <option value="">Choose a shell</option>}
							{choices.map((choice) => (
								<option
									key={choice.value}
									value={choice.value}
									data-default={defaultMarked('terminal-shell', choice.value, choice.label)}
								>
									{choice.label}
								</option>
							))}
						</SelectControl>
					)}
				</CatalogueRow>
			)}
			<CatalogueRow id="terminal-restore">
				<AppSwitch
					settings={settings}
					settingKey="restoreTerminals"
					label={labelOf('terminal-restore')}
					checked={settings.settings?.restoreTerminals ?? true}
					disabled={!settings.settings}
					onChange={(value) => void settings.change({ restoreTerminals: value })}
				/>
			</CatalogueRow>
		</>
	)
}

/** Escape puts the saved name back while the box holds something else; otherwise it is left to close Settings. */
export function escapeRevertsDraft(key: string, draft: string, saved: string): boolean {
	return key === 'Escape' && draft !== saved
}

/**
 * A font name typed into a box. The value is saved when the box loses the focus or Enter is
 * pressed, and only if it is empty or a name a font-family can carry; otherwise the box says why.
 */
const codeFontPlaceholder = (catalogueEntry('code-font').control as { placeholder?: string })
	.placeholder

export function CodeFontInput({
	value,
	disabled,
	onCommit,
}: { value: string; disabled?: boolean; onCommit: (value: string) => void }) {
	const [draft, setDraft] = useState(value)
	useEffect(() => setDraft(value), [value])
	const text = draft.trim()
	useUnsavedWork(text !== value, 'An unsaved setting')
	const invalid = text !== '' && !isSafeFontName(text)
	const messageId = useId()
	const commit = () => {
		if (invalid) return
		if (text !== value) onCommit(text)
		setDraft(text)
	}
	return (
		<div className="settings-code-font">
			<input
				type="text"
				className="settings-config-input"
				aria-label={labelOf('code-font')}
				aria-invalid={invalid || undefined}
				aria-describedby={invalid ? messageId : undefined}
				placeholder={codeFontPlaceholder}
				maxLength={80}
				spellCheck={false}
				value={draft}
				disabled={disabled}
				onChange={(event) => setDraft(event.target.value)}
				onBlur={commit}
				onKeyDown={(event) => {
					if (event.key === 'Enter') commit()
					// Escape first puts the saved name back; with nothing to put back it closes Settings as usual.
					if (escapeRevertsDraft(event.key, draft, value)) {
						event.stopPropagation()
						setDraft(value)
					}
				}}
			/>
			{invalid && (
				<span id={messageId} data-invalid role="alert">
					{draft.includes(',')
						? 'Enter one font name, without commas. Escape goes back to the saved one.'
						: 'Use letters, numbers, spaces and . _ ( ) + & - only. Escape goes back to the saved one.'}
				</span>
			)}
		</div>
	)
}

/** A quiet line under a row: what the system did or said about it. */
function RowLine({ children }: { children: ReactNode }) {
	return (
		<p className="settings-note" aria-live="polite">
			{children}
		</p>
	)
}

/** Startup: whether the app opens when you sign in to the computer. */
export function StartupRows({ settings, os }: Pick<SectionProps, 'settings' | 'os'>) {
	const saved = settings.settings
	return (
		<>
			{os?.loginItem && (
				<CatalogueRow
					id="run-on-startup"
					below={os.loginItem.problem ? <RowLine>{os.loginItem.problem}</RowLine> : undefined}
				>
					<AppSwitch
						settings={settings}
						settingKey="runOnStartup"
						label={labelOf('run-on-startup')}
						checked={os.loginItem.enabled}
						disabled={!saved}
						onChange={(value) => void settings.change({ runOnStartup: value })}
					/>
				</CatalogueRow>
			)}
		</>
	)
}

/** The keys that work from any program: Quick Entry, dictation and voice. */
export function GlobalShortcutRows({ settings, os }: Pick<SectionProps, 'settings' | 'os'>) {
	const saved = settings.settings
	const off = !saved
	return (
		<>
			<CatalogueRow
				id="quick-entry-shortcut"
				below={
					saved?.quickEntryShortcut && os?.shortcuts?.quickEntry.problem ? (
						<RowLine>{os.shortcuts.quickEntry.problem}</RowLine>
					) : undefined
				}
			>
				<ShortcutBox
					label={labelOf('quick-entry-shortcut')}
					value={saved?.quickEntryShortcut ?? ''}
					emptyText="Off"
					disabled={off}
					onChange={(value) => void settings.change({ quickEntryShortcut: value })}
				/>
			</CatalogueRow>
			<CatalogueRow
				id="mini-window-shortcut"
				below={
					saved?.miniWindowShortcut && os?.shortcuts?.miniWindow?.problem ? (
						<RowLine>{os.shortcuts.miniWindow.problem}</RowLine>
					) : undefined
				}
			>
				<ShortcutBox
					label={labelOf('mini-window-shortcut')}
					value={saved?.miniWindowShortcut ?? ''}
					emptyText="Off"
					disabled={off}
					onChange={(value) => void settings.change({ miniWindowShortcut: value })}
				/>
			</CatalogueRow>
			<CatalogueRow id="dictation-shortcut">
				<SelectControl
					label={labelOf('dictation-shortcut')}
					value={saved?.dictationShortcut ?? 'ctrl-d'}
					disabled={off}
					onChange={(value) => void settings.change({ dictationShortcut: value })}
				>
					{DICTATION_CHOICES.map((choice) => (
						<option
							key={choice.value}
							value={choice.value}
							data-default={defaultMarked('dictation-shortcut', choice.value, choice.label)}
						>
							{/Mac/.test(globalThis.navigator?.platform ?? '')
								? choice.label.replace('Ctrl+', 'Cmd+')
								: choice.label}
						</option>
					))}
				</SelectControl>
			</CatalogueRow>
			<CatalogueRow
				id="voice-shortcut"
				below={
					saved?.voiceShortcut && os?.shortcuts?.voice.problem ? (
						<RowLine>{os.shortcuts.voice.problem}</RowLine>
					) : undefined
				}
			>
				<ShortcutBox
					label={labelOf('voice-shortcut')}
					value={saved?.voiceShortcut ?? ''}
					emptyText="Off"
					disabled={off}
					onChange={(value) => void settings.change({ voiceShortcut: value })}
				/>
			</CatalogueRow>
			{(
				[
					['control-bar-shortcut', 'controlBarShortcut', 'controlBar'],
					['control-voice-shortcut', 'controlVoiceShortcut', 'controlVoice'],
					['control-stop-shortcut', 'controlStopShortcut', 'controlStop'],
				] as const
			)
				.filter(
					([, , slot]) =>
						!os || os.platform === 'darwin' || (slot === 'controlVoice' && os.platform === 'win32'),
				)
				.map(([id, key, slot]) => (
					<CatalogueRow
						key={id}
						id={id}
						below={
							saved?.[key] && os?.shortcuts?.[slot]?.problem ? (
								<RowLine>{os.shortcuts[slot]?.problem}</RowLine>
							) : undefined
						}
					>
						<ShortcutBox
							label={labelOf(id)}
							value={saved?.[key] ?? ''}
							emptyText="Off"
							disabled={off}
							onChange={(value) => void settings.change({ [key]: value })}
						/>
					</CatalogueRow>
				))}
		</>
	)
}

/** How this app sits on the computer: the graphics card, the tray and how long conversations draw. */
export function SystemRows({ settings, os }: Pick<SectionProps, 'settings' | 'os'>) {
	const saved = settings.settings
	const off = !saved
	return (
		<>
			<CatalogueRow id="hardware-acceleration">
				<AppSwitch
					settings={settings}
					settingKey="hardwareAcceleration"
					label={labelOf('hardware-acceleration')}
					checked={saved?.hardwareAcceleration ?? true}
					disabled={off}
					onChange={(value) => void settings.change({ hardwareAcceleration: value })}
				/>
			</CatalogueRow>
			{os && (
				<CatalogueRow
					id="system-tray"
					label={trayName(os.platform)}
					description={trayHelp(os.platform)}
					below={
						os.tray.problem && saved?.systemTray ? <RowLine>{os.tray.problem}</RowLine> : undefined
					}
				>
					<AppSwitch
						settings={settings}
						settingKey="systemTray"
						label={trayName(os.platform)}
						checked={saved?.systemTray ?? true}
						disabled={off}
						onChange={(value) => void settings.change({ systemTray: value })}
					/>
				</CatalogueRow>
			)}
			<BackgroundRunsRow settings={settings} />
			<CatalogueRow id="virtualize-conversations">
				<AppSwitch
					settings={settings}
					settingKey="virtualizeConversations"
					label={labelOf('virtualize-conversations')}
					checked={saved?.virtualizeConversations ?? true}
					disabled={off}
					onChange={(value) => void settings.change({ virtualizeConversations: value })}
				/>
			</CatalogueRow>
		</>
	)
}

/**
 * Whether scheduled tasks keep running when Namzu is closed. The switch follows the optional schedule
 * service itself (installed or not), and changing it asks the engine, then keeps the choice so a new
 * task does not turn it on again. The Scheduled page carries no such line.
 */
export function BackgroundRunsRow({ settings }: Pick<SectionProps, 'settings'>) {
	const bridge = typeof window === 'undefined' ? undefined : window.namzu
	const schedule = useSchedule(bridge)
	const [busy, setBusy] = useState(false)
	const [refusal, setRefusal] = useState('')
	const saved = settings.settings
	const view = backgroundSwitch(schedule.service, saved?.scheduleBackground)
	const change = async (enabled: boolean, repair = false) => {
		setBusy(true)
		setRefusal('')
		const result = await setScheduleService(bridge, enabled, repair)
		setBusy(false)
		if (!result.ok) setRefusal(result.message)
	}
	const note = refusal || view.problem
	return (
		<CatalogueRow
			id="schedule-background"
			below={
				note ? (
					<RowLine>
						{note}
						{view.canRepair && !refusal && (
							<>
								{' '}
								<Button
									type="button"
									variant="outline"
									size="sm"
									disabled={busy}
									onClick={() => void change(true, true)}
								>
									Repair
								</Button>
							</>
						)}
					</RowLine>
				) : undefined
			}
		>
			<Switch
				label={labelOf('schedule-background')}
				checked={view.on}
				disabled={!saved || busy || schedule.supported === false}
				onChange={(value) => void change(value)}
			/>
		</CatalogueRow>
	)
}

/** Whether downloads wait for a connection that is not metered; drawn only where the system says. */
export function MeteredRow({ settings, os }: Pick<SectionProps, 'settings' | 'os'>) {
	if (!os?.metered) return null
	return (
		<CatalogueRow id="pause-on-metered" below={<RowLine>{meteredLine(os.metered.state)}</RowLine>}>
			<AppSwitch
				settings={settings}
				settingKey="pauseOnMetered"
				label={labelOf('pause-on-metered')}
				checked={settings.settings?.pauseOnMetered ?? true}
				disabled={!settings.settings}
				onChange={(value) => void settings.change({ pauseOnMetered: value })}
			/>
		</CatalogueRow>
	)
}

/** Keep awake: while the app is open, and while a conversation works (on battery too). */
export function KeepAwakeRows({ settings }: Pick<SectionProps, 'settings'>) {
	const saved = settings.settings
	return (
		<>
			<CatalogueRow id="keep-awake">
				<AppSwitch
					settings={settings}
					settingKey="keepAwakeAppOpen"
					label={labelOf('keep-awake')}
					checked={saved?.keepAwakeAppOpen ?? false}
					disabled={!saved}
					onChange={(value) => void settings.change({ keepAwakeAppOpen: value })}
				/>
			</CatalogueRow>
			<AgentSleepRows settings={settings} />
		</>
	)
}

/** The engine this app runs: where it came from, whether it stays current, and the Node it starts with. */
function NamzuEngineRows({ settings, now }: Pick<SectionProps, 'settings' | 'now'>) {
	const saved = settings.settings
	return (
		<>
			<EngineDeliveryRows settings={settings} now={now} />
			<CatalogueRow id="always-use-bundled-node">
				<AppSwitch
					settings={settings}
					settingKey="alwaysUseBundledNode"
					label={labelOf('always-use-bundled-node')}
					checked={saved?.alwaysUseBundledNode ?? false}
					disabled={!saved}
					onChange={(value) => void settings.change({ alwaysUseBundledNode: value })}
				/>
			</CatalogueRow>
		</>
	)
}

/** A button that opens a view under its row. The view measures or reads only while it is open. */
function ManageRow({
	id,
	label,
	available,
	children,
}: {
	id: string
	label: string
	available: boolean
	children: ReactNode
}) {
	const [open, setOpen] = useState(false)
	return (
		<CatalogueRow id={id} below={open && available ? children : undefined}>
			<Button
				variant="outline"
				size="sm"
				aria-label={`${open ? 'Hide' : 'Manage'} ${label}`}
				aria-expanded={open}
				disabled={!available}
				onClick={() => setOpen((value) => !value)}
			>
				{open ? 'Hide' : 'Manage'}
			</Button>
		</CatalogueRow>
	)
}

/** Another agent program's setup, listed before any of it is written. */
function ImportRow() {
	const bridge = typeof window === 'undefined' ? undefined : window.namzu
	return (
		<CatalogueRow id="import-setup">
			{bridge?.setupImport && <SetupImportControl api={bridge} />}
		</CatalogueRow>
	)
}

function StorageRow() {
	const bridge = typeof window === 'undefined' ? undefined : window.namzu
	return (
		<ManageRow id="storage" label="storage" available={!!bridge?.storageUsage}>
			<StoragePanelContainer bridge={bridge} />
		</ManageRow>
	)
}

/** What a yes given for every conversation lets happen in one application. */
function allowedWords(app: ComputerAllowedApp): string {
	if (app.browser) return app.look ? 'See, click and type in it' : 'Click and type in it'
	return app.look ? 'See and use it' : 'Use it'
}

/** The apps "Always allow" was chosen for, each with its way back. Only a card adds one. */
function AllowedAppsRow() {
	const bridge = typeof window === 'undefined' ? undefined : window.namzu
	const [apps, setApps] = useState<ComputerAllowedApp[]>()
	const [problem, setProblem] = useState<string>()
	useEffect(() => {
		let live = true
		const read = () =>
			void bridge?.computerAllowedApps?.().then(
				(next) => live && setApps(next),
				() => live && setProblem('The list could not be read.'),
			)
		read()
		window.addEventListener('focus', read)
		return () => {
			live = false
			window.removeEventListener('focus', read)
		}
	}, [bridge])
	const remove = (name: string) => {
		setProblem(undefined)
		void bridge
			?.removeComputerAllowedApp?.(name)
			.then(setApps, () => setProblem(`${name} could not be removed. Try again.`))
	}
	return (
		<CatalogueRow
			id="computer-allowed-apps"
			below={
				<>
					{apps?.length === 0 && (
						<RowLine>None yet. Choose Always allow when Namzu asks to use an app.</RowLine>
					)}
					{!!apps?.length && (
						<ul className="flex flex-col gap-1" aria-label="Always allowed apps">
							{apps.map((app) => (
								<li key={app.name} className="flex items-center justify-between gap-3">
									<span className="min-w-0 break-words">
										{app.name}
										<span className="text-muted-foreground"> · {allowedWords(app)}</span>
									</span>
									<Button
										type="button"
										variant="outline"
										size="sm"
										aria-label={`Remove ${app.name}`}
										onClick={() => remove(app.name)}
									>
										Remove
									</Button>
								</li>
							))}
						</ul>
					)}
					{problem && <RowLine>{problem}</RowLine>}
				</>
			}
		/>
	)
}

function BrowsingHistoryRow({ onOpen }: { onOpen: SettingsPageProps['onOpenAddress'] }) {
	const ask = typeof window === 'undefined' ? undefined : window.namzu?.browserHistory
	const [open, setOpen] = useState(false)
	const opener = useRef<HTMLButtonElement>(null)
	return (
		<CatalogueRow id="browsing-history">
			<Button
				ref={opener}
				variant="outline"
				size="sm"
				disabled={!ask}
				onClick={() => setOpen(true)}
			>
				Manage
			</Button>
			{open && ask && (
				<BrowsingHistoryDialog
					ask={ask}
					onOpen={onOpen}
					onClose={() => setOpen(false)}
					returnFocus={() => opener.current}
				/>
			)}
		</CatalogueRow>
	)
}

/** The sites "Always allow" was chosen for, each with its way back. Only a card adds one. */
function AllowedSitesRow() {
	const bridge = typeof window === 'undefined' ? undefined : window.namzu
	const [sites, setSites] = useState<string[]>()
	const [problem, setProblem] = useState<string>()
	useEffect(() => {
		let live = true
		const read = () =>
			void bridge?.browserAllowedSites?.().then(
				(next) => live && setSites(next),
				() => live && setProblem('The list could not be read.'),
			)
		read()
		window.addEventListener('focus', read)
		return () => {
			live = false
			window.removeEventListener('focus', read)
		}
	}, [bridge])
	const remove = (site: string) => {
		setProblem(undefined)
		void bridge
			?.removeBrowserAllowedSite?.(site)
			.then(setSites, () => setProblem(`${site} could not be removed. Try again.`))
	}
	return (
		<CatalogueRow
			id="browser-allowed-sites"
			below={
				<>
					{sites?.length === 0 && <RowLine>No sites yet.</RowLine>}
					{!!sites?.length && (
						<ul className="flex flex-col gap-1" aria-label="Always allowed sites">
							{sites.map((site) => (
								<li key={site} className="flex items-center justify-between gap-3">
									<span className="min-w-0 break-all">{site}</span>
									<Button
										type="button"
										variant="outline"
										size="sm"
										aria-label={`Remove ${site}`}
										onClick={() => remove(site)}
									>
										Remove
									</Button>
								</li>
							))}
						</ul>
					)}
					{problem && <RowLine>{problem}</RowLine>}
				</>
			}
		/>
	)
}

/** What the built-in browser keeps: one row, one button; the dialog says what goes. */
function BrowsingDataRow() {
	const bridge = typeof window === 'undefined' ? undefined : window.namzu
	const [open, setOpen] = useState(false)
	const opener = useRef<HTMLButtonElement>(null)
	return (
		<CatalogueRow id="browser-data">
			<Button
				ref={opener}
				type="button"
				variant="outline"
				size="sm"
				disabled={!bridge?.clearBrowserData}
				onClick={() => setOpen(true)}
			>
				Delete data…
			</Button>
			{open && bridge && (
				<BrowserDataDialog
					api={bridge}
					onClose={() => setOpen(false)}
					returnFocus={() => opener.current}
				/>
			)}
		</CatalogueRow>
	)
}

/** Export your data: one row, one button; the dialog does the rest. */
function ExportRow() {
	const bridge = typeof window === 'undefined' ? undefined : window.namzu
	const [open, setOpen] = useState(false)
	const opener = useRef<HTMLButtonElement>(null)
	const exporting = useDataExport(bridge, open)
	return (
		<CatalogueRow id="export-data">
			<Button
				ref={opener}
				variant="outline"
				size="sm"
				disabled={!bridge?.exportRun}
				onClick={() => {
					exporting.reset()
					setOpen(true)
				}}
			>
				{EXPORT_COPY.open}
			</Button>
			{open && (
				<ExportDialog
					exporting={exporting}
					onClose={() => setOpen(false)}
					returnFocus={() => opener.current}
				/>
			)}
		</CatalogueRow>
	)
}

function StoragePanelContainer({ bridge }: { bridge: DesktopApi | undefined }) {
	return <StoragePanel storage={useStorageUsage(bridge, true)} />
}

function WorktreesRow() {
	const bridge = typeof window === 'undefined' ? undefined : window.namzu
	return (
		<ManageRow id="worktrees-manage" label="worktrees" available={!!bridge?.worktreeInventory}>
			{bridge && <WorktreesPanel bridge={bridge} />}
		</ManageRow>
	)
}

function TrustedFoldersRow() {
	const bridge = typeof window === 'undefined' ? undefined : window.namzu
	return (
		<ManageRow id="trusted-folders" label="trusted folders" available={!!bridge?.trustedFolders}>
			<TrustedFoldersContainer bridge={bridge} />
		</ManageRow>
	)
}

function TrustedFoldersContainer({ bridge }: { bridge: DesktopApi | undefined }) {
	return <TrustedFoldersPanel trusted={useTrustedFolders(bridge, true)} />
}

/**
 * Staying awake while a conversation works: it follows the work, and "keep computer awake" above it
 * follows the window being open. Both sit under Keep awake in Desktop app.
 */
export function AgentSleepRows({ settings }: Pick<SectionProps, 'settings'>) {
	const saved = settings.settings
	return (
		<>
			<CatalogueRow id="keep-awake-working">
				<AppSwitch
					settings={settings}
					settingKey="keepAwakeWhileWorking"
					label={labelOf('keep-awake-working')}
					checked={saved?.keepAwakeWhileWorking ?? true}
					disabled={!saved}
					onChange={(value) => void settings.change({ keepAwakeWhileWorking: value })}
				/>
			</CatalogueRow>
			<CatalogueRow id="keep-awake-battery" child>
				<AppSwitch
					settings={settings}
					settingKey="keepAwakeOnBattery"
					label={labelOf('keep-awake-battery')}
					checked={saved?.keepAwakeOnBattery ?? true}
					disabled={!saved || !saved.keepAwakeWhileWorking}
					onChange={(value) => void settings.change({ keepAwakeOnBattery: value })}
				/>
			</CatalogueRow>
		</>
	)
}

function ProjectsSection({
	projects,
	onRemoveProject,
	onLocateProject,
	settings,
}: SettingsPageProps) {
	const switchRow = useRef<HTMLDivElement>(null)
	return (
		<>
			{settings.confirmation?.patch.retrustOnConfigChange === false && (
				<SettingsConfirmDialog
					onConfirm={settings.confirm}
					onCancel={settings.dismiss}
					returnFocus={() =>
						switchRow.current?.querySelector<HTMLElement>('[role="switch"], input') ?? null
					}
				/>
			)}
			<CatalogueRow id="retrust">
				<div ref={switchRow}>
					<AppSwitch
						settings={settings}
						settingKey="retrustOnConfigChange"
						label={labelOf('retrust')}
						checked={settings.settings?.retrustOnConfigChange ?? true}
						disabled={!settings.settings}
						onChange={(value) => void settings.change({ retrustOnConfigChange: value })}
					/>
				</div>
			</CatalogueRow>
			<div id="setting-projects" className="settings-projects">
				{/* The sub-heading above already says "Your projects"; the panel keeps its name for assistive technology. */}
				<h3 className="settings-subtitle sr-only">{labelOf('projects')}</h3>
				<p className="settings-help">{catalogueEntry('projects').description}</p>
				{projects.length === 0 ? (
					<p className="settings-empty">No projects yet. Open a folder to add one.</p>
				) : (
					<ul className="settings-project-list" aria-label="Projects">
						{projects.map((project) => (
							<li key={project.id} className="settings-project">
								<div className="settings-project-copy">
									<span className="settings-project-name">{project.name}</span>
									<SettingsPath path={project.path} />
								</div>
								<span
									className="settings-badge"
									data-tone={project.status === 'ready' && project.trusted ? 'good' : 'quiet'}
								>
									{projectTrustText(project)}
								</span>
								{project.missing && onLocateProject && (
									<Button
										variant="outline"
										size="sm"
										aria-label={`Locate the folder for ${project.name}`}
										onClick={() => onLocateProject(project)}
									>
										Locate folder
									</Button>
								)}
								{onRemoveProject && (
									<Button
										variant="outline"
										size="sm"
										aria-label={`Remove project ${project.name}…`}
										onClick={(event) => onRemoveProject(project, event.currentTarget)}
									>
										Remove project…
									</Button>
								)}
							</li>
						))}
					</ul>
				)}
			</div>
			<TrustedFoldersRow />
		</>
	)
}

const APPEARANCE_CHOICES = [
	{ value: 'system', label: 'System', Icon: MonitorIcon },
	{ value: 'light', label: 'Light', Icon: SunIcon },
	{ value: 'dark', label: 'Dark', Icon: MoonIcon },
] as const

/**
 * The options of a catalogue select, as a segmented control wants them. A segmented control shows
 * every choice side by side, so it carries no default mark; only a drop-down list does.
 */
function catalogueChoices<T extends string>(id: string): { value: T; label: string }[] {
	return (catalogueEntry(id).control as { options: readonly CatalogueOption[] }).options.map(
		(option) => ({ value: option.value as T, label: option.label }),
	)
}

const CODE_THEME_CHOICES = (
	catalogueEntry('code-theme-light').control as { options: readonly CatalogueOption[] }
).options
const CODE_SIZE_CHOICES = (() => {
	const control = catalogueEntry('code-font-size').control as { min: number; max: number }
	return Array.from({ length: control.max - control.min + 1 }, (_, index) => control.min + index)
})()

const TEXT_SIZE_CHOICES = catalogueChoices<TranscriptTextSize>('transcript-text-size')
const WIDTH_CHOICES = catalogueChoices<TranscriptWidth>('transcript-width')
const DETAIL_CHOICES = catalogueChoices<TranscriptDetail>('transcript-detail')
const MOTION_CHOICES = catalogueChoices<MotionChoice>('motion')
const CONTRAST_CHOICES = catalogueChoices<ContrastChoice>('contrast')

export function ThemeAndFontRows({ appearance, onAppearanceChange, settings }: SettingsPageProps) {
	const [interfaceFont, setInterfaceFont] = useInterfaceFont()
	const saved = settings.settings
	return (
		<>
			<CatalogueRow id="theme">
				<SegmentedControl
					label={labelOf('theme')}
					value={appearance}
					options={APPEARANCE_CHOICES}
					onChange={onAppearanceChange}
				/>
			</CatalogueRow>
			<CatalogueRow id="home-scene">
				<SelectControl
					label={labelOf('home-scene')}
					value={saved?.homeScene ?? 'observatory'}
					disabled={!saved}
					onChange={(value) => void settings.change({ homeScene: value as HomeScene })}
				>
					{choicesOf('home-scene').map((option) => (
						<option
							key={option.value}
							value={option.value}
							data-default={defaultMarked('home-scene', option.value, option.label)}
						>
							{option.label}
						</option>
					))}
				</SelectControl>
			</CatalogueRow>
			<CatalogueRow id="interface-font">
				<FontChoice
					label={labelOf('interface-font')}
					value={interfaceFont}
					named={INTERFACE_FONT_CHOICES.map((choice) => ({
						value: choice.value,
						label: choice.label,
						isDefault: defaultMarked('interface-font', choice.value, choice.label),
					}))}
					familyValue={(family) => `${FAMILY_PREFIX}${family}`}
					familyOf={(value) => familyOf(parseInterfaceFont(value))}
					onChange={(value) => setInterfaceFont(parseInterfaceFont(value))}
				/>
			</CatalogueRow>
			<CatalogueRow id="response-font">
				<FontChoice
					label={labelOf('response-font')}
					value={saved?.responseFont ?? RESPONSE_FONT_MATCH}
					named={[
						{
							value: RESPONSE_FONT_MATCH,
							label: 'Match interface',
							isDefault: defaultMarked('response-font', RESPONSE_FONT_MATCH, 'Match interface'),
						},
						{ value: 'app', label: 'Namzu’s own' },
						{ value: 'system', label: 'Your device’s' },
					]}
					familyValue={(family) => `${FONT_FAMILY_PREFIX}${family}`}
					familyOf={storedFamily}
					onChange={(value) => void settings.change({ responseFont: value })}
				/>
			</CatalogueRow>
		</>
	)
}

export function ConversationLookRows({ settings }: SettingsPageProps) {
	const saved = settings.settings
	const ready = saved !== undefined
	return (
		<>
			<CatalogueRow id="transcript-detail">
				<SegmentedControl
					label={labelOf('transcript-detail')}
					value={saved?.transcriptDetail ?? 'commands'}
					options={DETAIL_CHOICES}
					disabled={!ready}
					onChange={(value) => void settings.change({ transcriptDetail: value })}
				/>
			</CatalogueRow>
			<CatalogueRow id="transcript-text-size">
				<SegmentedControl
					label={labelOf('transcript-text-size')}
					value={saved?.transcriptTextSize ?? 'medium'}
					options={TEXT_SIZE_CHOICES}
					disabled={!ready}
					onChange={(value) => void settings.change({ transcriptTextSize: value })}
				/>
			</CatalogueRow>
			<CatalogueRow id="transcript-width">
				<SegmentedControl
					label={labelOf('transcript-width')}
					value={saved?.transcriptWidth ?? 'narrow'}
					options={WIDTH_CHOICES}
					disabled={!ready}
					onChange={(value) => void settings.change({ transcriptWidth: value })}
				/>
			</CatalogueRow>
			<CatalogueRow id="conversation-tabs">
				<AppSwitch
					settings={settings}
					settingKey="showConversationTabs"
					label={labelOf('conversation-tabs')}
					checked={saved?.showConversationTabs ?? false}
					disabled={!ready}
					onChange={(value) => void settings.change({ showConversationTabs: value })}
				/>
			</CatalogueRow>
			<CatalogueRow id="spell-check">
				<AppSwitch
					settings={settings}
					settingKey="spellCheck"
					label={labelOf('spell-check')}
					checked={saved?.spellCheck ?? true}
					disabled={!ready}
					onChange={(value) => void settings.change({ spellCheck: value })}
				/>
			</CatalogueRow>
		</>
	)
}

export function AccessibilityRows({ settings }: SettingsPageProps) {
	const saved = settings.settings
	const ready = saved !== undefined
	const zoom = saved?.appZoom ?? 100
	return (
		<>
			<CatalogueRow id="app-zoom">
				<SelectControl
					label={labelOf('app-zoom')}
					value={String(zoom)}
					disabled={!ready}
					onChange={(value) => void settings.change({ appZoom: Number(value) })}
				>
					{appZoomChoices(zoom).map((percent) => (
						<option
							key={percent}
							value={String(percent)}
							data-default={defaultMarked('app-zoom', String(percent), `${percent}%`)}
						>
							{percent}%
						</option>
					))}
				</SelectControl>
			</CatalogueRow>
			<CatalogueRow id="motion">
				<SegmentedControl
					label={labelOf('motion')}
					value={saved?.motion ?? 'system'}
					options={MOTION_CHOICES}
					disabled={!ready}
					onChange={(value) => void settings.change({ motion: value })}
				/>
			</CatalogueRow>
			<CatalogueRow id="contrast">
				<SegmentedControl
					label={labelOf('contrast')}
					value={saved?.contrast ?? 'system'}
					options={CONTRAST_CHOICES}
					disabled={!ready}
					onChange={(value) => void settings.change({ contrast: value })}
				/>
			</CatalogueRow>
		</>
	)
}

export function CodeLookRows({ settings }: SettingsPageProps) {
	const saved = settings.settings
	const ready = saved !== undefined
	return (
		<>
			<CatalogueRow
				id="code-theme-light"
				below={<CodePreview mode="light" value={saved?.lightCodeTheme ?? 'default'} />}
			>
				<SelectControl
					label={labelOf('code-theme-light')}
					value={saved?.lightCodeTheme ?? 'default'}
					disabled={!ready}
					onChange={(value) => void settings.change({ lightCodeTheme: value as CodeThemeKey })}
				>
					{CODE_THEME_CHOICES.map((option) => (
						<option
							key={option.value}
							value={option.value}
							data-default={defaultMarked('code-theme-light', option.value, option.label)}
						>
							{option.label}
						</option>
					))}
				</SelectControl>
			</CatalogueRow>
			<CatalogueRow
				id="code-theme-dark"
				below={<CodePreview mode="dark" value={saved?.darkCodeTheme ?? 'default'} />}
			>
				<SelectControl
					label={labelOf('code-theme-dark')}
					value={saved?.darkCodeTheme ?? 'default'}
					disabled={!ready}
					onChange={(value) => void settings.change({ darkCodeTheme: value as CodeThemeKey })}
				>
					{CODE_THEME_CHOICES.map((option) => (
						<option
							key={option.value}
							value={option.value}
							data-default={defaultMarked('code-theme-dark', option.value, option.label)}
						>
							{option.label}
						</option>
					))}
				</SelectControl>
			</CatalogueRow>
			<CatalogueRow id="code-font">
				<CodeFontInput
					value={saved?.codeFont ?? ''}
					disabled={!ready}
					onCommit={(value) => void settings.change({ codeFont: value })}
				/>
			</CatalogueRow>
			<CatalogueRow id="code-font-size">
				<SelectControl
					label={labelOf('code-font-size')}
					value={String(saved?.codeFontSize ?? CODE_FONT_SIZE_DEFAULT)}
					disabled={!ready}
					onChange={(value) => void settings.change({ codeFontSize: Number(value) })}
				>
					{CODE_SIZE_CHOICES.map((size) => (
						<option
							key={size}
							value={size}
							data-default={defaultMarked('code-font-size', String(size), `${size} px`)}
						>
							{`${size} px`}
						</option>
					))}
				</SelectControl>
			</CatalogueRow>
		</>
	)
}

/** Drawn only where there is a choice to make: two editors or more. */
function OpenFilesInRow({ settings }: Pick<SettingsPageProps, 'settings'>) {
	const editors = useEditors(typeof window === 'undefined' ? undefined : window.namzu)
	if (editors.length < 2) return null
	const saved = settings.settings
	// A choice that was never made, or is gone, means the first one found.
	const chosen = editors.find((editor) => editor.id === saved?.openFilesIn) ?? editors[0]
	return (
		<CatalogueRow id="open-files-in">
			<SelectControl
				label={labelOf('open-files-in')}
				value={chosen?.id ?? ''}
				disabled={!saved}
				onChange={(value) =>
					void settings.change({ openFilesIn: value === 'cursor' ? 'cursor' : 'vscode' })
				}
			>
				{/* The same order whichever is chosen: the list arrives with the chosen one first. */}
				{[...editors]
					.sort((a, b) => b.id.localeCompare(a.id))
					.map((editor) => (
						<option key={editor.id} value={editor.id}>
							{editor.label}
						</option>
					))}
			</SelectControl>
		</CatalogueRow>
	)
}

export function ConversationRows({ settings }: SettingsPageProps) {
	const saved = settings.settings
	const mac = isMacKeyboard()
	// The key that does the other depends on which key sends. While sending adds to the reply, the
	// other is queueing, which the person may have given a key of their own, or none.
	const own =
		saved?.followUpBehavior === 'queue'
			? undefined
			: ownQueueKey(mac, saved?.commandShortcuts, saved?.composerEnter)
	const key = own ?? followUpChords(mac, saved?.commandShortcuts, saved?.composerEnter)[0]
	const other = key ? bindingHint(key, mac) : undefined
	return (
		<>
			<CatalogueRow
				id="follow-up-behavior"
				description={
					other
						? `${catalogueEntry('follow-up-behavior').description.replace(/\.$/, '')}; ${other} does the other once.`
						: undefined
				}
			>
				<SegmentedControl<FollowUpBehavior>
					label={labelOf('follow-up-behavior')}
					value={saved?.followUpBehavior}
					options={choicesOf('follow-up-behavior').map((option) => ({
						value: option.value as FollowUpBehavior,
						label: option.label,
					}))}
					disabled={saved === undefined}
					onChange={(value) => void settings.change({ followUpBehavior: value })}
				/>
			</CatalogueRow>
			<CatalogueRow id="confirm-move-conversation">
				<AppSwitch
					settings={settings}
					settingKey="confirmMoveConversation"
					label={labelOf('confirm-move-conversation')}
					checked={saved?.confirmMoveConversation ?? true}
					disabled={saved === undefined}
					onChange={(value) => void settings.change({ confirmMoveConversation: value })}
				/>
			</CatalogueRow>
			<OpenFilesInRow settings={settings} />
		</>
	)
}

function isMacKeyboard(): boolean {
	return typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
}

/** When Enter sends. A send key of the person's own stands until a choice is made here. */
export function MessageBoxRows({ settings }: SettingsPageProps) {
	const saved = settings.settings
	const own = saved?.commandShortcuts['send-message'] !== undefined
	const modifier = isMacKeyboard() ? 'Cmd' : 'Ctrl'
	return (
		<>
			<CatalogueRow
				id="composer-enter"
				note={own ? 'Send message is set by you below.' : undefined}
			>
				<SelectControl
					label={labelOf('composer-enter')}
					value={own ? 'own' : (saved?.composerEnter ?? 'enter')}
					disabled={saved === undefined}
					onChange={(value) => {
						if (!saved) return
						const { 'send-message': _own, ...shortcuts } = saved.commandShortcuts
						void settings.change({
							composerEnter: value as ComposerEnterBehavior,
							...(own ? { commandShortcuts: shortcuts } : {}),
						})
					}}
				>
					{own && (
						<option value="own" disabled>
							Custom
						</option>
					)}
					{choicesOf('composer-enter').map((option) => (
						<option
							key={option.value}
							value={option.value}
							data-default={defaultMarked('composer-enter', option.value, option.label)}
						>
							{option.label.replace('Ctrl', modifier)}
						</option>
					))}
				</SelectControl>
			</CatalogueRow>
			<CatalogueRow id="type-to-write">
				<AppSwitch
					settings={settings}
					settingKey="typeToWrite"
					label={labelOf('type-to-write')}
					checked={saved?.typeToWrite ?? true}
					disabled={saved === undefined}
					onChange={(value) => void settings.change({ typeToWrite: value })}
				/>
			</CatalogueRow>
		</>
	)
}

/** How Namzu writes a commit for you and which pull request button leads. */
export function GitRows({ settings }: SettingsPageProps) {
	const saved = settings.settings
	const entry = catalogueEntry('commit-instructions')
	const [unsaved, setUnsaved] = useState(false)
	return (
		<>
			<CatalogueRow id="commit-instructions" stacked>
				<div className="settings-config-control">
					<TextSummary
						label={entry.label}
						text={saved?.commitInstructions ?? ''}
						description={entry.description}
						maxLength={entry.control.kind === 'text' ? entry.control.maxLength : undefined}
						disabled={saved === undefined}
						error={unsaved ? 'Your instructions could not be saved.' : undefined}
						saveText={async (commitInstructions) => {
							await settings.change({ commitInstructions })
							// A refused change is put back, and the editor keeps what was typed.
							const stored = await window.namzu?.settings?.()
							const kept = stored?.commitInstructions === commitInstructions
							setUnsaved(!kept)
							return kept
						}}
					/>
				</div>
			</CatalogueRow>
			<CatalogueRow id="draft-pull-requests">
				<AppSwitch
					settings={settings}
					settingKey="createDraftPullRequests"
					label={labelOf('draft-pull-requests')}
					checked={saved?.createDraftPullRequests ?? true}
					disabled={saved === undefined}
					onChange={(value) => void settings.change({ createDraftPullRequests: value })}
				/>
			</CatalogueRow>
		</>
	)
}

export function PopupRows({ settings }: SettingsPageProps) {
	const saved = settings.settings
	const ready = saved !== undefined
	return (
		<>
			<CatalogueRow id="auto-dismiss-popups">
				<AppSwitch
					settings={settings}
					settingKey="autoDismissPopups"
					label={labelOf('auto-dismiss-popups')}
					checked={saved?.autoDismissPopups ?? true}
					disabled={!ready}
					onChange={(value) => void settings.change({ autoDismissPopups: value })}
				/>
			</CatalogueRow>
		</>
	)
}

/** The update state in words, the button the state calls for, and "Check for updates". */
function UpdateStatusBlock({
	update,
	view,
	canCheck,
	checking,
	onCheck,
}: {
	update: SettingsPageProps['update']
	view: UpdateStatusView | undefined
	canCheck: boolean
	checking: boolean
	onCheck: () => void
}) {
	const [pressed, press] = usePressedRestart()
	const note = useId()
	const stopsNote = useId()
	const action = view?.action
	// The same offer as the sidebar's notice, which this page stands over.
	const stops =
		update?.state.status === 'ready' && update.state.waiting && update.onRestartNow
			? restartNowNote(update.state.waiting)
			: undefined
	// One button that changes with the state, so the focus stays on it from one state to the next.
	const primary =
		update && action === 'download' && update.onDownload
			? { label: 'Download update', run: () => update.onDownload?.() }
			: update && action === 'restart'
				? { label: 'Restart to update', run: () => press(update.onRestart ?? update.onOpen) }
				: update && action === 'retry'
					? { label: 'Try again and restart', run: () => press(update.onRetry ?? update.onRestart) }
					: update && action === 'cancel'
						? { label: 'Don’t restart', run: () => update.onCancel?.() }
						: undefined
	return (
		<div className="settings-update-status" aria-live="polite">
			{view && <p>{view.text}</p>}
			{view?.closeCopies && <p id={note}>Closing stops what is running there.</p>}
			{stops && <p id={stopsNote}>{stops}</p>}
			<div className="settings-actions">
				{view?.closeCopies && update?.onCloseCopies && (
					<Button
						size="sm"
						aria-describedby={note}
						aria-disabled={pressed || undefined}
						onClick={() => {
							if (!pressed) press(update.onCloseCopies)
						}}
					>
						Close and update
					</Button>
				)}
				{primary && (
					<Button
						size="sm"
						variant={action === 'cancel' || view?.closeCopies ? 'outline' : 'default'}
						aria-disabled={(pressed && action !== 'cancel') || undefined}
						onClick={() => {
							if (!pressed || action === 'cancel') primary.run()
						}}
					>
						{action === 'download' && <DownloadIcon aria-hidden="true" />}
						{pressed && action !== 'cancel' ? preparingRestart : primary.label}
					</Button>
				)}
				{stops && (
					<Button
						size="sm"
						variant="outline"
						aria-describedby={stopsNote}
						aria-disabled={pressed || undefined}
						onClick={() => {
							if (!pressed) press(update?.onRestartNow)
						}}
					>
						{pressed ? preparingRestart : 'Restart now'}
					</Button>
				)}
				<Button size="sm" variant="outline" disabled={!canCheck} onClick={onCheck}>
					{checking ? 'Checking…' : 'Check for updates'}
				</Button>
			</div>
		</div>
	)
}

function UpdatesRows({
	update,
	settings,
	now: renderedAt,
	engineTarget,
	hasAppUpdater,
	os,
}: SectionProps) {
	const engines = useEngineUpdates()
	// The page's own clock, so "Last checked" moves while the section stays open.
	const ticked = useClock(true)
	const opened = useRef({ page: renderedAt, clock: ticked })
	// The time the page gave when this section opened, moved on by the clock since, so it keeps
	// moving while nothing else re-renders the page.
	const now = Math.max(renderedAt, opened.current.page + (ticked - opened.current.clock))
	if (!update && !engines)
		return (
			<p className="settings-empty">
				This app's own updates are managed outside this window in this build.
			</p>
		)
	// The app's own check only: a check of the programs says nothing about the app.
	const checkedAt = update?.info?.lastCheckedAt ?? 0
	const view = update
		? updateStatusView(update.state, (update.info?.lastCheckedAt ?? 0) > 0)
		: undefined
	const checking = engines?.state.checking === true
	const canCheck = (view?.canCheck ?? false) || (engines !== undefined && !checking)
	const check = () => {
		if (view?.canCheck) update?.onCheck()
		engines?.check()
	}
	return (
		<>
			<Row
				id="version"
				label={labelOf('version')}
				// A copy that cannot update itself made no check of its own, so it claims none.
				description={
					hasAppUpdater
						? `Last checked: ${lastCheckedText(checkedAt || undefined, now)}${
								update?.info?.notice ? ` · ${update.info.notice}` : ''
							}`
						: undefined
				}
			>
				<span className="settings-value">{update?.info?.currentVersion ?? '…'}</span>
			</Row>
			<UpdateStatusBlock
				update={update}
				view={view}
				canCheck={canCheck}
				checking={checking}
				onCheck={check}
			/>
			{hasAppUpdater && (
				<CatalogueRow id="auto-download">
					<AppSwitch
						settings={settings}
						settingKey="autoDownloadUpdates"
						label={labelOf('auto-download')}
						checked={settings.settings?.autoDownloadUpdates ?? true}
						disabled={!settings.settings}
						onChange={(value) => void settings.change({ autoDownloadUpdates: value })}
					/>
				</CatalogueRow>
			)}
			<MeteredRow settings={settings} os={os} />
			{hasAppUpdater && (
				<CatalogueRow id="install-when-idle">
					<AppSwitch
						settings={settings}
						settingKey="installUpdatesWhenIdle"
						label={labelOf('install-when-idle')}
						checked={settings.settings?.installUpdatesWhenIdle ?? false}
						disabled={!settings.settings}
						onChange={(value) => void settings.change({ installUpdatesWhenIdle: value })}
					/>
				</CatalogueRow>
			)}
			<EngineUpdateRows target={engineTarget} />
		</>
	)
}

/**
 * The installed engine when it is not the one running, and the button that asks for it now. It
 * never stops work: with something running, the line says what the switch waits for.
 */
function EngineSwitchNote({ delivery }: { delivery: EngineDeliveryControls }) {
	const [waitingFor, setWaitingFor] = useState<string[] | undefined>()
	const [busy, setBusy] = useState(false)
	const [failed, setFailed] = useState(false)
	const text = engineSwitchText(delivery.view, waitingFor)
	if (!text) return null
	const run = () => {
		setFailed(false)
		setBusy(true)
		delivery.switchNow(false).then(
			(answer) => {
				setBusy(false)
				setWaitingFor(answer.switched ? undefined : (answer.running ?? []))
			},
			() => {
				setBusy(false)
				setFailed(true)
			},
		)
	}
	return (
		<div className="settings-update-status" aria-live="polite">
			<p>{text}</p>
			{failed && (
				<p role="alert" className="settings-error">
					Could not switch. Try again.
				</p>
			)}
			<div className="settings-actions">
				<Button size="sm" variant="outline" disabled={busy} onClick={run}>
					Use it now
				</Button>
			</div>
		</div>
	)
}

/**
 * The engine the app keeps current by itself: what the check found, the setting that turns it off
 * and the way back to this app's own engine. Draws nothing in a build that has no signing key.
 */
function EngineDeliveryRows({ settings, now }: { settings: DesktopSettingsControls; now: number }) {
	const delivery = useEngineDelivery()
	const [chose, setChose] = useState(false)
	const [failed, setFailed] = useState(false)
	if (!delivery) return null
	const { view } = delivery
	const status = engineStatusText(view.status, (at) => lastCheckedText(at, now), now)
	const enabled = settings.settings?.keepEngineUpToDate ?? true
	const bundledNote = view.bundled.commandLine
		? ` (version ${plainVersion(view.bundled.commandLine)})`
		: ''
	return (
		<>
			<Row
				id="engine-delivery"
				label={labelOf('engine-delivery')}
				description={engineRowText({ runs: view.runs, enabled }, now)}
			/>
			<div className="settings-update-status" aria-live="polite">
				{chose ? (
					<p>Done. The next project you open starts this app’s own engine.</p>
				) : (
					// An engine that waits while an older one runs is told by the lines below, which say
					// when it starts.
					!(view.status.kind === 'ready' && engineSwitchText(view)) && <p>{status}</p>
				)}
				{failed && (
					<p role="alert" className="settings-error">
						Could not change that. Try again.
					</p>
				)}
			</div>
			<EngineSwitchNote delivery={delivery} />
			{view.canUseOwn && !chose && (
				<details className="settings-advanced">
					<summary>Advanced</summary>
					<p>
						{`Default: this app’s own engine, kept up to date. If an updated engine gives you trouble, you can go back to the engine that came with this app${bundledNote}. Developers testing a local build can set NAMZU_DESKTOP_CLI instead.`}
					</p>
					<Button
						size="sm"
						variant="outline"
						onClick={() => {
							setFailed(false)
							delivery.chooseOwn().then(
								() => setChose(true),
								() => setFailed(true),
							)
						}}
					>
						Use this app’s own engine
					</Button>
				</details>
			)}
			<CatalogueRow id="keep-engine">
				<AppSwitch
					settings={settings}
					settingKey="keepEngineUpToDate"
					label={labelOf('keep-engine')}
					checked={enabled}
					disabled={!settings.settings}
					onChange={(value) => void settings.change({ keepEngineUpToDate: value })}
				/>
			</CatalogueRow>
		</>
	)
}

/**
 * Privacy: what Record your screen captures, where it stays, and the one switch that removes the way in.
 * The words are the ones the chooser and the documentation use, so a person reads the same thing in
 * all three places.
 */
export const SCREEN_RECORDING_POINTS: readonly string[] = [
	'Namzu records pictures of the screen you choose, the controls you use (which button, which menu), text you type into ordinary fields (read when you leave the field), and your voice if you turn it on.',
	'It stays in memory on this computer until you press Send. Nothing is written to disk, and nothing is recorded in the background.',
	'After you press Send, the pictures and text go to the model you chose, which may be a provider on the internet or a model on this computer. You read the whole recording first and can remove any step or picture.',
	'Password fields are never recorded. Recording pauses while one has focus, and a password manager’s window pauses it too.',
	'Keystrokes are never captured. Text you type into ordinary fields is read when you leave them, never key by key.',
	'Namzu’s own windows are hidden from the pictures while recording.',
	'Voice narration is turned into text on this computer, in the language of local voice input (the recording window names it), and only the text is kept; the sound is not.',
	'To remove the permission, turn the switch below off: Record your screen disappears from the Add menu on Plugins.',
]

function PrivacySection({ settings }: SettingsPageProps) {
	return (
		<div className="settings-privacy">
			<h2 className="settings-subtitle">Screen recording</h2>
			<SettingsCard>
				<CatalogueRow id="screen-recording">
					<AppSwitch
						settings={settings}
						settingKey="screenRecording"
						label={labelOf('screen-recording')}
						checked={settings.settings?.screenRecording ?? true}
						disabled={!settings.settings}
						onChange={(value) => void settings.change({ screenRecording: value })}
					/>
				</CatalogueRow>
			</SettingsCard>
			<p className="settings-note">Available on Windows outside remote sessions.</p>
			<details className="settings-advanced">
				<summary>What gets recorded and shared?</summary>
				<ul className="settings-privacy-list">
					{SCREEN_RECORDING_POINTS.map((point) => (
						<li key={point}>{point}</li>
					))}
				</ul>
			</details>
		</div>
	)
}

/** Drawn only where there is a choice to make: two speakers or more, or one chosen to put back. */
function SpeakerRow({ settings }: Pick<SectionProps, 'settings'>) {
	const names = useSpeakerNames()
	const saved = settings.settings
	const chosen = saved?.speaker ?? ''
	if (names.length < 2 && !chosen) return null
	return (
		<CatalogueRow id="speaker">
			<SelectControl
				label={labelOf('speaker')}
				value={chosen}
				disabled={!saved}
				onChange={(value) => void settings.change({ speaker: value })}
			>
				<option value="">System default</option>
				{names.map((name) => (
					<option key={name} value={name}>
						{name}
					</option>
				))}
				{chosen && !names.includes(chosen) && (
					<option value={chosen}>{`${chosen} (not connected)`}</option>
				)}
			</SelectControl>
		</CatalogueRow>
	)
}

/** Which microphone live voice and voice input listen with. Where the devices' names are not given
 * yet, the button here opens one, which has the system ask. */
function MicrophoneRow({ settings }: Pick<SectionProps, 'settings'>) {
	const saved = settings.settings
	const chosen = saved?.microphone ?? ''
	const [found, setFound] = useState<{ names: string[]; unnamed: boolean }>()
	/** Why the last try to open one failed: the system refused it, or it could not be opened. */
	const [failed, setFailed] = useState<'refused' | 'unopened'>()
	// Names read once stay, where the system stops saying them again.
	const keep = useCallback(
		(value: { names: string[]; unnamed: boolean }) =>
			setFound((before) => (value.unnamed && before?.names.length ? before : value)),
		[],
	)
	/** Opens a microphone only to learn the names: nothing is listened to. */
	const nameThem = async () => {
		setFailed(undefined)
		try {
			const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
			try {
				keep(await listMicrophoneNames())
			} finally {
				for (const track of stream.getTracks()) track.stop()
			}
		} catch (error) {
			setFailed(failureKind(error) === 'denied' ? 'refused' : 'unopened')
		}
	}
	useEffect(() => {
		let live = true
		const read = () => void listMicrophoneNames().then((value) => live && keep(value))
		read()
		globalThis.navigator?.mediaDevices?.addEventListener?.('devicechange', read)
		return () => {
			live = false
			globalThis.navigator?.mediaDevices?.removeEventListener?.('devicechange', read)
		}
	}, [keep])
	/** Back from the system's page, the names are read again and a microphone can be asked for. */
	const toSettings = () => {
		const back = () => {
			setFailed(undefined)
			void listMicrophoneNames().then(keep)
		}
		window.addEventListener('focus', back, { once: true })
		void window.namzu?.openMicrophoneSettings?.()
	}
	const names = found?.names ?? []
	return (
		<CatalogueRow
			id="microphone"
			below={
				found?.unnamed && saved ? (
					<RowLine>
						{failed
							? 'No microphone could be opened. Check microphone access in your system settings.'
							: 'Allow microphone access to choose one by name.'}{' '}
						{failed === 'refused' && window.namzu?.openMicrophoneSettings ? (
							<Button type="button" variant="outline" size="sm" onClick={toSettings}>
								Open Settings
							</Button>
						) : (
							<Button type="button" variant="outline" size="sm" onClick={() => void nameThem()}>
								Allow microphone access
							</Button>
						)}
					</RowLine>
				) : undefined
			}
		>
			<SelectControl
				label={labelOf('microphone')}
				value={chosen}
				disabled={!saved}
				onChange={(value) => void settings.change({ microphone: value })}
			>
				<option value="">System default</option>
				{names.map((name) => (
					<option key={name} value={name}>
						{name}
					</option>
				))}
				{chosen && !names.includes(chosen) && (
					<option value={chosen}>
						{found && !found.unnamed ? `${chosen} (not connected)` : chosen}
					</option>
				)}
			</SelectControl>
		</CatalogueRow>
	)
}

/** What the system's Accessibility switch is called here, while it is off for the Mac helper. */
function useAccessibilityOff(wanted: boolean): string | undefined {
	const [status, setStatus] = useState<MacHelperStatus>()
	useEffect(() => {
		const read = typeof window === 'undefined' ? undefined : window.namzu?.macHelperPermissions
		if (!wanted || !read) return
		return watchMacHelper(read, () => {}, setStatus)
	}, [wanted])
	return wanted && status?.status === 'ready' && !status.accessibility
		? (status.accessibilityName ?? 'Accessibility')
		: undefined
}

/** Whether a saved key speaks into another app on this system. */
function chosenKey(platform: string | undefined, saved: SectionProps['settings']['settings']) {
	return dictationKeyChosen(platform, choicesOf('dictate-anywhere-hold'), {
		shortcut: saved?.dictateAnywhereShortcut,
		holdKey: saved?.dictateAnywhereHoldKey,
	})
}

/**
 * Speaking into any app (macOS and Windows): its keys, why they are not held and, while the Mac
 * helper may not type, what that changes.
 */
export function DictateAnywhereRows({ settings, os }: Pick<SectionProps, 'settings' | 'os'>) {
	const saved = settings.settings
	const chosen = saved?.dictateAnywhereShortcut ?? ''
	const hold = saved?.dictateAnywhereHoldKey ?? 'off'
	const mac = !os || os.platform === 'darwin'
	const off = useAccessibilityOff(mac && (!!chosen || hold !== 'off'))
	if (!dictatesAnywhere(os?.platform)) return null
	const keys = holdKeyChoices(os?.platform, choicesOf('dictate-anywhere-hold'))
	const problem = chosen ? os?.shortcuts?.dictateAnywhere?.problem : undefined
	/** Under the row it concerns: the held key, where one is chosen, is not even seen. */
	const permission = off && (
		<RowLine>
			{off} is off for Namzu Computer Use, so{' '}
			{hold === 'off'
				? 'your words are copied instead of typed.'
				: 'the held key is not seen and your words are copied instead of typed.'}{' '}
			<Button
				type="button"
				variant="outline"
				size="sm"
				onClick={() => void window.namzu?.macHelperAction?.('accessibility').catch(() => {})}
			>
				Open System Settings
			</Button>
		</RowLine>
	)
	return (
		<>
			<CatalogueRow
				id="dictate-anywhere-shortcut"
				below={
					problem || (hold === 'off' && permission) ? (
						<>
							{problem && <RowLine>{problem}</RowLine>}
							{hold === 'off' && permission}
						</>
					) : undefined
				}
			>
				<ShortcutBox
					label={labelOf('dictate-anywhere-shortcut')}
					value={chosen}
					emptyText="Off"
					disabled={!saved}
					onChange={(value) => void settings.change({ dictateAnywhereShortcut: value })}
				/>
			</CatalogueRow>
			<CatalogueRow
				id="dictate-anywhere-hold"
				below={hold !== 'off' && permission ? permission : undefined}
			>
				<SelectControl
					label={labelOf('dictate-anywhere-hold')}
					// A key another system offers is not watched here, so it reads as off.
					value={keys.some((option) => option.value === hold) ? hold : 'off'}
					disabled={!saved}
					onChange={(value) => void settings.change({ dictateAnywhereHoldKey: value })}
				>
					{keys.map((option) => (
						<option
							key={option.value}
							value={option.value}
							data-default={defaultMarked('dictate-anywhere-hold', option.value, option.label)}
						>
							{option.label}
						</option>
					))}
				</SelectControl>
			</CatalogueRow>
			{/* Only a take into another app mutes, and without a key none can begin. */}
			{chosenKey(os?.platform, saved) && (
				<CatalogueRow id="dictate-anywhere-mute">
					<AppSwitch
						settings={settings}
						settingKey="dictationMutesSound"
						label={labelOf('dictate-anywhere-mute')}
						checked={saved?.dictationMutesSound ?? true}
						disabled={!saved}
						onChange={(value) => void settings.change({ dictationMutesSound: value })}
					/>
				</CatalogueRow>
			)}
		</>
	)
}

/** The clean-up of dictated words, for other apps and the message box alike. */
export function DictationCleanupRows({ settings }: Pick<SectionProps, 'settings'>) {
	const saved = settings.settings
	const on = saved?.dictationCleanup ?? false
	return (
		<CatalogueRow id="dictation-cleanup">
			<AppSwitch
				settings={settings}
				settingKey="dictationCleanup"
				label={labelOf('dictation-cleanup')}
				checked={on}
				disabled={!saved}
				onChange={(value) => void settings.change({ dictationCleanup: value })}
			/>
		</CatalogueRow>
	)
}

/**
 * The names and words the clean-up spells the person's way, shown only while the clean-up is on:
 * without it the list would do nothing. Several go in at once with commas between, or pasted as
 * lines.
 */
export function DictationWordsRows({ settings }: Pick<SectionProps, 'settings'>) {
	const saved = settings.settings
	const [entry, setEntry] = useState('')
	if (!saved?.dictationCleanup) return null
	const words = saved.dictationWords ?? []
	const label = labelOf('dictation-words')
	return (
		<CatalogueRow
			id="dictation-words"
			stacked
			below={
				words.length > 0 && (
					<ul className="flex flex-wrap gap-1.5" aria-label={label}>
						{words.map((word) => (
							<li
								key={word}
								className="inline-flex min-w-0 items-center gap-1 rounded-md border border-border py-0.5 ps-2 pe-0.5 text-sm"
							>
								<span className="min-w-0 break-all">{word}</span>
								<Button
									type="button"
									variant="ghost-muted"
									size="icon-micro"
									aria-label={`Remove ${word}`}
									onClick={() =>
										void settings.change({
											dictationWords: words.filter((item) => item !== word),
										})
									}
								>
									<XIcon aria-hidden="true" />
								</Button>
							</li>
						))}
					</ul>
				)
			}
		>
			<form
				className="flex w-full gap-2"
				onSubmit={(event) => {
					event.preventDefault()
					const next = addedWords(entry, words)
					if (next.words.length > words.length) void settings.change({ dictationWords: next.words })
					setEntry(next.rest)
				}}
			>
				<Input
					size="sm"
					aria-label={label}
					placeholder="Add a name or a word"
					value={entry}
					onChange={(event) => setEntry(event.target.value)}
					onPaste={(event) => {
						const box = event.currentTarget
						const lines = pastedLines(
							event.clipboardData.getData('text/plain'),
							box.value,
							box.selectionStart ?? box.value.length,
							box.selectionEnd ?? box.value.length,
						)
						if (lines === undefined) return
						event.preventDefault()
						setEntry(lines)
					}}
				/>
				<Button type="submit" variant="outline" size="sm">
					Add
				</Button>
			</form>
		</CatalogueRow>
	)
}

function SpeechSection({ speech, listening, settings, onSection, os }: SectionProps) {
	return (
		<>
			<SettingsSectionHeader
				title="Voice"
				actions={
					typeof window !== 'undefined' &&
					window.namzu?.voiceModels && (
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => onSection('models', 'model-library')}
						>
							Browse voice models and languages
						</Button>
					)
				}
			/>
			<div className="settings-speech-microphone">
				<SettingsCard>
					<MicrophoneRow settings={settings} />
					<SpeakerRow settings={settings} />
					<DictateAnywhereRows settings={settings} os={os} />
					<DictationCleanupRows settings={settings} />
					<DictationWordsRows settings={settings} />
				</SettingsCard>
			</div>
			<div className="settings-speech">
				<div id="setting-voice">
					<LocalSpeechSettingsContent speech={speech} embedded />
				</div>
				<LocalListeningSettingsContent
					listening={listening}
					cleanup={settings.settings?.dictationCleanup === true}
					embedded
				/>
			</div>
		</>
	)
}

/** Copies the versions for a support request; says so only once the copy really happened. */
/** A folder as a person reads it: home as `~`, a long middle cut, the whole path on hover. */
function SettingsPath({ path }: { path: string }) {
	return (
		<span className="settings-project-path" title={path}>
			{middleEllipsis(tildePath(path), 56)}
		</span>
	)
}

function CopyPath({ path, label }: { path: string; label: string }) {
	const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
	return (
		<Button
			variant="ghost-muted"
			size="sm"
			aria-label={`Copy the path of ${label}`}
			onClick={() =>
				void copyPlainText(path).then(
					() => setState('copied'),
					() => setState('failed'),
				)
			}
		>
			{state === 'copied' ? 'Copied' : state === 'failed' ? 'Could not copy' : 'Copy path'}
		</Button>
	)
}

function CopyDetails({ text }: { text: string }) {
	const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
	return (
		<Button
			variant="outline"
			size="sm"
			aria-label="Copy version details"
			onClick={() =>
				void copyPlainText(text).then(
					() => setState('copied'),
					() => setState('failed'),
				)
			}
		>
			{state === 'copied' ? 'Copied' : state === 'failed' ? 'Could not copy' : 'Copy details'}
		</Button>
	)
}

function AboutSection({ info, infoError, onOpenFolder, now }: SettingsPageProps) {
	// The brand's name beside the app's own facts: the components below keep the names a support person asks for.
	const brandName = readBrand()?.productName
	// What the registry knows to be newer than what is bundled goes into the copied details only.
	const newer = useEngineUpdates()?.state.kernel ?? {}
	// Which engine runs and where it came from; absent in a build that cannot fetch engines.
	const deliveryControl = useEngineDelivery()
	const delivery = deliveryControl?.view
	if (!info)
		return infoError ? (
			<p role="alert" className="settings-error">
				{infoError}
			</p>
		) : (
			<p className="settings-empty">Loading…</p>
		)
	const fetched = delivery?.runs.source === 'managed' ? delivery.runs : undefined
	// Where the app can fetch engines it reads what runs from the engine delivery, not from the installer.
	const cliShown = delivery ? (delivery.runs.commandLine ?? info.cliVersion) : info.cliVersion
	const engineShown = delivery ? (delivery.runs.engine ?? info.sdkVersion) : info.sdkVersion
	const clock = now
	return (
		<>
			<div id="setting-about" className="settings-row" data-stacked>
				<BrandAbout />
				<dl className="settings-facts" data-brand-skip>
					<div>
						<dt>{brandName ? `${brandName} Desktop` : 'Namzu Desktop'}</dt>
						<dd>{info.version}</dd>
					</div>
					<div>
						<dt>
							{delivery && delivery.runs.source !== 'bundled'
								? 'Namzu command line'
								: 'Namzu command line (bundled with this app)'}
						</dt>
						<dd>{cliShown ?? 'Not found'}</dd>
					</div>
					{fetched && delivery && (
						<div>
							<dt>Namzu command line (bundled with this app)</dt>
							<dd>{delivery.bundled.commandLine ?? 'Not found'}</dd>
							<dd className="settings-fact-note">Used if the newer engine cannot start.</dd>
						</div>
					)}
					{info.installedCliVersion && (
						<div>
							<dt>Namzu command line (installed separately)</dt>
							<dd>{info.installedCliVersion}</dd>
						</div>
					)}
					<div>
						<dt>Namzu engine</dt>
						<dd>{engineShown ?? 'Not found'}</dd>
						{delivery && (
							<dd className="settings-fact-note">{engineSourceText(delivery.runs, clock)}</dd>
						)}
					</div>
					<div>
						<dt>System</dt>
						<dd>{platformText(info.platform)}</dd>
					</div>
				</dl>
				<div className="settings-actions">
					<CopyDetails
						text={aboutDetailsText(
							info,
							newer,
							delivery ? { view: delivery, now: clock } : undefined,
						)}
					/>
				</div>
			</div>
			<div id="setting-folders" className="settings-folders">
				<h3 className="settings-subtitle">{labelOf('folders')}</h3>
				<p className="settings-help">{catalogueEntry('folders').description}</p>
				<ul>
					{info.folders.map((folder) => (
						<li key={folder.kind}>
							<div className="settings-project-copy">
								<span className="settings-project-name">{folder.label}</span>
								<SettingsPath path={folder.path} />
								<span
									className="settings-folder-note"
									data-safe={DATA_FOLDER_NOTES[folder.kind].safe}
								>
									{DATA_FOLDER_NOTES[folder.kind].text}
								</span>
							</div>
							<CopyPath path={folder.path} label={folder.label} />
							{onOpenFolder && (
								<Button
									variant="outline"
									size="sm"
									aria-label={`Open ${folder.label}`}
									onClick={() => onOpenFolder(folder.kind)}
								>
									Open
								</Button>
							)}
						</li>
					))}
				</ul>
			</div>
		</>
	)
}
