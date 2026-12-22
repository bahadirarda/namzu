import { CircleArrowUp, LoaderCircle } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { type CommandShortcuts, commandHint } from '../shared/commands.js'
import type { EngineUpdatesState } from '../shared/engine-update-protocol.js'
import { useCommandShortcuts } from './command-shortcuts-context.js'
import { engineAnnouncement, engineBadge } from './engine-updates-model.js'
import { pageEntries } from './extensions-model.js'
import { openExtensionPage, useExtensionsSnapshot } from './extensions-store.js'
import {
	ClockIcon,
	CustomizeIcon,
	HomeIcon,
	ProjectsIcon,
	SearchIcon,
	SettingsIcon,
	SquarePenIcon,
} from './icons.js'
import { scheduleMark, useSchedule } from './schedule-store.js'
import { searchShortcutLabel } from './search-shortcut.js'
import { Button } from './ui/button.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'
import { type UpdateControls, updateBadge, updateBannerModel } from './update-model.js'
import { UpdateNotice, preparingRestart, usePressedRestart } from './update-notice.js'
import { useEngineUpdates } from './use-engine-updates.js'
import { acceleratorLabel } from './window-menu-labels.js'
import './extension-page-pane.css'
import './navigation-rail.css'
import './schedule-mark.css'

export function NavigationRail({
	section,
	onHome,
	onSearch,
	onCustomize,
	onScheduled,
	onProjects,
	onSettings,
	update,
	onShowUpdate,
	onOpenUpdates,
	computerUse,
}: {
	section: 'home' | 'spaces' | 'customize' | 'scheduled' | 'projects' | 'settings'
	onHome: () => void
	/** Opens the search the sidebar's magnifier opens; the collapsed rail keeps it one click away. */
	onSearch?: () => void
	/** Opens the Plugins page: plugins, skills and connectors. */
	onCustomize?: () => void
	/** Opens the Scheduled page; drawn only where the engine answers the schedule reads. */
	onScheduled?: () => void
	/** Opens the Projects page. */
	onProjects?: () => void
	onSettings: () => void
	/**
	 * The app's update, while the open sidebar that would carry its notice is away: the rail then
	 * holds one button for it. Absent otherwise, so the two are never drawn together.
	 */
	update?: UpdateControls
	/** Opens the sidebar on the notice, for what takes more than one press. */
	onShowUpdate?: () => void
	/** Opens Settings ▸ Updates, for programs that are behind. */
	onOpenUpdates?: () => void
	computerUse?: ReactNode
}) {
	const engines = useEngineUpdates()
	const shortcuts = useCommandShortcuts()
	return (
		<nav className="navigation-rail" aria-label="Main navigation">
			<div className="rail-band">
				<RailButton control="home" label="New conversation" onClick={onHome}>
					<SquarePenIcon />
				</RailButton>
			</div>
			{/* The same order as the open sidebar: New conversation, Search, Projects, Scheduled, Plugins. */}
			<div className="rail-stack rail-stack-top">
				{onSearch && (
					<RailButton
						control="search"
						label="Search"
						tooltip={<SearchTooltip shortcuts={shortcuts} />}
						onClick={onSearch}
					>
						<SearchIcon />
					</RailButton>
				)}
				{onProjects && (
					<RailButton
						control="projects"
						label="Projects"
						active={section === 'projects'}
						onClick={onProjects}
					>
						<ProjectsIcon />
					</RailButton>
				)}
				{onScheduled && (
					<ScheduledRailButton active={section === 'scheduled'} onClick={onScheduled} />
				)}
				{onCustomize && (
					<RailButton
						control="customize"
						label="Plugins"
						active={section === 'customize'}
						onClick={onCustomize}
					>
						<CustomizeIcon />
					</RailButton>
				)}
			</div>
			<div className="rail-spacer" />
			{/* The narrow rail stacks the actions that sit beside Settings in the sidebar. */}
			<div className="rail-stack">
				<ExtensionsRailButton />
				{computerUse}
				{update && <UpdateRailButton update={update} onShow={onShowUpdate} />}
			</div>
			<div className="rail-foot">
				<SettingsRailButton
					active={section === 'settings'}
					shortcuts={shortcuts}
					onSettings={onSettings}
					engines={engines?.state}
					onOpenUpdates={onOpenUpdates}
				/>
			</div>
		</nav>
	)
}

/**
 * The sidebar entries an added program draws for its own pages (a letter and an accent dot). There is no
 * "Extensions" button: the programs are listed in Plugins, beside plugins, skills and connectors; this
 * only hosts the panes they ask for, so nothing is drawn until one does.
 */
function ExtensionsRailButton({ side }: { side?: 'right' | 'top' }) {
	const { rows } = useExtensionsSnapshot()
	return (
		<>
			{pageEntries(rows, 'sidebar').map((p) => (
				<RailButton
					key={`${p.extensionId}/${p.pageId}`}
					control="extension-page"
					label={p.title}
					tooltip={`${p.title} (${p.name})`}
					{...(side ? { side } : {})}
					onClick={() => openExtensionPage(p.extensionId, p.pageId)}
				>
					<span className="rail-extension-badge" aria-hidden="true">
						{p.title.slice(0, 1).toUpperCase()}
						<span className="rail-extension-dot" style={{ background: p.accent }} />
					</span>
				</RailButton>
			))}
		</>
	)
}

