import { useEffect, useMemo, useRef, useState } from 'react'
import { skillsDisabledValue } from '../shared/config-lists-values.js'
import type { DesktopApi, McpServerView } from '../shared/protocol.js'
import {
	type ComposerPlugin,
	type PluginInventoryProps,
	usePluginInventory,
} from './composer-plugins.js'
import { stateFor } from './config-settings-model.js'
import { ConfirmRemovalDialog } from './confirm-removal-dialog.js'
import { removeBody, removeTitle } from './customize-actions-model.js'
import {
	AddConnectorForm,
	ChangeSkillDialog,
	CreateSkillDialog,
	UploadSkillPage,
} from './customize-actions.js'
import { ConnectorDetail } from './customize-connector.js'
import {
	type SkillRowModel,
	addedConnectorNotice,
	connectorRows,
	shownServers,
	withSwitchLocks,
} from './customize-model.js'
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
import { installedFrom, updateWords } from './customize-plugins-model.js'
import {
	PluginDetail,
	type PluginDetailTab,
	type PluginRowActions,
	pluginEntries,
} from './customize-plugins.js'
import { SkillContents, SkillDetail, type SkillDetailTab, menuFor } from './customize-skills.js'
import {
	openExtensionsPage,
	requestAddExtension,
	selectExtension,
	useExtensionsSnapshot,
} from './extensions-store.js'
import {
	FolderPlusIcon,
	MonitorIcon,
	PencilIcon,
	PlusIcon,
	RefreshIcon,
	SettingsIcon,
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
	type AddedItem,
	PAGE_SECTION_TITLES,
	type PageSectionId,
	type PluginBadge,
	type PluginFilter,
	type PluginRow,
	YOURS_TITLE,
	emptyWords,
	filterRows,
	kindWord,
	limited,
	offerCards,
	pageSections,
	toRows,
} from './plugins-view-model.js'
import { SKILLS_CHANGED_EVENT } from './skill-create.js'
import { Button } from './ui/button.js'
import { useConfigSettings } from './use-config-settings.js'
import { useCustomizeSkills, useSkillFiles } from './use-customize-skills.js'
import { useMarketplaces } from './use-marketplaces.js'
import { useMcpServers } from './use-mcp-servers.js'
import { usePluginActions } from './use-plugin-actions.js'
import { useToolServerSignIn } from './use-tool-server-sign-in.js'
import { useUserMcpServers } from './use-user-mcp-servers.js'
import './customize-page.css'

export interface CustomizePageProps extends PluginInventoryProps {
	api: DesktopApi
	/** The open project, when it is trusted and ready; skills and servers are read for it. */
	projectId?: string
	/** In a worktree conversation, its folder: the connectors are read and switched there. */
	connectorsOf?: string
	filter: PluginFilter
	onFilterChange: (filter: PluginFilter) => void
	onLoadPlugins: () => void
	/** A reply of the open conversation is under way. */
	working?: boolean
	/** Its background jobs still running; absent while that is not known. */
	backgroundJobs?: number
	onChooseSpace: () => void
	onCreateSkill: () => void
	/** `description` tells a skill from another of the same name; a plugin's name already does. */
	onTryInChat: (name: string, description?: string) => void
	/** A connector to show on arrival: the composer's menu and the line over it lead here. */
	connectorFocus?: string
	onConnectorFocused?: () => void
	/** A plugin or skill to show on arrival: a settings search leads here. */
	itemFocus?: AddedItem
	onItemFocused?: () => void
	/** Opens the screen of a program added from a file; where the list is the page, Settings shows it. */
	onOpenExtension?: () => void
	/** Given only where Record your screen is offered; the Add menu then lists it. */
	onRecordScreen?: () => void
	/** Opens Settings, Plugins: hooks and the settings plugins and extensions run under. */
	onOpenSettings?: () => void
}

const DAY_TICK = 60_000

/**
 * The one Plugins page: plugins, your own skills, connectors and programs added from a file as one
 * list with chips, a menu on each row and a detail for each. Settings' Plugins entry opens this
 * page; the hooks and plugin settings are reached from its menu and from settings search.
 */
/**
 * Work that ends changes what may be switched: the list is read again, so the line about it goes.
 */
