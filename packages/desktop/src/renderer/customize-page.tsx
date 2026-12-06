import { useEffect, useMemo, useRef, useState } from 'react'
import { skillsDisabledValue } from '../shared/config-lists-values.js'
import type { DesktopApi } from '../shared/protocol.js'
import {
	type ComposerPlugin,
	type PluginInventoryProps,
	usePluginInventory,
} from './composer-plugins.js'
import { stateFor } from './config-settings-model.js'
import { ConfirmRemovalDialog } from './confirm-removal-dialog.js'
import { removeBody, removeTitle } from './customize-actions-model.js'
import {
	AddConnectorDialog,
	ChangeSkillDialog,
	CreateSkillDialog,
	UploadSkillPage,
} from './customize-actions.js'
import { type SkillRowModel, connectorRows, withSwitchLocks } from './customize-model.js'
import { EmptyState, type MenuEntry } from './customize-parts.js'
import {
	AddMarketplaceDialog,
	InstallSheet,
	MarketplacesList,
	RemoveMarketplaceDialog,
	RemovePluginDialog,
	UpdateSheet,
	UploadPluginPage,
} from './customize-plugin-parts.js'
import {
	TURN_OFF_BODY,
	installedFrom,
	turnOffTitle,
	updateWords,
} from './customize-plugins-model.js'
import {
	PluginDetail,
	type PluginDetailTab,
	type PluginRowActions,
	pluginEntries,
} from './customize-plugins.js'
import { SkillContents, SkillDetail, type SkillDetailTab, menuFor } from './customize-skills.js'
import { ADD_EXTENSION_EVENT, selectExtension, useExtensionsSnapshot } from './extensions-store.js'
import {
	FolderPlusIcon,
	MonitorIcon,
	PencilIcon,
	PlusIcon,
	PuzzleIcon,
	RefreshIcon,
	UploadIcon,
} from './icons.js'
import { notify } from './notify.js'
import { plainErrorText } from './plain-error.js'
import { NEW_PLUGIN_EVENT, PLUGINS_CHANGED_EVENT } from './plugin-create.js'
import {
	PluginCard,
	PluginItem,
	PluginsPageHead,
	PluginsSection,
	PluginsToolbar,
	iconOfRow,
	offerSource,
} from './plugins-list.js'
import {
	KIND_LABEL,
	PAGE_SECTION_TITLES,
	type PageSectionId,
	type PluginBadge,
	type PluginFilter,
	type PluginRow,
	filterRows,
	limited,
	offerCards,
	pageSections,
	splitActive,
	toRows,
} from './plugins-view-model.js'
import { SKILLS_CHANGED_EVENT } from './skill-create.js'
import { Button } from './ui/button.js'
import { useConfigSettings } from './use-config-settings.js'
import { useCustomizeSkills, useSkillFiles } from './use-customize-skills.js'
import { useMarketplaces } from './use-marketplaces.js'
import { useMcpServers } from './use-mcp-servers.js'
import { usePluginActions } from './use-plugin-actions.js'
import { useUserMcpServers } from './use-user-mcp-servers.js'
import './customize-page.css'

export interface CustomizePageProps extends PluginInventoryProps {
	api: DesktopApi
	/** The open project, when it is trusted and ready; skills and servers are read for it. */
	projectId?: string
	/**
	 * `page` is the full Plugins page: what you have, what your marketplaces offer, and what is
	 * built in. `settings` is the compact list inside Settings, Plugins: what is on and what is off.
	 */
	mode?: 'page' | 'settings'
	filter: PluginFilter
	onFilterChange: (filter: PluginFilter) => void
	onLoadPlugins: () => void
	onChooseSpace: () => void
	onCreateSkill: () => void
	onTryInChat: (name: string) => void
	/** Opens the connector's settings, on the named one when there is one. */
	onOpenConnector: (name?: string) => void
	onAddConnector: () => void
	/** Opens the screen of a program added from a file; where the list is the page, Settings shows it. */
	onOpenExtension?: () => void
	/** Settings only: the link under the list that shows the full page. */
	onBrowse?: () => void
	/** Given only where Record your screen is offered; the Add menu then lists it. */
	onRecordScreen?: () => void
}