/**
 * Opens the Scheduled page. It is drawn only once the engine has answered the schedule reads (an older
 * engine or a Pal host never shows it), and a dot says a run waits for the person or a task failed.
 */
function ScheduledRailButton({
	side,
	active,
	onClick,
}: { side?: 'right' | 'top'; active: boolean; onClick: () => void }) {
	const schedule = useSchedule(typeof window === 'undefined' ? undefined : window.namzu)
	if (schedule.supported !== true) return null
	const mark = scheduleMark(schedule)
	return (
		<RailButton
			control="scheduled"
			label="Scheduled"
			tooltip={mark ? 'Scheduled (needs you)' : 'Scheduled'}
			{...(side ? { side } : {})}
			active={active}
			showLabel={side === 'top'}
			onClick={onClick}
		>
			<span className="scheduled-glyph">
				<ClockIcon />
				{mark && <span className="scheduled-attention" data-schedule-mark aria-hidden="true" />}
			</span>
		</RailButton>
	)
}

/**
 * The Scheduled entry of the open sidebar: a full-width row under New conversation, the clock and its name on
 * the left and the attention dot on the right. Drawn only once the engine has answered the schedule reads.
 */
export function ScheduledSidebarRow({ active, onClick }: { active: boolean; onClick: () => void }) {
	const schedule = useSchedule(typeof window === 'undefined' ? undefined : window.namzu)
	if (schedule.supported !== true) return null
	const mark = scheduleMark(schedule)
	return (
		<button
			type="button"
			className="sidebar-scheduled-row"
			data-control="scheduled"
			aria-label={mark ? 'Scheduled, needs you' : 'Scheduled'}
			aria-current={active ? 'page' : undefined}
			onClick={onClick}
		>
			<ClockIcon aria-hidden="true" />
			<span className="sidebar-scheduled-name">Scheduled</span>
			{mark && <span className="scheduled-attention-dot" data-schedule-mark aria-hidden="true" />}
		</button>
	)
}

/** Two lines: the name, then the keys that open it. */
function SearchTooltip({ shortcuts }: { shortcuts?: CommandShortcuts }) {
	const keys = searchShortcutLabel(shortcuts)
	return (
		<span className="rail-tooltip-lines">
			<span>Search</span>
			{keys && <span className="rail-tooltip-keys">{keys}</span>}
		</span>
	)
}

/** The Plugins entry of the open sidebar, a full-width row under Scheduled in the same look. */
export function PluginsSidebarRow({ active, onClick }: { active: boolean; onClick: () => void }) {
	return (
		<button
			type="button"
			className="sidebar-scheduled-row"
			data-control="customize"
			aria-label="Plugins"
			aria-current={active ? 'page' : undefined}
			onClick={onClick}
		>
			<CustomizeIcon aria-hidden="true" />
			<span className="sidebar-scheduled-name">Plugins</span>
		</button>
	)
}

function settingsTooltip(shortcuts?: CommandShortcuts): string {
	const mac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
	const hint = commandHint('open-settings', mac, shortcuts)
	return hint ? `Settings (${acceleratorLabel(hint, mac)})` : 'Settings'
}

/**
 * The same controls at the bottom of an open sidebar. The rail is the collapsed sidebar: while the
 * sidebar is open the rail is not drawn and its controls live here, with the same names and
 * tooltips. Home is only here where the sidebar has no "New conversation" row of its own to lead to
 * the same place (the Settings and Plugins sidebars). The app's update is a row above the foot, not
 * a button in it: the narrow layout hides the foot and keeps the row.
 */
export function SidebarFoot({
	section,
	onHome,
	onCustomize,
	onSettings,
	update,
	onUpdateFocusLost,
	onOpenUpdates,
	computerUse,
}: {
	section: 'home' | 'spaces' | 'customize' | 'scheduled' | 'projects' | 'settings'
	onHome?: () => void
	onCustomize?: () => void
	onSettings: () => void
	/** The app's update, while this sidebar is on screen to show it. */
	update?: UpdateControls
	onUpdateFocusLost?: () => void
	onOpenUpdates?: () => void
	computerUse?: ReactNode
}) {
	const engines = useEngineUpdates()
	const shortcuts = useCommandShortcuts()
	return (
		<>
			{update && <UpdateNotice controls={update} onFocusLost={onUpdateFocusLost} />}
			<nav className="sidebar-foot" aria-label="Main navigation">
				{onHome && (
					<RailButton control="home" label="Home" side="top" onClick={onHome}>
						<HomeIcon />
					</RailButton>
				)}
				{onCustomize && (
					<RailButton
						control="customize"
						label="Plugins"
						side="top"
						active={section === 'customize'}
						onClick={onCustomize}
					>
						<CustomizeIcon />
					</RailButton>
				)}
				<SettingsRailButton
					side="top"
					active={section === 'settings'}
					shortcuts={shortcuts}
					onSettings={onSettings}
					engines={engines?.state}
					onOpenUpdates={onOpenUpdates}
				/>
				<ExtensionsRailButton side="top" />
				{computerUse}
			</nav>
		</>
	)
}

