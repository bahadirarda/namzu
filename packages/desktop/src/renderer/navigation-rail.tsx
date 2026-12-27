import type { ReactNode } from 'react'
import { type CommandShortcuts, commandHint } from '../shared/commands.js'
import { useCommandShortcuts } from './command-shortcuts-context.js'
import { pageEntries } from './extensions-model.js'
import { openExtensionPage, useExtensionsSnapshot } from './extensions-store.js'
import {
	ClockIcon,
	CustomizeIcon,
	HomeIcon,
	LibraryIcon,
	ProjectsIcon,
	SettingsIcon,
} from './icons.js'
import { scheduleMark, useSchedule } from './schedule-store.js'
import { Button } from './ui/button.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'
import type { UpdateControls } from './update-model.js'
import { UpdateNotice } from './update-notice.js'
import { acceleratorLabel } from './window-menu-labels.js'
import './extension-page-pane.css'
import './navigation-rail.css'
import './schedule-mark.css'

/**
 * The sidebar entries an added program draws for its own pages (a letter and an accent dot). There is no
 * "Extensions" button: the programs are listed in Plugins, beside plugins, skills and connectors; this
 * only hosts the panes they ask for, so nothing is drawn until one does.
 */
function ExtensionsRailButton() {
	const { rows } = useExtensionsSnapshot()
	return (
		<>
			{pageEntries(rows, 'sidebar').map((p) => (
				<RailButton
					key={`${p.extensionId}/${p.pageId}`}
					control="extension-page"
					label={p.title}
					tooltip={`${p.title} (${p.name})`}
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

/** The Library entry of the open sidebar, under Plugins in the same look. */
export function LibrarySidebarRow({ active, onClick }: { active: boolean; onClick: () => void }) {
	return (
		<button
			type="button"
			className="sidebar-scheduled-row"
			data-control="library"
			aria-label="Library"
			aria-current={active ? 'page' : undefined}
			onClick={onClick}
		>
			<LibraryIcon aria-hidden="true" />
			<span className="sidebar-scheduled-name">Library</span>
		</button>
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
 * The controls at the bottom of the sidebar, wherever it is drawn: docked, over the page, or as a
 * narrow window's drawer. Home is only here where the sidebar has no "New conversation" row of its
 * own to lead to the same place. The app's update is a row above the foot, not a button in it.
 */
export function SidebarFoot({
	section,
	onHome,
	onCustomize,
	onSettings,
	update,
	onUpdateFocusLost,
	computerUse,
}: {
	section: 'home' | 'spaces' | 'customize' | 'scheduled' | 'projects' | 'library' | 'settings'
	onHome?: () => void
	onCustomize?: () => void
	onSettings: () => void
	/** The app's update, when this app has one. */
	update?: UpdateControls
	onUpdateFocusLost?: () => void
	/** @deprecated The gear carries no update of its own any more and nothing calls this. */
	onOpenUpdates?: () => void
	computerUse?: ReactNode
}) {
	const shortcuts = useCommandShortcuts()
	return (
		<>
			{update && <UpdateNotice controls={update} onFocusLost={onUpdateFocusLost} />}
			<nav className="sidebar-foot" aria-label="Main navigation">
				{onHome && (
					<RailButton control="home" label="Home" onClick={onHome}>
						<HomeIcon />
					</RailButton>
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
				<SettingsRailButton
					active={section === 'settings'}
					shortcuts={shortcuts}
					onSettings={onSettings}
				/>
				<ExtensionsRailButton />
				{computerUse}
			</nav>
		</>
	)
}

/**
 * The gear opens Settings, whatever is behind: the app's own update has its notice, and a program's
 * newer version is read on its row in Settings.
 */
function SettingsRailButton({
	active,
	shortcuts,
	onSettings,
}: {
	active: boolean
	shortcuts?: CommandShortcuts
	onSettings: () => void
}) {
	return (
		<RailButton
			control="settings"
			label="Settings"
			tooltip={settingsTooltip(shortcuts)}
			active={active}
			onClick={onSettings}
		>
			<SettingsIcon />
		</RailButton>
	)
}

function RailButton({
	control,
	label,
	tooltip = label,
	active,
	onClick,
	children,
}: {
	/** Names the control in the page. */
	control: 'home' | 'settings' | 'extension-page' | 'customize'
	label: string
	tooltip?: ReactNode
	active?: boolean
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
						onClick={onClick}
					/>
				}
			>
				{children}
			</TooltipTrigger>
			<TooltipPopup side="top">{tooltip}</TooltipPopup>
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