const DAY_TICK = 60_000

/**
 * The one Plugins page: plugins, your own skills, connectors and programs added from a file as one
 * list with chips, a menu on each row and a detail for each. The same component draws Settings,
 * Plugins in its compact mode, so the two cannot disagree.
 */
export function CustomizePage({
	api,
	projectId,
	mode = 'page',
	filter,
	onFilterChange,
	onLoadPlugins,
	onChooseSpace,
	onCreateSkill,
	onTryInChat,
	onOpenConnector,
	onAddConnector,
	onOpenExtension,
	onBrowse,
	onRecordScreen,
	...plugins
}: CustomizePageProps) {
	const settingsMode = mode === 'settings'
	const [query, setQuery] = useState('')
	const [badge, setBadge] = useState<PluginBadge>()
	const [expanded, setExpanded] = useState<PageSectionId>()
	const [skillName, setSkillName] = useState<string>()
	const [skillTab, setSkillTab] = useState<SkillDetailTab>('overview')
	const [pluginKey, setPluginKey] = useState<string>()
	const [pluginTab, setPluginTab] = useState<PluginDetailTab>('overview')
	const [now, setNow] = useState(() => Date.now())
	useEffect(() => {
		const timer = window.setInterval(() => setNow(Date.now()), DAY_TICK)
		return () => window.clearInterval(timer)
	}, [])
	const root = useRef<HTMLElement>(null)
	const [upload, setUpload] = useState(false)
	const [uploadPlugin, setUploadPlugin] = useState(false)
	// A skill just made is selected once the list has read it.
	const [pendingSelect, setPendingSelect] = useState<string>()
	const [dialog, setDialog] = useState<
		| 'create'
		| 'connector'
		| 'marketplace'
		| { remove: SkillRowModel }
		| { change: { name: string; tier: 'user' | 'project'; action: 'edit' | 'copy' } }
		| { removePlugin: ComposerPlugin }
		| { removeMarketplace: string }
		| { turnOff: ComposerPlugin }
		| { install: { id: string; name: string } }
		| { update: true }
	>()
	// The button that opened a dialog gets the focus back when it closes.
	const opener = useRef<HTMLElement | null>(null)
	const openDialog = (next: NonNullable<typeof dialog>) => {
		// A menu entry goes away when chosen: the button that opened the menu is what gets the focus back.
		const active = document.activeElement
		opener.current =
			active instanceof HTMLElement && active.getAttribute('role') !== 'menuitem'
				? active
				: document.querySelector<HTMLElement>('[aria-haspopup="menu"][aria-expanded="true"]')
		setDialog(next)
	}
	const returnFocus = () => opener.current
	// Another chip is another view: a section opened in full belongs to the one it was opened on.
	const changeFilter = (next: PluginFilter) => {
		setExpanded(undefined)
		onFilterChange(next)
	}

	// Skills
	const config = useConfigSettings(api, true, projectId)
	const disabledValue = config.view ? stateFor(config.view, 'skills.disabled')?.value : undefined
	const skills = useCustomizeSkills(api, projectId, disabledValue, true)
	const rows = useMemo(
		() => (skills.rows ? withSwitchLocks(skills.rows, disabledValue) : undefined),
		[skills.rows, disabledValue],
	)
	const skill = skillName ? rows?.find((row) => row.name === skillName) : undefined
	const toggleSkill = async (row: SkillRowModel, on: boolean) => {
		await config.change('skills.disabled', skillsDisabledValue(disabledValue, row.name, on))
		skills.reload()
	}
	const files = useSkillFiles(
		api,
		skill?.name ?? '',
		projectId,
		skill !== undefined && skillTab === 'contents' && !skill.basic,
	)
	useEffect(() => {
		if (pendingSelect && rows?.some((row) => row.name === pendingSelect)) {
			setSkillTab('overview')
			setSkillName(pendingSelect)
			setPendingSelect(undefined)
		} else if (skillName && rows && !skill) setSkillName(undefined)
	}, [skillName, rows, skill, pendingSelect])

	// Plugins
	const inventory = usePluginInventory(plugins)
	const { view, loading, disabled, scope } = plugins
	const loaded = useRef<string | undefined>(undefined)
	useEffect(() => {
		if (disabled) {
			loaded.current = undefined
			return
		}
		if (loaded.current !== scope) {
			loaded.current = scope
			onLoadPlugins()
		}
	}, [scope, disabled, onLoadPlugins])
	// The marketplaces and what an installed plugin can be asked to do come from the engine; an older one has neither.
	const markets = useMarketplaces(api, projectId, true, !settingsMode)
	const pluginActions = usePluginActions(api, projectId, {
		view,
		change: inventory.change,
		canChange: inventory.canChange,
	})
	const canManagePlugins = markets.view !== undefined
	const marketCount = markets.view?.marketplaces.length ?? 0
	useEffect(() => {
		const again = () => {
			if (!disabled) onLoadPlugins()
		}
		window.addEventListener(PLUGINS_CHANGED_EVENT, again)
		return () => window.removeEventListener(PLUGINS_CHANGED_EVENT, again)
	}, [disabled, onLoadPlugins])
	const turnPlugin = (entry: ComposerPlugin, on: boolean) => {
		if (on)
			void pluginActions
				.setSaved(entry, true)
				.catch((failure) => notify(plainErrorText(failure, 'change the plugin'), { tone: 'error' }))
		else openDialog({ turnOff: entry })
	}
	const rowActions: PluginRowActions | undefined = canManagePlugins
		? {
				actions: pluginActions,
				onToggle: turnPlugin,
				onRemove: (entry) => openDialog({ removePlugin: entry }),
			}
		: undefined
	const plugin = pluginKey
		? view?.plugins.find((entry) => `${entry.scope}:${entry.name}` === pluginKey)
		: undefined
	useEffect(() => {
		if (pluginKey && view && !loading && !plugin) setPluginKey(undefined)
	}, [pluginKey, view, loading, plugin])

	// Connectors and programs added from a file
	const servers = useMcpServers(api, projectId)
	const own = useUserMcpServers(api, servers.reload)
	const connectors = useMemo(
		() => connectorRows(servers.view, own?.view?.servers),
		[servers.view, own?.view?.servers],
	)
	const extensions = useExtensionsSnapshot()

	// An engine that cannot stage or make skills hides the entries it cannot serve.
	const canManage = Boolean(rows) && !skills.basic && skills.canManage && Boolean(api.stageSkills)
	const changeSkill = api.changeSkill
	const onChangeSkill =
		skills.canChange && changeSkill
			? (row: SkillRowModel, action: 'edit' | 'copy') => {
					if (row.tier === 'user' || row.tier === 'project')
						openDialog({ change: { action, name: row.name, tier: row.tier } })
				}
			: undefined

	// The one list every part of this page is drawn from.
	const updates = useMemo(
		() =>
			new Set(
				Object.entries(pluginActions.states)
					.filter(([, state]) => state?.kind === 'available')
					.map(([id]) => id),
			),
		[pluginActions.states],
	)
	const updateText = useMemo(() => {
		const words = new Map<string, string>()
		for (const [id, state] of Object.entries(pluginActions.states)) {
			const text = updateWords(state)
			if (text) words.set(id, text)
		}
		return words
	}, [pluginActions.states])
	const allRows = useMemo(
		() =>
			toRows({
				plugins: disabled ? [] : (view?.plugins ?? []),
				live: view?.live ?? false,
				updates,
				updateText,
				skills: rows,
				connectors,
				extensions: extensions.supported === false ? [] : extensions.rows,
			}),
		[disabled, view, updates, updateText, rows, connectors, extensions.rows, extensions.supported],
	)
	const shown = filterRows(allRows, { filter, query, badge })
	const searching = query.trim() !== '' || badge !== undefined

	const openExtensionById = (id: string) => {
		selectExtension(id)
		onOpenExtension?.()
	}
	const openRow = (row: PluginRow) => {
		const name = row.key.slice(row.key.indexOf(':') + 1)
		if (row.kind === 'plugin') {
			inventory.clearError()
			setPluginTab('overview')
			setPluginKey(name)
		} else if (row.kind === 'skill') {
			setSkillTab('overview')
			setSkillName(name)
		} else if (row.kind === 'connector') onOpenConnector(name)
		else {
			selectExtension(name)
			onOpenExtension?.()
		}
	}
	const menuOf = (row: PluginRow): MenuEntry[] => {
		const name = row.key.slice(row.key.indexOf(':') + 1)
		const details: MenuEntry = { label: 'Details', onSelect: () => openRow(row) }
		if (row.kind === 'plugin') {
			const entry = view?.plugins.find((item) => `${item.scope}:${item.name}` === name)
			return entry && view
				? pluginEntries(entry, view, inventory, rowActions, () => openRow(row))
				: [details]
		}
		if (row.kind === 'skill') {
			const entry = rows?.find((item) => item.name === name)
			// The same menu a skill has always had: switch, Edit, Copy, Remove; a built-in one has none.
			return entry
				? menuFor(
						entry,
						(on) => void toggleSkill(entry, on),
						canManage ? (target) => openDialog({ remove: target }) : undefined,
						onChangeSkill,
					)
				: []
		}
		if (row.kind === 'connector') {
			const entry = connectors.find((item) => item.name === name)
			return [
				...(entry?.status.kind === 'approve' && !servers.approving
					? [{ label: 'Approve', onSelect: () => void servers.approve() }]
					: []),
				details,
			]
		}
		if (row.kind === 'extension') {
			// Turning an extension on goes through its notice, so the menu opens the screen that shows it.
			return [
				details,
				...(row.enabled ? [] : [{ label: 'Review and turn on', onSelect: () => openRow(row) }]),
			]
		}
		return [details]
	}

	const addEntries: MenuEntry[] = [
		...(canManagePlugins
			? [
					{
						label: 'Add marketplace',
						icon: FolderPlusIcon,
						onSelect: () => openDialog('marketplace'),
					},
					{ label: 'Upload plugin', icon: UploadIcon, onSelect: () => setUploadPlugin(true) },
				]
			: []),
		{
			label: 'Create plugin with Namzu',
			icon: PlusIcon,
			onSelect: () => window.dispatchEvent(new Event(NEW_PLUGIN_EVENT)),
		},
		...(canManage
			? [
					{ label: 'Upload skill', icon: UploadIcon, onSelect: () => setUpload(true) },
					{ label: 'Create a skill', icon: PencilIcon, onSelect: () => openDialog('create') },
				]
			: []),
		{ label: 'Create skill with Namzu', icon: PlusIcon, onSelect: onCreateSkill },
		...(onRecordScreen
			? [{ label: 'Record your screen', icon: MonitorIcon, onSelect: onRecordScreen }]
			: []),
		{
			label: 'Add custom connector',
			icon: PlusIcon,
			onSelect: () => (own && !settingsMode ? openDialog('connector') : onAddConnector()),
		},
		...(settingsMode && api.extensionsAddFromFile
			? [
					{
						label: 'Add an extension from a file',
						icon: PuzzleIcon,
						onSelect: () => window.dispatchEvent(new Event(ADD_EXTENSION_EVENT)),
					},
				]
			: []),
	]
	// The ⋯ at the end of the title line: reading the list again, and the marketplaces' own way in.
	const headEntries: MenuEntry[] = [
		{ label: 'Refresh', icon: RefreshIcon, onSelect: onLoadPlugins },
		...(canManagePlugins
			? [
					{
						label: 'Add marketplace',
						icon: FolderPlusIcon,
						onSelect: () => openDialog('marketplace'),
					},
				]
			: []),
	]
	const removeSkill = async (row: SkillRowModel) => {
		if (!api.removeSkill || (row.tier !== 'user' && row.tier !== 'project')) return
		const answer = await api.removeSkill(row.name, row.tier, projectId)
		if (!answer) throw new Error('Update Namzu to remove skills from here.')
		if (answer.outcome !== 'removed') throw new Error(answer.error ?? 'The skill was not removed.')
		notify(`Removed ${row.name}. A copy is kept in Namzu's backups.`, { tone: 'success' })
		setSkillName(undefined)
		skills.reload()
	}

	const detail = (() => {
		if (skill)
			return (
				<SkillDetail
					skill={skill}
					now={now}
					tab={skillTab}
					onTab={setSkillTab}
					onBack={() => setSkillName(undefined)}
					onToggle={(on) => void toggleSkill(skill, on)}
					onTry={() => onTryInChat(skill.name)}
					onRemove={canManage ? (row) => openDialog({ remove: row }) : undefined}
					onChange={onChangeSkill}
					switchDisabled={
						skill.plugin
							? `Follows the ${skill.plugin} plugin; turn the plugin off or on.`
							: undefined
					}
					contents={
						skill.basic ? undefined : (
							<SkillContents
								api={api}
								name={skill.name}
								projectId={projectId}
								files={files.files}
								error={files.error}
							/>
						)
					}
				/>
			)
		if (plugin && view)
			return (
				<PluginDetail
					plugin={plugin}
					view={view}
					inventory={inventory}
					now={now}
					tab={pluginTab}
					onTab={setPluginTab}
					onBack={() => setPluginKey(undefined)}
					row={rowActions}
				/>
			)
		return undefined
	})()

	const dialogs = (
		<>
			{dialog === 'create' && (
				<CreateSkillDialog
					api={api}
					projectId={projectId}
					returnFocus={returnFocus}
					onClose={() => setDialog(undefined)}
					onCreated={(name) => {
						setDialog(undefined)
						setPendingSelect(name)
						skills.reload()
					}}
				/>
			)}
			{typeof dialog === 'object' && 'change' in dialog && changeSkill && (
				<ChangeSkillDialog
					key={`${projectId ?? ''}:${dialog.change.tier}:${dialog.change.name}:${dialog.change.action}`}
					target={dialog.change}
					changeSkill={changeSkill}
					projectId={projectId}
					returnFocus={returnFocus}
					onClose={() => setDialog(undefined)}
					onSaved={(name) => {
						setDialog(undefined)
						setSkillTab('overview')
						setPendingSelect(name)
						window.dispatchEvent(new Event(SKILLS_CHANGED_EVENT))
					}}
				/>
			)}
			{dialog === 'connector' && own && (
				<AddConnectorDialog
					returnFocus={returnFocus}
					onClose={() => setDialog(undefined)}
					save={(change) => own.save(change)}
					onSaved={(name) => {
						setDialog(undefined)
						notify(`Added ${name}. It loads in new conversations.`, { tone: 'success' })
					}}
				/>
			)}
			{dialog === 'marketplace' && (
				<AddMarketplaceDialog
					api={api}
					projectId={projectId}
					returnFocus={returnFocus}
					onClose={() => setDialog(undefined)}
					onAdded={() => {
						setDialog(undefined)
					}}
				/>
			)}
			{typeof dialog === 'object' && 'removePlugin' in dialog && (
				<RemovePluginDialog
					name={dialog.removePlugin.name}
					carries={(dialog.removePlugin.extensions ?? []).map((item) => item.name)}
					returnFocus={returnFocus}
					onClose={() => setDialog(undefined)}
					onRemove={(deleteData, deleteExtensionData) => {
						const target = dialog.removePlugin
						return pluginActions
							.remove(target, deleteData, deleteExtensionData)
							.then(() => setPluginKey(undefined))
					}}
				/>
			)}
			{typeof dialog === 'object' && 'removeMarketplace' in dialog && (
				<RemoveMarketplaceDialog
					name={dialog.removeMarketplace}
					installed={installedFrom(view?.plugins ?? [], dialog.removeMarketplace)}
					returnFocus={returnFocus}
					onClose={() => setDialog(undefined)}
					onRemove={() =>
						pluginActions.removeMarket((dialog as { removeMarketplace: string }).removeMarketplace)
					}
				/>
			)}
			{typeof dialog === 'object' && 'turnOff' in dialog && (
				<ConfirmRemovalDialog
					title={turnOffTitle(dialog.turnOff.name)}
					description={TURN_OFF_BODY}
					actionLabel="Turn off"
					pendingLabel="Turning off…"
					tone="default"
					returnFocus={returnFocus}
					onConfirm={() =>
						pluginActions.setSaved((dialog as { turnOff: ComposerPlugin }).turnOff, false)
					}
					onClose={() => setDialog(undefined)}
				/>
			)}
			{typeof dialog === 'object' && 'install' in dialog && (
				<InstallSheet
					api={api}
					plugin={dialog.install}
					projectId={projectId}
					returnFocus={returnFocus}
					onClose={() => setDialog(undefined)}
					onInstalled={() => setDialog(undefined)}
				/>
			)}
			{pluginActions.pendingUpdate && (
				<UpdateSheet
					api={api}
					update={pluginActions.pendingUpdate.update}
					name={pluginActions.pendingUpdate.plugin.name}
					projectId={projectId}
					returnFocus={returnFocus}
					onClose={pluginActions.clearPendingUpdate}
					onUpdated={(message) => {
						pluginActions.clearPendingUpdate()
						notify(message, { tone: 'success' })
						window.dispatchEvent(new Event(PLUGINS_CHANGED_EVENT))
					}}
				/>
			)}
			{typeof dialog === 'object' && 'remove' in dialog && (
				<ConfirmRemovalDialog
					title={removeTitle}
					description={removeBody(dialog.remove.name)}
					actionLabel="Remove"
					returnFocus={returnFocus}
					onConfirm={async () => {
						try {
							await removeSkill(dialog.remove)
						} catch (failure) {
							throw new Error(plainErrorText(failure, 'remove the skill'))
						}
					}}
					onClose={() => setDialog(undefined)}
				/>
			)}
		</>
	)

	const updateRow = (row: PluginRow) => {
		const name = row.key.slice(row.key.indexOf(':') + 1)
		const entry = view?.plugins.find((item) => `${item.scope}:${item.name}` === name)
		if (entry && rowActions) void rowActions.actions.update(entry)
	}
	const item = (row: PluginRow) => (
		<PluginItem
			key={row.key}
			row={row}
			onOpen={openRow}
			showKind={filter === 'all'}
			onOpenIncluded={openExtensionById}
			menu={menuOf(row)}
			onUpdate={row.kind === 'plugin' && rowActions ? updateRow : undefined}
		/>
	)
	const card = (row: PluginRow) => (
		<PluginCard
			key={row.key}
			name={row.name}
			description={row.description}
			source={`${row.origin === 'Built in' ? 'Built in · ' : ''}${KIND_LABEL[row.kind]}${row.origin !== 'Built in' ? ` · ${row.origin}` : ''}`}
			icon={iconOfRow(row)}
			onClick={() => openRow(row)}
		/>
	)

	const notes = (
		<>
			{/* The engine's note about an empty list is stale once a plugin is drawn. */}
			{view?.notice && view.plugins.length === 0 && <p className="customize-note">{view.notice}</p>}
			{disabled && (
				<p className="customize-note">Open a trusted project to see its installed plugins.</p>
			)}
			{view && !view.live && !view.notice && !disabled && (
				<p className="customize-note">Open a conversation to enable or disable plugins.</p>
			)}
			{view?.live && !view.canChange && (
				<p className="customize-note">Finish the active work before changing plugins.</p>
			)}
			{inventory.error && (
				<p className="customize-error" role="alert">
					{inventory.error}
				</p>
			)}
			{skills.error && !rows && <p className="customize-error">{skills.error}</p>}
			{servers.error && <p className="customize-error">{servers.error}</p>}
		</>
	)

	const empty = (
		<EmptyState
			action={
				disabled ? (
					<Button variant="outline" size="sm" onClick={onChooseSpace}>
						Choose a space
					</Button>
				) : (
					<div className="customize-empty-actions">
						{canManagePlugins && (
							<Button variant="outline" size="sm" onClick={() => openDialog('marketplace')}>
								Add marketplace
							</Button>
						)}
						{canManagePlugins && (
							<Button variant="outline" size="sm" onClick={() => setUploadPlugin(true)}>
								Upload plugin
							</Button>
						)}
					</div>
				)
			}
		>
			{searching
				? 'No plugins match your filters.'
				: filter === 'extensions'
					? 'No extensions yet. An extension is a signed program you add from a file or a plugin.'
					: 'Add your first plugins.'}
		</EmptyState>
	)

	const settingsBody = (() => {
		const { active, inactive } = splitActive(shown.filter((row) => row.badge !== 'built-in'))
		const builtIn = shown.filter((row) => row.badge === 'built-in')
		return (
			<>
				{active.length > 0 && (
					<PluginsSection id="active" title="Active" count={active.length}>
						<ul className="plugins-list">{active.map(item)}</ul>
					</PluginsSection>
				)}
				{inactive.length > 0 && (
					<PluginsSection id="inactive" title="Not active" count={inactive.length}>
						<ul className="plugins-list">{inactive.map(item)}</ul>
					</PluginsSection>
				)}
				{builtIn.length > 0 && (
					<details className="plugins-built-in">
						<summary>Built in · {builtIn.length}</summary>
						<ul className="plugins-list">{builtIn.map(item)}</ul>
					</details>
				)}
				{active.length + inactive.length + builtIn.length === 0 && empty}
				{onBrowse && (
					<button type="button" className="plugins-browse" onClick={onBrowse}>
						Browse plugins
					</button>
				)}
			</>
		)
	})()

	const pageBody = (() => {
		const sections = pageSections(shown)
		const offers = offerCards(markets.available, query, filter)
		const mostUsed = sections.mostUsed
		const offerGrid = (all: boolean) => (
			<ul className="plugins-grid">
				{limited(offers, all).map((offer) => (
					<PluginCard
						key={offer.key}
						letter
						name={offer.plugin.name}
						description={offer.plugin.description ?? ''}
						source={offerSource(offer)}
						onClick={() =>
							offer.plugin.installable &&
							openDialog({ install: { id: offer.plugin.id, name: offer.plugin.name } })
						}
					/>
				))}
			</ul>
		)
		const yoursList = (all: boolean) => (
			<ul className="plugins-list">{limited(sections.yours, all).map(item)}</ul>
		)
		const usedGrid = (all: boolean) => (
			<ul className="plugins-grid">{limited(mostUsed.rows, all).map(card)}</ul>
		)
		const show = (id: PageSectionId) => () => setExpanded(id)
		if (expanded) {
			const body =
				expanded === 'yours' ? (
					yoursList(true)
				) : expanded === 'marketplaces' ? (
					offerGrid(true)
				) : expanded === 'built-in' && mostUsed.id === 'most-used' ? (
					<ul className="plugins-grid">{sections.builtIn.map(card)}</ul>
				) : (
					usedGrid(true)
				)
			return (
				<>
					<button
						type="button"
						className="customize-back plugins-back"
						onClick={() => setExpanded(undefined)}
					>
						<span aria-hidden="true">←</span>
						Back to plugins
					</button>
					<PluginsSection id={expanded} title={PAGE_SECTION_TITLES[expanded]} count={0}>
						{body}
					</PluginsSection>
				</>
			)
		}
		return (
			<>
				<PluginsSection
					id="yours"
					title={PAGE_SECTION_TITLES.yours}
					count={sections.yours.length}
					onShowAll={sections.yours.length > 6 ? show('yours') : undefined}
				>
					{sections.yours.length > 0 ? yoursList(false) : empty}
				</PluginsSection>
				<PluginsSection
					id="marketplaces"
					title={PAGE_SECTION_TITLES.marketplaces}
					count={offers.length}
					onShowAll={offers.length > 6 ? show('marketplaces') : undefined}
				>
					{offers.length > 0 ? (
						offerGrid(false)
					) : marketCount === 0 && canManagePlugins ? (
						<EmptyState
							action={
								<Button variant="outline" size="sm" onClick={() => openDialog('marketplace')}>
									Add marketplace
								</Button>
							}
						>
							Add a marketplace to find plugins.
						</EmptyState>
					) : (
						<p className="customize-muted">
							{searching
								? 'No plugins in your marketplaces match.'
								: 'Nothing new in your marketplaces.'}
						</p>
					)}
				</PluginsSection>
				{mostUsed.rows.length > 0 && (
					<PluginsSection
						id={mostUsed.id}
						title={PAGE_SECTION_TITLES[mostUsed.id]}
						count={mostUsed.rows.length}
						onShowAll={mostUsed.rows.length > 6 ? show(mostUsed.id) : undefined}
					>
						{usedGrid(false)}
					</PluginsSection>
				)}
				{sections.builtIn.length > 0 && (
					<PluginsSection
						id="built-in"
						title={PAGE_SECTION_TITLES['built-in']}
						count={sections.builtIn.length}
						onShowAll={sections.builtIn.length > 6 ? show('built-in') : undefined}
					>
						<ul className="plugins-grid">{limited(sections.builtIn, false).map(card)}</ul>
					</PluginsSection>
				)}
				{markets.view && marketCount > 0 && !searching && (
					<MarketplacesList
						view={markets.view}
						now={now}
						updating={pluginActions.updatingMarket}
						onUpdate={(name) => void pluginActions.updateMarket(name)}
						onRemove={(name) => openDialog({ removeMarketplace: name })}
					/>
				)}
			</>
		)
	})()

	return (
		<section
			ref={root}
			id="customize-content"
			className="customize-page plugins-page"
			data-mode={mode}
			aria-label="Plugins"
			tabIndex={-1}
		>
			<div className="customize-content">
				{upload ? (
					<UploadSkillPage
						api={api}
						projectId={projectId}
						onBack={() => setUpload(false)}
						onDone={() => {
							setUpload(false)
							skills.reload()
						}}
					/>
				) : uploadPlugin ? (
					<UploadPluginPage
						api={api}
						projectId={projectId}
						onBack={() => setUploadPlugin(false)}
						onDone={() => setUploadPlugin(false)}
					/>
				) : (
					(detail ?? (
						<>
							{!settingsMode && <PluginsPageHead title="Plugins" menu={headEntries} />}
							<PluginsToolbar
								query={query}
								onQuery={setQuery}
								filter={filter}
								onFilter={changeFilter}
								badge={badge}
								onBadge={setBadge}
								add={{ items: addEntries }}
								placeholder={settingsMode ? 'Filter your plugins' : 'Search'}
								searchLabel="Search plugins"
							/>
							{notes}
							{!rows && !skills.error && <p className="customize-muted">Reading the plugins…</p>}
							{(rows || skills.error) && (settingsMode ? settingsBody : pageBody)}
						</>
					))
				)}
			</div>
			{dialogs}
		</section>
	)
}