/**
 * The notice as one button, for the rail. What takes one press happens here; the rest opens the
 * sidebar on the notice.
 */
function UpdateRailButton({ update, onShow }: { update: UpdateControls; onShow?: () => void }) {
	const model = updateBannerModel(update.state)
	const badge = updateBadge(update.state)
	const [pressed, press] = usePressedRestart()
	if (!model || !badge.visible) return null
	return (
		<RailButton
			control="update"
			label={pressed ? preparingRestart : badge.label}
			tooltip={pressed ? preparingRestart : badge.tooltip}
			onClick={() => {
				if (pressed) return
				if (model.kind === 'ready') press(update.onRestart ?? update.onOpen)
				else if (model.kind === 'available') update.onDownload?.()
				else onShow?.()
			}}
		>
			<span className="rail-update-badge" data-update="true" aria-hidden="true">
				{model.kind === 'downloading' || pressed ? (
					<LoaderCircle className="animate-spin motion-reduce:animate-none" />
				) : (
					<CircleArrowUp />
				)}
			</span>
		</RailButton>
	)
}

/**
 * The gear. Programs that are behind show as a small accent dot on it, and it then opens Settings ▸
 * Updates, where they are updated; the name and tooltip say so, and a polite live region announces
 * it once. The app's own update is not the gear's business.
 */
function SettingsRailButton({
	side = 'right',
	active,
	shortcuts,
	onSettings,
	engines,
	onOpenUpdates,
}: {
	side?: 'right' | 'top'
	active: boolean
	shortcuts?: CommandShortcuts
	onSettings: () => void
	engines?: EngineUpdatesState
	onOpenUpdates?: () => void
}) {
	const badge = onOpenUpdates ? engineBadge(engines) : ({ visible: false } as const)
	const previousEngines = useRef<EngineUpdatesState | undefined>(engines)
	const [announcement, setAnnouncement] = useState('')
	useEffect(() => {
		setAnnouncement(engineAnnouncement(previousEngines.current, engines))
		previousEngines.current = engines
	}, [engines])
	const hasUpdate = badge.visible && onOpenUpdates !== undefined
	return (
		<>
			<output className="sr-only" aria-live="polite">
				{announcement}
			</output>
			<RailButton
				control="settings"
				label={badge.visible ? `Settings. ${badge.label}` : 'Settings'}
				tooltip={
					badge.visible
						? `${settingsTooltip(shortcuts)} · ${badge.tooltip}`
						: settingsTooltip(shortcuts)
				}
				side={side}
				active={active}
				onClick={hasUpdate ? onOpenUpdates : onSettings}
			>
				<span
					className="rail-update-badge"
					data-update={badge.visible || undefined}
					aria-hidden="true"
				>
					<SettingsIcon />
				</span>
			</RailButton>
		</>
	)
}

function RailButton({
	control,
	label,
	tooltip = label,
	side = 'right',
	active,
	showLabel,
	onClick,
	children,
}: {
	/** Names the control for the hand-over of focus when the rail and the foot swap places. */
	control:
		| 'home'
		| 'search'
		| 'settings'
		| 'extension-page'
		| 'customize'
		| 'scheduled'
		| 'projects'
		| 'update'
	label: string
	tooltip?: ReactNode
	side?: 'right' | 'top'
	active?: boolean
	/** Draws the label beside the icon (the open sidebar's Scheduled row), not only as the name. */
	showLabel?: boolean
	onClick?: () => void
	children: ReactNode
}) {
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<Button
						variant="ghost-muted"
						size="icon"
						className="rail-button"
						data-frame-control={control}
						aria-label={label}
						aria-current={active ? 'page' : undefined}
						data-active={active || undefined}
						data-labelled={showLabel || undefined}
						onClick={onClick}
					/>
				}
			>
				{children}
				{showLabel && <span className="rail-button-label">{label}</span>}
			</TooltipTrigger>
			<TooltipPopup side={side}>{tooltip}</TooltipPopup>
		</Tooltip>
	)
}

/** The Projects entry of the open sidebar: the page that lists every project, in the same look as Scheduled. */
export function ProjectsSidebarRow({ active, onClick }: { active: boolean; onClick: () => void }) {
	return (
		<button
			type="button"
			className="sidebar-scheduled-row"
			data-control="projects"
			aria-label="Projects page"
			aria-current={active ? 'page' : undefined}
			onClick={onClick}
		>
			<ProjectsIcon aria-hidden="true" />
			<span className="sidebar-scheduled-name">Projects</span>
		</button>
	)
}