export function useReloadWhenWorkEnds(
	working: boolean | undefined,
	backgroundJobs: number | undefined,
	disabled: boolean | undefined,
	reload: () => void,
): void {
	const wasWorking = useRef(working)
	// The last count that was known: a read that failed in between says nothing either way.
	const jobsBefore = useRef(backgroundJobs)
	useEffect(() => {
		const ended = (wasWorking.current && !working) || (!!jobsBefore.current && backgroundJobs === 0)
		wasWorking.current = working
		if (backgroundJobs !== undefined) jobsBefore.current = backgroundJobs
		if (ended && !disabled) reload()
	}, [working, backgroundJobs, disabled, reload])
}

export function CustomizePage({
	api,
	projectId,
	connectorsOf,
	filter,
	onFilterChange,
	onLoadPlugins,
	onChooseSpace,
	onCreateSkill,
	onTryInChat,
	connectorFocus,
	onConnectorFocused,
	itemFocus,
	onItemFocused,
	onOpenExtension,
	onRecordScreen,
	onOpenSettings,
	working,
	backgroundJobs,
	...plugins
}: CustomizePageProps) {
	const [query, setQuery] = useState('')
	const [badge, setBadge] = useState<PluginBadge>()
	const [expanded, setExpanded] = useState<PageSectionId>()
	const [skillName, setSkillName] = useState<string>()
	const [skillTab, setSkillTab] = useState<SkillDetailTab>('overview')
	const [connectorName, setConnectorName] = useState<string>()
	const [switching, setSwitching] = useState<{ name: string; on: boolean }>()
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
		| {
				change: {
					name: string
					tier: 'user' | 'project'
					action: 'edit' | 'copy'
				}
		  }
		| { removePlugin: ComposerPlugin }
		| { removeMarketplace: string }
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
	useReloadWhenWorkEnds(working, backgroundJobs, disabled, onLoadPlugins)
	// The marketplaces and what an installed plugin can be asked to do come from the engine; an older one has neither.
	const markets = useMarketplaces(api, projectId, true, true)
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
		void pluginActions
			.setSaved(entry, on)
			.catch((failure) => notify(plainErrorText(failure, 'change the plugin'), { tone: 'error' }))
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
	const connectorsProject = projectId ? (connectorsOf ?? projectId) : undefined
	const servers = useMcpServers(api, connectorsProject)
	const own = useUserMcpServers(api, servers.reload)
	const connectors = useMemo(() => {
		const rows = connectorRows(servers.view, own?.view?.servers)
		// With no project chosen there is nothing to read: none of them is connected.
		return disabled ? rows.map(({ unread, ...row }) => row) : rows
	}, [servers.view, own?.view?.servers, disabled])
	const extensions = useExtensionsSnapshot()
	const signingIn = useToolServerSignIn(servers.rowActions, () => void servers.reload?.())
	useEffect(() => {
		if (!connectorFocus) return
		setSkillName(undefined)
		setPluginKey(undefined)
		setUpload(false)
		setUploadPlugin(false)
		setConnectorName(connectorFocus)
		onConnectorFocused?.()
	}, [connectorFocus, onConnectorFocused])
	useEffect(() => {
		if (!itemFocus) return
		setConnectorName(undefined)
		setUpload(false)
		setUploadPlugin(false)
		if (itemFocus.kind === 'skill') {
			setPluginKey(undefined)
			setSkillTab('overview')
			setSkillName(itemFocus.key)
		} else {
			setSkillName(undefined)
			setPluginTab('overview')
			setPluginKey(itemFocus.key)
		}
		onItemFocused?.()
	}, [itemFocus, onItemFocused])
	const connector = connectorName
		? connectors.find((item) => item.name === connectorName)
		: undefined
	// A connector that was removed has no page any more.
	// Both lists have answered: the one asked for may be in the slower of them.
	const listed =
		Boolean(servers.view ?? own?.view) &&
		!servers.loading &&
		(!own || Boolean(own.view ?? own.error))
	useEffect(() => {
		if (connectorName && listed && !connector) setConnectorName(undefined)
	}, [connectorName, listed, connector])
	const addable = Boolean(own)
	const canSwitch = Boolean(
		api.setMcpServerEnabled &&
			(servers.view ? servers.view.switchSupported : own?.view?.switchSupported),
	)
	/** The server behind a row, as the switch needs it: where it is defined, and whether it has one. */
	const switchOf = (
		name: string,
	): { origin: McpServerView['origin']; on: boolean; own?: true } | undefined => {
		if (!canSwitch) return undefined
		const server = shownServers(servers.view).get(name)
		// One of the person's own that the project's list leaves out has its switch too.
		const mine = server ? undefined : own?.view?.servers.find((item) => item.name === name)
		if (server?.fixed || (!server && !mine)) return undefined
		return {
			origin: server?.origin ?? 'your-config',
			on: switching?.name === name ? switching.on : !(server ?? mine)?.off,
			// Also while the project's list is still being read: its row of this name may be a profile's.
			...(server ? {} : { own: true as const }),
		}
	}
	const switchConnector = (name: string, on: boolean) => {
		const target = switchOf(name)
		if (!target || !api.setMcpServerEnabled) return
		const server = shownServers(servers.view).get(name)
		const reach = (server ? server.everywhere : true) ? ' in every project' : ''
		const next = !on
			? 'Conversations stop using it at their next message.'
			: server?.state === 'waiting'
				? 'It starts once you approve it.'
				: !server && servers.view
					? 'This project doesn’t use it.'
					: 'Conversations use it from their next message.'
		setSwitching({ name, on })
		void api
			.setMcpServerEnabled(connectorsProject, name, target.origin, on, target.own)
			.then(() => {
				notify(`${name} is ${on ? 'on' : 'off'}${reach}. ${next}`, {
					tone: 'success',
				})
			})
			.catch((failure) =>
				notify(plainErrorText(failure, 'change the connector'), {
					tone: 'error',
				}),
			)
			.finally(async () => {
				// The switch holds what was asked until the lists that draw it have answered.
				await Promise.all([servers.reload?.(), own?.reload?.()])
				setSwitching(undefined)
			})
	}
	const testConnector = (name: string) => {
		void servers.rowActions
			?.run(name, 'test')
			.then((result) => {
				const checked = result?.tested ?? result?.servers.find((server) => server.name === name)
				const passed = checked?.state === 'connected'
				notify(
					passed
						? `${name}: the connection test passed.`
						: `${name}: ${checked?.reason ?? 'the server did not connect.'}`,
					{ tone: passed ? 'success' : 'error' },
				)
			})
			.catch((failure) =>
				notify(plainErrorText(failure, 'test the connector'), {
					tone: 'error',
				}),
			)
			.finally(() => servers.reload?.())
	}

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
		} else if (row.kind === 'connector') setConnectorName(name)
		else {
			selectExtension(name)
			onOpenExtension?.()
		}
	}
	const menuOf = (row: PluginRow): MenuEntry[] => {
		const name = row.key.slice(row.key.indexOf(':') + 1)
		const details: MenuEntry = {
			label: 'Details',
			onSelect: () => openRow(row),
		}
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
			const target = switchOf(name)
			const server = shownServers(servers.view).get(name)
			const testable = server && server.state !== 'waiting' && server.state !== 'needs-setup'
			// A switch that is not one project's says so before it is pressed.
			const reach = (server ? server.everywhere : true) ? ' in every project' : ''
			return [
				...(target
					? [
							{
								label: target.on ? `Turn off${reach}` : 'Turn on',
								disabled: switching !== undefined,
								onSelect: () => switchConnector(name, !target.on),
							},
						]
					: []),
				// The page shows what would run before anything is approved.
				...(entry?.status.kind === 'approve'
					? [{ label: 'Review and approve', onSelect: () => openRow(row) }]
					: []),
				...(servers.rowActions && testable
					? [{ label: 'Test', onSelect: () => testConnector(name) }]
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

	// What each kind can be added by: a chip's Add menu offers its own, and All offers them in turn.
	const addByKind: Record<Exclude<PluginFilter, 'all'>, MenuEntry[]> = {
		plugins: [
			...(canManagePlugins
				? [
						{
							label: 'Add marketplace',
							icon: FolderPlusIcon,
							onSelect: () => openDialog('marketplace'),
						},
						{
							label: 'Upload plugin',
							icon: UploadIcon,
							onSelect: () => setUploadPlugin(true),
						},
					]
				: []),
			{
				label: 'Create plugin with Namzu',
				icon: PlusIcon,
				onSelect: () => window.dispatchEvent(new Event(NEW_PLUGIN_EVENT)),
			},
		],
		skills: [
			...(canManage
				? [
						{
							label: 'Upload skill',
							icon: UploadIcon,
							onSelect: () => setUpload(true),
						},
						{
							label: 'Create a skill',
							icon: PencilIcon,
							onSelect: () => openDialog('create'),
						},
					]
				: []),
			{
				label: 'Create skill with Namzu',
				icon: PlusIcon,
				onSelect: onCreateSkill,
			},
			...(onRecordScreen
				? [
						{
							label: 'Record your screen',
							icon: MonitorIcon,
							onSelect: onRecordScreen,
						},
					]
				: []),
		],
		connectors: addable
			? [
					{
						label: 'Add connector',
						icon: PlusIcon,
						onSelect: () => {
							own?.clearError()
							openDialog('connector')
						},
					},
				]
			: [],
		// A signed `.nzx` (an extension or a brand pack): Settings, Plugins opens with the file dialog.
		extensions: api.extensionsAddFromFile
			? [
					{
						label: 'Add extension from file…',
						icon: UploadIcon,
						onSelect: () => {
							requestAddExtension('pick')
							openExtensionsPage()
						},
					},
				]
			: [],
	}
	const addEntries: MenuEntry[] =
		filter === 'all'
			? [
					...addByKind.plugins,
					...addByKind.skills,
					...addByKind.connectors,
					...addByKind.extensions,
				]
			: addByKind[filter]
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
		...(onOpenSettings
			? [
					{
						label: 'Plugin settings',
						icon: SettingsIcon,
						onSelect: onOpenSettings,
					},
				]
			: []),
	]
	const removeSkill = async (row: SkillRowModel) => {
		if (!api.removeSkill || (row.tier !== 'user' && row.tier !== 'project')) return
		const answer = await api.removeSkill(row.name, row.tier, projectId)
		if (!answer) throw new Error('Update Namzu to remove skills from here.')
		if (answer.outcome !== 'removed') throw new Error(answer.error ?? 'The skill was not removed.')
		notify(`Removed ${row.name}.`, { tone: 'success' })
		setSkillName(undefined)
		skills.reload()
	}

	const detail = (() => {
		if (connector) {
			const target = switchOf(connector.name)
			const server = shownServers(servers.view).get(connector.name)
			return (
				<ConnectorDetail
					connector={connector}
					servers={servers}
					own={own}
					on={target?.on ?? connector.status.kind !== 'off'}
					onSwitch={target ? (on) => switchConnector(connector.name, on) : undefined}
					switchDisabled={switching !== undefined}
					fixed={server?.fixed === true}
					everywhere={server ? server.everywhere === true : true}
					onBack={() => setConnectorName(undefined)}
				/>
			)
		}
		if (skill)
			return (
				<SkillDetail
					skill={skill}
					now={now}
					tab={skillTab}
					onTab={setSkillTab}
					onBack={() => setSkillName(undefined)}
					onToggle={(on) => void toggleSkill(skill, on)}
					onTry={() => onTryInChat(skill.name, skill.plugin ? undefined : skill.description)}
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
					connectors={connectors.filter((item) => item.plugin === plugin.name)}
					onOpenConnector={(name) => {
						setPluginKey(undefined)
						setConnectorName(name)
					}}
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
				<AddConnectorForm
					returnFocus={returnFocus}
					onClose={() => {
						own.dismiss()
						own.clearError()
						setDialog(undefined)
					}}
					save={own.save}
					confirmation={own.confirmation}
					confirm={own.confirm}
					dismiss={own.dismiss}
					saveError={own.error}
					busy={own.busy}
					file={own.view?.file}
					onChanged={own.clearError}
					onSaved={(name) => {
						setDialog(undefined)
						// A project with its own connector table does not use the person's: said as it is.
						void Promise.resolve(servers.reload?.()).then((read) => {
							notify(addedConnectorNotice(name, read as typeof servers.view), {
								tone: 'success',
							})
						})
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
	// The row whose Connect was pressed. The button leaves with the sign-in, and the focus it had
	// stays with the row; a row that leaves too (a plugin's connector) leaves it on the page.
	const connecting = useRef<string | undefined>(undefined)
	useEffect(() => {
		const key = connecting.current
		if (!key || !signingIn.signedIn || allRows.some((row) => row.key === key && row.signIn)) return
		connecting.current = undefined
		if (document.activeElement !== document.body) return
		const row = [...(root.current?.querySelectorAll<HTMLElement>('[data-row]') ?? [])].find(
			(item) => item.dataset.row === key,
		)
		;(row?.querySelector<HTMLElement>('.plugins-item-main') ?? root.current)?.focus()
	}, [allRows, signingIn.signedIn])
	// A connector that wants a sign-in is connected from its row; its page has the same button.
	const connectOf = (row: PluginRow) => {
		if (!servers.rowActions || row.kind !== 'connector') return undefined
		const name = row.key.slice(row.key.indexOf(':') + 1)
		// A sign-in under way can always be taken back, whatever the row says by then.
		if (signingIn.waitingFor !== name && !row.signIn) return undefined
		return signingIn.waitingFor === name
			? {
					label: 'Cancel sign-in' as const,
					disabled: signingIn.busy,
					onClick: () => void signingIn.cancel(),
				}
			: {
					label: 'Connect' as const,
					disabled: signingIn.busy || signingIn.waitingFor !== undefined,
					onClick: () => {
						connecting.current = row.key
						void signingIn.start(name)
					},
				}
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
			connect={connectOf(row)}
		/>
	)
	const card = (row: PluginRow) => (
		<PluginCard
			key={row.key}
			name={row.name}
			description={row.description}
			source={`${row.origin === 'Built in' ? 'Built in · ' : ''}${kindWord(row)}${row.origin !== 'Built in' ? ` · ${row.origin}` : ''}`}
			icon={iconOfRow(row)}
			onClick={() => openRow(row)}
		/>
	)

	const notes = (
		<>
			{/* The engine's note about an empty list is stale once a plugin is drawn. */}
			{view?.notice && view.plugins.length === 0 && shown.length === 0 && (
				<p className="customize-note">{view.notice}</p>
			)}
			{disabled && (
				<p className="customize-note">Open a trusted project to see its installed plugins.</p>
			)}
			{view && !view.live && !view.notice && !disabled && (
				<p className="customize-note">Open a conversation to enable or disable plugins.</p>
			)}
			{view?.live && !view.canChange && (
				<p className="customize-note">Finish the active work before changing plugins.</p>
			)}
			{signingIn.waitingFor !== undefined && (
				<output className="customize-note">
					Complete the sign-in to “{signingIn.waitingFor}” in your browser.
				</output>
			)}
			{signingIn.waitingFor === undefined && signingIn.message && (
				<p className="customize-error" role="alert">
					{signingIn.message}
				</p>
			)}
			{inventory.error && (
				<p className="customize-error" role="alert">
					{inventory.error}
				</p>
			)}
			{skills.error && !rows && <p className="customize-error">{skills.error}</p>}
			{servers.error && <p className="customize-error">{servers.error}</p>}
			{servers.view?.error && (
				<p className="customize-error" role="alert">
					{servers.view.error}
				</p>
			)}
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
					// No "Add marketplace" here: the page's + and ⋯ menus have it.
					canManagePlugins && (
						<Button variant="outline" size="sm" onClick={() => setUploadPlugin(true)}>
							Upload plugin
						</Button>
					)
				)
			}
		>
			{emptyWords(filter, searching)}
		</EmptyState>
	)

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
							openDialog({
								install: { id: offer.plugin.id, name: offer.plugin.name },
							})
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
		// A search that leaves no offer leaves their full list too.
		if (expanded && !(expanded === 'marketplaces' && offers.length === 0)) {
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
					<PluginsSection
						id={expanded}
						title={expanded === 'yours' ? YOURS_TITLE[filter] : PAGE_SECTION_TITLES[expanded]}
						count={0}
					>
						{body}
					</PluginsSection>
				</>
			)
		}
		return (
			<>
				<PluginsSection
					id="yours"
					title={YOURS_TITLE[filter]}
					count={sections.yours.length}
					onShowAll={sections.yours.length > 6 ? show('yours') : undefined}
				>
					{sections.yours.length > 0 ? yoursList(false) : empty}
				</PluginsSection>
				{/* A section with nothing in it is not drawn: the + and ⋯ menus add a marketplace. */}
				{offers.length > 0 && (
					<PluginsSection
						id="marketplaces"
						title={PAGE_SECTION_TITLES.marketplaces}
						count={offers.length}
						onShowAll={offers.length > 6 ? show('marketplaces') : undefined}
					>
						{offerGrid(false)}
					</PluginsSection>
				)}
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
							<PluginsPageHead title="Plugins" menu={headEntries} />
							<PluginsToolbar
								query={query}
								onQuery={setQuery}
								filter={filter}
								onFilter={changeFilter}
								badge={badge}
								onBadge={setBadge}
								add={{ items: addEntries }}
								placeholder="Search"
								searchLabel="Search plugins"
							/>
							{notes}
							{!rows && !skills.error && <p className="customize-muted">Reading the plugins…</p>}
							{(rows || skills.error) && pageBody}
						</>
					))
				)}
			</div>
			{dialogs}
		</section>
	)
}
