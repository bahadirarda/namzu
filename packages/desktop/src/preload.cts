import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { BrowserPaneState } from './shared/browser-pane.js'
import type { EngineDeliveryView } from './shared/engine-delivery-protocol.js'
import type { EngineUpdateNotice, EngineUpdatesState } from './shared/engine-update-protocol.js'
import type { ExportProgress } from './shared/export-protocol.js'
import type { LocalListeningEvent } from './shared/local-listening-protocol.js'
import type { LocalSpeechEvent } from './shared/local-speech-protocol.js'
import type { PalComputerSetupState } from './shared/pal-computer-setup.js'
import type { DesktopApi, DesktopBoot, DesktopEvent } from './shared/protocol.js'
import type { RecordingNotice } from './shared/recording-protocol.js'
import type { TerminalEvent } from './shared/terminal-view.js'
import type { UpdateState } from './shared/update-protocol.js'
import type { VoiceInputEvent } from './shared/voice-input-protocol.js'
/** Electron prefixes a rejected invoke with its own words; only the cause is for the person. */
const clean = (error: unknown): Error => {
	const raw = error instanceof Error ? error.message : String(error)
	return new Error(raw.replace(/^Error invoking remote method '[^']*': (?:Error: )?/, ''))
}
/**
 * The sandboxed preload cannot load a local module, so the envelope check is written here; the
 * shape is the one `src/shared/expected-host-answer.ts` defines, and a test holds the two together.
 */
const expectedMessage = (value: unknown): string | undefined => {
	if (typeof value !== 'object' || value === null) return undefined
	const record = value as Record<string, unknown>
	return record.__namzuExpectedHostAnswer === true && typeof record.message === 'string'
		? record.message
		: undefined
}
/** One synchronous read of the brand, so the first paint already wears it. Without a pack: null. */
function readBrand(): DesktopApi['brand'] {
	if (location.protocol === 'data:') return null
	try {
		const value = ipcRenderer.sendSync('namzu:brand') as { brand?: DesktopApi['brand'] } | null
		return value?.brand ?? null
	} catch {
		return null
	}
}
const invoke = (name: string, ...args: unknown[]) =>
	ipcRenderer.invoke(`namzu:${name}`, ...args).then(
		(value) => {
			// An expected condition arrives as an answer; the renderer gets the same Error as for a rejection.
			const expected = expectedMessage(value)
			if (expected !== undefined) throw new Error(expected)
			return value
		},
		(error: unknown) => {
			throw clean(error)
		},
	)
/** One synchronous read of whether the window opens on the first-run page. Any failure reads as no. */
function readFirstRun(): DesktopApi['firstRun'] {
	if (location.protocol === 'data:') return { show: false }
	try {
		const value = ipcRenderer.sendSync('namzu:firstRun') as { show?: unknown } | null
		return { show: value?.show === true }
	} catch {
		return { show: false }
	}
}
/** One synchronous read so the first render knows the saved layout; any failure falls back to the async path. */
function readBoot(): DesktopBoot | undefined {
	// The recovery card is an inline page with no app behind it; main would refuse the read.
	if (location.protocol === 'data:') return undefined
	try {
		const value = ipcRenderer.sendSync('namzu:boot') as DesktopBoot | null
		return value && typeof value === 'object' && value.workspace && Array.isArray(value.projects)
			? value
			: undefined
	} catch {
		return undefined
	}
}
/** One synchronous read of the saved interface state, so the first paint is already restored. */
function readViewState(): Record<string, string> | undefined {
	if (location.protocol === 'data:') return undefined
	try {
		const value = ipcRenderer.sendSync('namzu:viewState') as Record<string, string> | null
		return value && typeof value === 'object' && !Array.isArray(value) ? value : undefined
	} catch {
		return undefined
	}
}
// Every live part of a window that follows the engine listens for itself: some fifteen at once
// with one conversation, a few more while Settings or a plugin page is open, and about ten more
// for each pane of a split window. Each takes its listener away again, so Node's default of 10
// warns about nothing; a listener left behind on every reply would still pass this.
ipcRenderer.setMaxListeners(200)

const api: DesktopApi = {
	boot: readBoot(),
	brand: readBrand(),
	firstRun: readFirstRun(),
	viewState: {
		snapshot: readViewState(),
		importLegacy: (entries) => {
			try {
				const value = ipcRenderer.sendSync('namzu:viewStateImport', entries) as {
					snapshot: Record<string, string>
					deletable: string[]
				} | null
				return value && typeof value === 'object' ? value : null
			} catch {
				return null
			}
		},
		set: (key, value) => ipcRenderer.send('namzu:viewStateSet', key, value),
		remove: (key) => ipcRenderer.send('namzu:viewStateRemove', key),
		onChange: (listener) => {
			const handler = (_event: unknown, data: { key: string; value: string | null }) =>
				listener(data)
			ipcRenderer.on('namzu:viewStateChanged', handler)
			return () => ipcRenderer.removeListener('namzu:viewStateChanged', handler)
		},
	},
	openExternal: (url) => invoke('openExternal', url),
	// The two systems with a page for it.
	...(typeof process !== 'undefined' &&
	(process.platform === 'darwin' || process.platform === 'win32')
		? { openMicrophoneSettings: () => invoke('openMicrophoneSettings') }
		: {}),
	copyText: (text) => invoke('copyText', text),
	copyRich: (payload) => invoke('copyRich', payload),
	pasteTerminal: () => invoke('pasteTerminal'),
	linkPreview: (url) => invoke('linkPreview', url),
	linkPreviewImage: (url, kind) => invoke('linkPreviewImage', url, kind),
	voiceModels: (group) => invoke('voiceModels', group),
	voiceModelAction: (group, action) => invoke('voiceModelAction', group, action),
	localSpeechState: () => invoke('localSpeechState'),
	localSpeechConfigure: (settings) => invoke('localSpeechConfigure', settings),
	localSpeechInstall: () => invoke('localSpeechInstall'),
	localSpeechUninstall: () => invoke('localSpeechUninstall'),
	localSpeechSpeak: (input) => invoke('localSpeechSpeak', input),
	localSpeechCancel: (requestId) => invoke('localSpeechCancel', requestId),
	localSpeechAcknowledge: (requestId, sequence) =>
		invoke('localSpeechAcknowledge', requestId, sequence),
	onLocalSpeechEvent: (listener) => {
		const handler = (_event: unknown, data: LocalSpeechEvent) => listener(data)
		ipcRenderer.on('namzu:local-speech-event', handler)
		return () => ipcRenderer.removeListener('namzu:local-speech-event', handler)
	},
	localListeningState: () => invoke('localListeningState'),
	localListeningInstall: () => invoke('localListeningInstall'),
	localListeningCancelInstall: () => invoke('localListeningCancelInstall'),
	localListeningUninstall: () => invoke('localListeningUninstall'),
	onLocalListeningEvent: (listener) => {
		const handler = (_event: unknown, data: LocalListeningEvent) => listener(data)
		ipcRenderer.on('namzu:local-listening-event', handler)
		return () => ipcRenderer.removeListener('namzu:local-listening-event', handler)
	},
	voiceInputStart: (sessionId, way, take) => invoke('voiceInputStart', sessionId, way, take),
	voiceInputAudio: (sessionId, samples) => invoke('voiceInputAudio', sessionId, samples),
	voiceInputFinish: () => invoke('voiceInputFinish'),
	voiceInputStop: () => invoke('voiceInputStop'),
	recordingAvailability: () => invoke('recordingAvailability'),
	recordingStart: (options) => invoke('recordingStart', options),
	recordingReview: () => invoke('recordingReview'),
	recordingEdit: (edit) => invoke('recordingEdit', edit),
	recordingDiscard: () => invoke('recordingDiscard'),
	recordingSend: (ownerId, note) => invoke('recordingSend', ownerId, note),
	recordingAudio: (samples) => invoke('recordingAudio', samples),
	recordingNarrationLost: () => invoke('recordingNarrationLost'),
	onRecordingNotice: (listener) => {
		const handler = (_event: unknown, data: RecordingNotice) => listener(data)
		ipcRenderer.on('namzu:recording-notice', handler)
		return () => ipcRenderer.removeListener('namzu:recording-notice', handler)
	},
	onVoiceInputEvent: (listener) => {
		const handler = (_event: unknown, data: VoiceInputEvent) => listener(data)
		ipcRenderer.on('namzu:voice-input-event', handler)
		return () => ipcRenderer.removeListener('namzu:voice-input-event', handler)
	},
	workspace: () => invoke('workspace'),
	workspaceAction: (action) => invoke('workspaceAction', action),
	workspaceReady: (transferId) => invoke('workspaceReady', transferId),
	workspaceCloseReady: (closeId) => invoke('workspaceCloseReady', closeId),
	settings: () => invoke('settings'),
	setSettings: (patch, token) => invoke('setSettings', patch, token),
	...(typeof process !== 'undefined' && process.platform === 'darwin'
		? {
				macHelperPermissions: () => invoke('macHelperPermissions'),
				macHelperAction: (action) => invoke('macHelperAction', action),
			}
		: {}),
	openControlBar: (projectId, sourceSessionId) =>
		invoke('openControlBar', projectId, sourceSessionId),
	configSettings: (projectId) => invoke('configSettings', projectId),
	setConfigSetting: (change, token, projectId) =>
		invoke('setConfigSetting', change, token, projectId),
	pickFolder: ((options?: unknown) => invoke('pickFolder', options)) as DesktopApi['pickFolder'],
	existingFolders: (paths) => invoke('existingFolders', paths),
	projectSettings: (id) => invoke('projectSettings', id),
	updateProjectSettings: (id, change) => invoke('updateProjectSettings', id, change),
	archivedProjects: () => invoke('archivedProjects'),
	projectInstructions: (id) => invoke('projectInstructions', id),
	saveProjectInstructions: (id, text, revision) =>
		invoke('saveProjectInstructions', id, text, revision),
	projectFiles: (id) => invoke('projectFiles', id),
	projectStorage: (id) => invoke('projectStorage', id),
	addProjectFiles: (id, request) => invoke('addProjectFiles', id, request),
	// A dropped file's path is read here, where Electron allows it. A file that came from another
	// app has none: it is sent as bytes when small, and named as unreadable when not.
	dropProjectFiles: async (id, files, into) => {
		const paths: string[] = []
		const blobs: { name: string; data: Uint8Array }[] = []
		const unreadable: string[] = []
		for (const file of Array.from(files).slice(0, 500)) {
			const path = webUtils.getPathForFile(file)
			if (path.length > 0) paths.push(path)
			else if (file.size <= 32 * 1024 * 1024)
				blobs.push({ name: file.name, data: new Uint8Array(await file.arrayBuffer()) })
			else unreadable.push(file.name)
		}
		return invoke('addProjectFiles', id, { from: 'dropped', into, paths, blobs, unreadable })
	},
	confirmProjectFiles: (id, token) => invoke('confirmProjectFiles', id, token),
	newProjectFolder: (id, parent, name) => invoke('newProjectFolder', id, parent, name),
	openProjectFile: (id, path) => invoke('openProjectFile', id, path),
	showProjectFile: (id, path) => invoke('showProjectFile', id, path),
	renameProjectFile: (id, path, name) => invoke('renameProjectFile', id, path, name),
	deleteProjectFile: (id, path) => invoke('deleteProjectFile', id, path),
	installedSkills: (projectId) => invoke('installedSkills', projectId),
	skillCatalog: (projectId) => invoke('skillCatalog', projectId),
	skillFiles: (name, projectId) => invoke('skillFiles', name, projectId),
	skillFile: (name, path, projectId) => invoke('skillFile', name, path, projectId),
	chooseSkillFiles: () => invoke('chooseSkillFiles'),
	chooseSkillFolder: () => invoke('chooseSkillFolder'),
	// The path of a dropped file is read here, where Electron allows it; main registers it after its own check.
	dropSkillFiles: (files) =>
		invoke(
			'dropSkillFiles',
			Array.from(files)
				.slice(0, 20)
				.map((file) => webUtils.getPathForFile(file))
				.filter((path) => path.length > 0),
		),
	stageSkills: (paths, projectId) => invoke('stageSkills', paths, projectId),
	installSkills: (change, projectId) => invoke('installSkills', change, projectId),
	createSkill: (change, projectId) => invoke('createSkill', change, projectId),
	changeSkill: (change, projectId) => invoke('changeSkill', change, projectId),
	removeSkill: (name, tier, projectId) => invoke('removeSkill', name, tier, projectId),
	choosePluginFile: () => invoke('choosePluginFile'),
	choosePluginFolder: () => invoke('choosePluginFolder'),
	dropPluginFile: (files) =>
		invoke(
			'dropPluginFile',
			Array.from(files)
				.slice(0, 1)
				.map((file) => webUtils.getPathForFile(file))
				.filter((path) => path.length > 0),
		),
	stagePlugin: (path, opId, projectId) => invoke('stagePlugin', path, opId, projectId),
	previewMarketplace: (source, projectId) => invoke('previewMarketplace', source, projectId),
	reviewMarketplace: (source, opId, projectId) =>
		invoke('reviewMarketplace', source, opId, projectId),
	addMarketplace: (change, projectId) => invoke('addMarketplace', change, projectId),
	marketplaces: (projectId) => invoke('marketplaces', projectId),
	removeMarketplace: (change, projectId) => invoke('removeMarketplace', change, projectId),
	updateMarketplaces: (change, projectId) => invoke('updateMarketplaces', change, projectId),
	availablePlugins: (marketplace, projectId) => invoke('availablePlugins', marketplace, projectId),
	planPlugin: (change, projectId) => invoke('planPlugin', change, projectId),
	installPlugin: (change, projectId) => invoke('installPlugin', change, projectId),
	enablePlugin: (change, projectId) => invoke('enablePlugin', change, projectId),
	checkPluginUpdate: (change, projectId) => invoke('checkPluginUpdate', change, projectId),
	updatePlugin: (change, projectId) => invoke('updatePlugin', change, projectId),
	uninstallPlugin: (change, projectId) => invoke('uninstallPlugin', change, projectId),
	cancelOp: (opId, projectId) => invoke('cancelOp', opId, projectId),
	engineBrowser: () => invoke('engineBrowser'),
	decisionModel: (options) => invoke('decisionModel', options),
	changeDecisionModel: (change) => invoke('changeDecisionModel', change),
	testDecisionModel: (request) => invoke('testDecisionModel', request),
	decisionOffer: (sessionId) => invoke('decisionOffer', sessionId),
	answerDecisionOffer: (answer) => invoke('answerDecisionOffer', answer),
	decisionSetup: (recipe) => invoke('decisionSetup', recipe),
	checkDecisionSetup: (request) => invoke('checkDecisionSetup', request),
	cancelDecisionModelGet: (id) => invoke('cancelDecisionModelGet', id),
	getDecisionModel: (request) => invoke('getDecisionModel', request),
	standingInstructions: () => invoke('standingInstructions'),
	saveStandingInstructions: (text, revision) => invoke('saveStandingInstructions', text, revision),
	savedMemories: (projectId) => invoke('savedMemories', projectId),
	readSavedMemory: (projectId, id) => invoke('readSavedMemory', projectId, id),
	updateSavedMemory: (projectId, change) => invoke('updateSavedMemory', projectId, change),
	deleteSavedMemory: (projectId, change) => invoke('deleteSavedMemory', projectId, change),
	userMcpServers: () => invoke('userMcpServers'),
	userMcpServer: (name) => invoke('userMcpServer', name),
	saveUserMcpServer: (change, token) => invoke('saveUserMcpServer', change, token),
	removeUserMcpServer: (name) => invoke('removeUserMcpServer', name),
	setMcpServerEnabled: (projectId, name, origin, enabled, own) =>
		invoke('setMcpServerEnabled', projectId, name, origin, enabled, own),
	desktopInfo: () => invoke('desktopInfo'),
	openDataFolder: (kind) => invoke('openDataFolder', kind),
	openPalFolder: (id) => invoke('openPalFolder', id),
	diagnostics: () => invoke('diagnostics'),
	windowChrome: () => invoke('windowChrome'),
	setComputerKeyboardCapture: (enabled) => invoke('setComputerKeyboardCapture', enabled),
	reportInView: (paneId, conversationId) => invoke('reportInView', paneId, conversationId),
	setHistoryState: (back, forward) => invoke('setHistoryState', back, forward),
	setTabMenuState: (state) => invoke('setTabMenuState', state),
	paneRestored: (groupId) => invoke('paneRestored', groupId),
	setQuickEntryDestination: (projectId) => invoke('setQuickEntryDestination', projectId),
	setWindowAppearance: (appearance) => invoke('setWindowAppearance', appearance),
	setWindowScrim: (strength) => invoke('setWindowScrim', strength),
	windowMenuModel: () => invoke('windowMenuModel'),
	runWindowMenuItem: (id) => invoke('runWindowMenuItem', id),
	projects: () => invoke('projects'),
	pals: () => invoke('pals'),
	setSidebarFilter: (filter) => invoke('setSidebarFilter', filter),
	setSidebarView: (view) => invoke('setSidebarView', view),
	sidebarArrangement: () => invoke('sidebarArrangement'),
	setSidebarArrangement: (arrangement) => invoke('setSidebarArrangement', arrangement),
	sidebarCollapsed: () => invoke('sidebarCollapsed'),
	setSidebarSectionCollapsed: (id, collapsed) =>
		invoke('setSidebarSectionCollapsed', id, collapsed),
	setSidebarSnapshot: (snapshot) => invoke('setSidebarSnapshot', snapshot),
	setTranscriptSnapshot: (snapshot) => invoke('setTranscriptSnapshot', snapshot),
	acknowledgeNotice: (id) => invoke('acknowledgeNotice', id),
	palUnread: () => invoke('palUnread'),
	setPalUnread: (id, unread) => invoke('setPalUnread', id, unread),
	conversationUnread: () => invoke('conversationUnread'),
	pullRequestMarks: () => invoke('pullRequestMarks'),
	setPaneMenuState: (state) => invoke('setPaneMenuState', state),
	setConversationUnread: (id, unread) => invoke('setConversationUnread', id, unread),
	palProviders: () => invoke('palProviders'),
	homeProviders: () => invoke('homeProviders'),
	homeModels: (provider) => invoke('homeModels', provider),
	homeModelSettings: (provider, model) => invoke('homeModelSettings', provider, model),
	startProviderSignIn: (provider, way) => invoke('startProviderSignIn', provider, way),
	providerSignInStatus: (id) => invoke('providerSignInStatus', id),
	cancelProviderSignIn: (id) => invoke('cancelProviderSignIn', id),
	completeProviderSignIn: (id, code) => invoke('completeProviderSignIn', id, code),
	customEndpoints: () => invoke('customEndpoints'),
	customEndpointAction: (input) => invoke('customEndpointAction', input),
	providerConnections: () => invoke('providerConnections'),
	saveProviderKey: (provider, apiKey) => invoke('saveProviderKey', provider, apiKey),
	removeProviderKey: (provider) => invoke('removeProviderKey', provider),
	signOutProvider: (provider) => invoke('signOutProvider', provider),
	testProvider: (provider) => invoke('testProvider', provider),
	palModels: (provider) => invoke('palModels', provider),
	createPal: (input) => invoke('createPal', input),
	updatePal: (id, revision, changes) => invoke('updatePal', id, revision, changes),
	deletePal: (id, revision) => invoke('deletePal', id, revision),
	palCommunication: (sessionId, palId) => invoke('palCommunication', sessionId, palId),
	palInbox: (sessionId, palId) => invoke('palInbox', sessionId, palId),
	updatePalPermission: (sessionId, palId, change) =>
		invoke('updatePalPermission', sessionId, palId, change),
	createPalSubscription: (sessionId, palId, input) =>
		invoke('createPalSubscription', sessionId, palId, input),
	disablePalSubscription: (sessionId, palId, input) =>
		invoke('disablePalSubscription', sessionId, palId, input),
	openPal: (id) => invoke('openPal', id),
	palComputer: (id) => invoke('palComputer', id),
	startPalComputer: (id) => invoke('startPalComputer', id),
	palComputerSetup: (fresh) => invoke('palComputerSetup', fresh),
	runPalComputerSetup: (planId, palId) => invoke('runPalComputerSetup', planId, palId),
	restartPc: () => invoke('restartPc'),
	onPalComputerSetup: (listener) => {
		const handler = (_event: unknown, state: PalComputerSetupState) => listener(state)
		ipcRenderer.on('namzu:pal-computer-setup', handler)
		return () => ipcRenderer.removeListener('namzu:pal-computer-setup', handler)
	},
	palInboxStart: (palId) => invoke('palInboxStart', palId),
	startPalInbox: (palId) => invoke('startPalInbox', palId),
	stopPalComputer: (id) => invoke('stopPalComputer', id),
	rebootPalComputer: (id, generation) => invoke('rebootPalComputer', id, generation),
	palScreen: (id, generation) => invoke('palScreen', id, generation),
	openPalComputerStream: (id, generation) => invoke('openPalComputerStream', id, generation),
	closePalComputerStream: (id) => invoke('closePalComputerStream', id),
	humanComputer: () => invoke('humanComputer'),
	finishFirstRun: (outcome) => invoke('finishFirstRun', outcome),
	scanProjects: () => invoke('scanProjects'),
	trustScannedFolders: (paths) => invoke('trustScannedFolders', paths),
	takeOverPalComputer: (id, generation) => invoke('takeOverPalComputer', id, generation),
	returnPalComputerControl: (id, generation) => invoke('returnPalComputerControl', id, generation),
	palComputerInput: (id, generation, input) => invoke('palComputerInput', id, generation, input),
	openProject: () => invoke('openProject'),
	removeProject: (id) => invoke('removeProject', id),
	archiveProjectChats: (id, options) => invoke('archiveProjectChats', id, options),
	projectPins: () => invoke('projectPins'),
	setProjectPinned: (id, pinned) => invoke('setProjectPinned', id, pinned),
	renameProject: (id, name) => invoke('renameProject', id, name),
	saveProject: (id, input) => invoke('saveProject', id, input),
	locateProject: (id) => invoke('locateProject', id),
	restoreProject: (token) => invoke('restoreProject', token),
	openChat: () => invoke('openChat'),
	openScheduledRun: (sessionId, folder) => invoke('openScheduledRun', sessionId, folder),
	createProject: (input) => invoke('createProject', input),
	// A dropped folder's path is read here, where Electron allows it; main checks it is a folder.
	newProjectLocation: () => invoke('newProjectLocation'),
	pickProjectFolder: (dropped) =>
		invoke('pickProjectFolder', dropped ? webUtils.getPathForFile(dropped) : undefined),
	trustFolder: (token) => invoke('trustFolder', token),
	checkFolder: (token) => invoke('checkFolder', token),
	cancelFolderCheck: (token) => invoke('cancelFolderCheck', token),
	reconnectProject: (id) => invoke('reconnectProject', id),
	restartProject: (id) => invoke('restartProject', id),
	trustProject: (id, token) => invoke('trustProject', id, token),
	conversations: (id) => invoke('conversations', id),
	olderConversations: (id, load) => invoke('olderConversations', id, load),
	newConversation: (id, options) => invoke('newConversation', id, ...(options ? [options] : [])),
	openOverview: (id) => invoke('openOverview', id),
	harnesses: (id, sessionId) => invoke('harnesses', id, sessionId),
	selectHarness: (id, engine) => invoke('selectHarness', id, engine),
	openConversation: (project, id) => invoke('openConversation', project, id),
	firstRead: (project, id) => invoke('firstRead', project, id),
	readAhead: (project, id) => invoke('readAhead', project, id),
	readyConversation: (project, id) => invoke('readyConversation', project, id),
	rereadScheduledConversation: (project, id, waiting) =>
		invoke('rereadScheduledConversation', project, id, waiting),
	removeConversation: (id, options) => invoke('removeConversation', id, options),
	renameConversation: (id, title) => invoke('renameConversation', id, title),
	suggestConversationTitle: (id) => invoke('suggestConversationTitle', id),
	setConversationPinned: (id, pinned) => invoke('setConversationPinned', id, pinned),
	askSideChat: (id, request) => invoke('askSideChat', id, request),
	cancelSideChat: (id, requestId) => invoke('cancelSideChat', id, requestId),
	readGoal: (id) => invoke('readGoal', id),
	changeGoal: (id, action, text, worktree) => invoke('changeGoal', id, action, text, worktree),
	dismissGoalResume: (id) => invoke('dismissGoalResume', id),
	forkConversation: (id, before) => invoke('forkConversation', id, before),
	moveConversations: (ids, projectId) => invoke('moveConversations', ids, projectId),
	conversationMarkdown: (id) => invoke('conversationMarkdown', id),
	projectGit: (id) => invoke('projectGit', id),
	refreshLimits: (id, force) => invoke('refreshLimits', id, force),
	usageReport: (id, days, groupBy) => invoke('usageReport', id, days, groupBy),
	commitPreview: (id, paths, folder) => invoke('commitPreview', id, paths, folder),
	pushBranch: (id, target, folder) => invoke('pushBranch', id, target, folder),
	pullRequestPreview: (id) => invoke('pullRequestPreview', id),
	createPullRequest: (id, request) => invoke('createPullRequest', id, request),
	commit: (id, request, folder) => invoke('commit', id, request, folder),
	startMcpSignIn: (id, name) => invoke('startMcpSignIn', id, name),
	mcpSignInStatus: (id) => invoke('mcpSignInStatus', id),
	cancelMcpSignIn: (id) => invoke('cancelMcpSignIn', id),
	mcpServerAction: (id, name, action) => invoke('mcpServerAction', id, name, action),
	mcpServers: (id) => invoke('mcpServers', id),
	connectorTools: (id, name) => invoke('connectorTools', id, name),
	setConnectorToolChoice: (id, name, effect, tools) =>
		invoke('setConnectorToolChoice', id, name, effect, tools),
	setConnectorSkills: (id, name, on) => invoke('setConnectorSkills', id, name, on),
	hooksView: (id) => invoke('hooksView', id),
	hooksAnswer: (id, answer, entry) => invoke('hooksAnswer', id, answer, entry),
	scheduleJobs: () => invoke('scheduleJobs'),
	scheduleJob: (id) => invoke('scheduleJob', id),
	scheduleHistory: (id, limit) => invoke('scheduleHistory', id, limit),
	scheduleService: () => invoke('scheduleService'),
	scheduleAction: (action, id) => invoke('scheduleAction', action, id),
	scheduleServiceSet: (enabled, repair) => invoke('scheduleServiceSet', enabled, repair),
	scheduleCreate: (request) => invoke('scheduleCreate', request),
	scheduleConfirmReview: (id) => invoke('scheduleConfirmReview', id),
	scheduleConfirm: (id, token) => invoke('scheduleConfirm', id, token),
	scheduleAsk: (id) => invoke('scheduleAsk', id),
	scheduleResults: (sessionId) => invoke('scheduleResults', sessionId),
	scheduleAnswer: (id, token, answer, feedback, later) =>
		invoke('scheduleAnswer', id, token, answer, feedback, later),
	scheduleForget: (id, key) => invoke('scheduleForget', id, key),
	scheduleEditReview: (id, source) => invoke('scheduleEditReview', id, source),
	scheduleEditSave: (id, source, token, at) => invoke('scheduleEditSave', id, source, token, at),
	scheduleEditDrop: (id, source) => invoke('scheduleEditDrop', id, source),
	scheduleBackgroundAnswer: (run) => invoke('scheduleBackgroundAnswer', run),
	extensionsCall: (method, params) => invoke('extensionsCall', method, params),
	extensionsAddFromFile: (locale, opened) => invoke('extensionsAddFromFile', locale, opened),
	extensionsHasOpenedFile: () => invoke('extensionsHasOpenedFile'),
	restartApp: () => invoke('restartApp'),
	extensionPageShow: (extensionId, pageId, bounds) =>
		invoke('extensionPageShow', extensionId, pageId, bounds),
	extensionPageBounds: (extensionId, pageId, bounds) =>
		invoke('extensionPageBounds', extensionId, pageId, bounds),
	extensionPageClose: (extensionId, pageId) => invoke('extensionPageClose', extensionId, pageId),
	extensionPageTheme: (theme) => invoke('extensionPageTheme', theme),
	approveMcpServers: (id, servers) => invoke('approveMcpServers', id, servers),
	searchConversations: (query) => invoke('searchConversations', query),
	projectPr: (id) => invoke('projectPr', id),
	projectPrReview: (id) => invoke('projectPrReview', id),
	projectPrAction: (id, request) => invoke('projectPrAction', id, request),
	prWatch: (id, number) => invoke('prWatch', id, number),
	setPrWatch: (id, change) => invoke('setPrWatch', id, change),
	projectBranches: (id) => invoke('projectBranches', id),
	projectWorktreeBase: (id) => invoke('projectWorktreeBase', id),
	projectSwitchBranch: (id, request) => invoke('projectSwitchBranch', id, request),
	projectReview: (id, target) => invoke('projectReview', id, target),
	projectAddedFolders: (id) => invoke('projectAddedFolders', id),
	projectRepositories: (id) => invoke('projectRepositories', id),
	setupImport: (id) => invoke('setupImport', id),
	applySetupImport: (choices) => invoke('applySetupImport', choices),
	projectChanges: (id, folder) => invoke('projectChanges', id, folder),
	projectDiff: (id, path, folder) => invoke('projectDiff', id, path, folder),
	projectCompare: (id, request, folder) => invoke('projectCompare', id, request, folder),
	projectIndexChanges: (id, scope, folder) => invoke('projectIndexChanges', id, scope, folder),
	projectIndexDiff: (id, scope, path, folder) =>
		invoke('projectIndexDiff', id, scope, path, folder),
	projectChange: (id, request, folder) => invoke('projectChange', id, request, folder),
	projectInitRepository: (id) => invoke('projectInitRepository', id),
	watchProjectFiles: (id, folders) => invoke('watchProjectFiles', id, folders),
	listProjectDirectory: (id, dir) => invoke('listProjectDirectory', id, dir),
	projectFileIndex: (id) => invoke('projectFileIndex', id),
	searchProjectText: (id, query) => invoke('searchProjectText', id, query),
	readProjectFile: (id, path) => invoke('readProjectFile', id, path),
	writeProjectFile: (id, path, contents, revision) =>
		invoke('writeProjectFile', id, path, contents, revision),
	readProjectDocument: (id, path) => invoke('readProjectDocument', id, path),
	readProjectArchive: (id, path) => invoke('readProjectArchive', id, path),
	projectBlame: (id, path) => invoke('projectBlame', id, path),
	printDocumentPages: (name, pages) => invoke('printDocumentPages', name, pages),
	readSessionOutput: (id, path) => invoke('readSessionOutput', id, path),
	browserPane: (id, request) => invoke('browserPane', id, request),
	autoVerify: (id) => invoke('autoVerify', id),
	setAutoVerify: (id, on) => invoke('setAutoVerify', id, on),
	devServers: (id) => invoke('devServers', id),
	devServerDetect: (id) => invoke('devServerDetect', id),
	devServerAdd: (id, name) => invoke('devServerAdd', id, name),
	devServerWake: (id) => invoke('devServerWake', id),
	devServerRun: (id, name) => invoke('devServerRun', id, name),
	devServerStop: (id, name) => invoke('devServerStop', id, name),
	devServerLog: (id, name) => invoke('devServerLog', id, name),
	keepAwake: (id, on) => invoke('keepAwake', id, on),
	onBrowserEvent: (listener) => {
		const handler = (_event: unknown, data: BrowserPaneState) => listener(data)
		ipcRenderer.on('namzu:browser-event', handler)
		return () => ipcRenderer.removeListener('namzu:browser-event', handler)
	},
	openSessionOutput: (id, path, target) => invoke('openSessionOutput', id, path, target),
	describeSessionOutputs: (id, paths) => invoke('describeSessionOutputs', id, paths),
	madeSessionFiles: (id) => invoke('madeSessionFiles', id),
	saveSessionOutput: (id, path) => invoke('saveSessionOutput', id, path),
	libraryFiles: () => invoke('libraryFiles'),
	libraryConversation: (id) => invoke('libraryConversation', id),
	openLibraryFile: (path) => invoke('openLibraryFile', path),
	saveImageCopy: (name, dataUrl) => invoke('saveImageCopy', name, dataUrl),
	resolveProjectLinks: (id, refs) => invoke('resolveProjectLinks', id, refs),
	openProjectPath: (id, path, target, line) => invoke('openProjectPath', id, path, target, line),
	projectEditors: () => invoke('projectEditors'),
	archivedConversations: (id, offset) => invoke('archivedConversations', id, offset),
	openArchivedConversation: (id) => invoke('openArchivedConversation', id),
	earlierHistory: (id, before) => invoke('earlierHistory', id, before),
	wholeMessage: (id, messageId) => invoke('wholeMessage', id, messageId),
	deleteConversation: (id, options) => invoke('deleteConversation', id, options),
	restoreConversation: (sessionId) => invoke('restoreConversation', sessionId),
	restoreWorktree: (sessionId) => invoke('restoreWorktree', sessionId),
	continueInWorktree: (sessionId) => invoke('continueInWorktree', sessionId),
	worktreeInventory: () => invoke('worktreeInventory'),
	deleteWorktree: (id, path, token) => invoke('deleteWorktree', id, path, token),
	worktreeSetup: (id, command) => invoke('worktreeSetup', id, command),
	spokenWorktree: (sessionId, request) => invoke('spokenWorktree', sessionId, request),
	providers: (id, sessionId, lookAgain) => invoke('providers', id, sessionId, lookAgain),
	modelMemory: () => invoke('modelMemory'),
	setModelMemory: (kind, model, enabled) => invoke('setModelMemory', kind, model, enabled),
	models: (id, provider, sessionId) => invoke('models', id, provider, sessionId),
	modelSettings: (id, provider, model, sessionId) =>
		invoke('modelSettings', id, provider, model, sessionId),
	plugins: (id, sessionId) => invoke('plugins', id, sessionId),
	setPluginEnabled: (id, name, enabled) => invoke('setPluginEnabled', id, name, enabled),
	selectProvider: (id, provider, model) => invoke('selectProvider', id, provider, model),
	selectAuto: (id) => invoke('selectAuto', id),
	pickAttachments: (owner) => invoke('pickAttachments', owner),
	addAttachments: (owner, files) => invoke('addAttachments', owner, files),
	attachments: (owner) => invoke('attachments', owner),
	// A dropped file's path is read here, where Electron allows it.
	locateFiles: (owner, files) =>
		invoke(
			'locateFiles',
			owner,
			Array.from(files)
				.slice(0, 100)
				.map((file) => webUtils.getPathForFile(file)),
		),
	attachFileCopy: (owner, path) => invoke('attachFileCopy', owner, path),
	unsentOfTab: (tabId) => invoke('unsentOfTab', tabId),
	removeAttachment: (owner, id) => invoke('removeAttachment', owner, id),
	replaceAttachment: (owner, id, file, notes) =>
		invoke('replaceAttachment', owner, id, file, notes),
	moveAttachments: (owner, target, words, only) =>
		invoke('moveAttachments', owner, target, words, only),
	send: (id, prompt, options) => invoke('send', id, prompt, options),
	sendCurrent: (id, prompt, options) => invoke('sendCurrent', id, prompt, options),
	retryLastTurn: (id) => invoke('retryLastTurn', id),
	retryTurn: (id, turnId, checkpointId, options) =>
		invoke('retryTurn', id, turnId, checkpointId, options),
	stopHandoff: (id) => invoke('stopHandoff', id),
	continueWithoutReply: (id) => invoke('continueWithoutReply', id),
	reopenLastMessage: (id, messageId, options) =>
		invoke('reopenLastMessage', id, messageId, options),
	editLastMessage: (id, messageId, prompt, options) =>
		invoke('editLastMessage', id, messageId, prompt, options),
	takeBackMessage: (id) => invoke('takeBackMessage', id),
	undoStatus: (id, turnIds) => invoke('undoStatus', id, turnIds),
	readToolImage: (id, call, index) => invoke('readToolImage', id, call, index),
	readAttachmentImage: (id, messageId, index, full) =>
		invoke('readAttachmentImage', id, messageId, index, full),
	toolOutputSupported: (id) => invoke('toolOutputSupported', id),
	toolOutput: (id, turn, call, offset) => invoke('toolOutput', id, turn, call, offset),
	turnRestoreSupport: (id) => invoke('turnRestoreSupport', id),
	rewindCode: (id, before) => invoke('rewindCode', id, before),
	prepareRewind: (id, before) => invoke('prepareRewind', id, before),
	switchRewind: (id, rewind) => invoke('switchRewind', id, rewind),
	listCommands: (projectId, id) => invoke('listCommands', projectId, id),
	listMentions: (projectId, id) => invoke('listMentions', projectId, id),
	compactConversation: (id, instructions) => invoke('compactConversation', id, instructions),
	undoPreview: (id, turnId, options) => invoke('undoPreview', id, turnId, options),
	undoTurn: (id, turnId, planToken, options) => invoke('undoTurn', id, turnId, planToken, options),
	draft: (id) => invoke('draft', id),
	saveDraft: (id, draft) => invoke('saveDraft', id, draft),
	draftSettings: (owner) => invoke('draftSettings', owner),
	saveDraftSettings: (owner, value) => invoke('saveDraftSettings', owner, value),
	cancel: (id) => invoke('cancel', id),
	takeQueued: (id, itemId) => invoke('takeQueued', id, itemId),
	withdrawLiveInput: (id, inputId) => invoke('withdrawLiveInput', id, inputId),
	removeQueued: (id, itemId) => invoke('removeQueued', id, itemId),
	moveQueued: (id, itemId, beforeId) => invoke('moveQueued', id, itemId, beforeId),
	sendNow: (id, itemId) => invoke('sendNow', id, itemId),
	resumeQueued: (id) => invoke('resumeQueued', id),
	runInBackground: (id, itemId) => invoke('runInBackground', id, itemId),
	runShellCommand: (id, command, runId, worktree) =>
		invoke('runShellCommand', id, command, runId, worktree),
	stopShellCommand: (id, runId) => invoke('stopShellCommand', id, runId),
	dropReplacement: (id, messageId) => invoke('dropReplacement', id, messageId),
	updateQueued: (id, itemId, prompt, command) =>
		invoke('updateQueued', id, itemId, prompt, command),
	holdQueued: (id, itemId, held, unsaved) => invoke('holdQueued', id, itemId, held, unsaved),
	respondPermission: (id, request, response) => invoke('respondPermission', id, request, response),
	allowPermissionFolder: (id, request) => invoke('allowPermissionFolder', id, request),
	answerQuestion: (id, request, response) => invoke('answerQuestion', id, request, response),
	secretPrompts: (id) => invoke('secretPrompts', id),
	answerSecret: (id, request, answer) => invoke('answerSecret', id, request, answer),
	revokeComputerApp: (id, app) => invoke('revokeComputerApp', id, app),
	computerAllowedApps: () => invoke('computerAllowedApps'),
	removeComputerAllowedApp: (app) => invoke('removeComputerAllowedApp', app),
	browserAllowedSites: () => invoke('browserAllowedSites'),
	browserHistory: (request) => invoke('browserHistory', request),
	removeBrowserAllowedSite: (origin) => invoke('removeBrowserAllowedSite', origin),
	removeConversationAllow: (id, key) => invoke('removeConversationAllow', id, key),
	jobs: (id) => invoke('jobs', id),
	backgroundWorkStatuses: () => invoke('backgroundWorkStatuses'),
	refreshTasks: (id) => invoke('refreshTasks', id),
	listAgents: (id) => invoke('listAgents', id),
	threadMarks: (projectId) => invoke('threadMarks', projectId),
	markThread: (projectId, name, change) => invoke('markThread', projectId, name, change),
	agentSupport: (id) => invoke('agentSupport', id),
	readAgent: (id, child, cursor) => invoke('readAgent', id, child, cursor),
	stopAgent: (id, child) => invoke('stopAgent', id, child),
	setThreadPaused: (id, child, paused) => invoke('setThreadPaused', id, child, paused),
	agentMessageSupport: (id) => invoke('agentMessageSupport', id),
	sendAgent: (id, child, message) => invoke('sendAgent', id, child, message),
	readJob: (id, job) => invoke('readJob', id, job),
	contextUsage: (id, detail) => invoke('contextUsage', id, detail),
	setAutoCompact: (id, provider, model, value) =>
		invoke('setAutoCompact', id, provider, model, value),
	stopJob: (id, job) => invoke('stopJob', id, job),
	skipWorkflowAgent: (id, runId, index) => invoke('skipWorkflowAgent', id, runId, index),
	updateState: () => invoke('updateState'),
	updateInfo: () => invoke('updateInfo'),
	checkForUpdate: () => invoke('checkForUpdate'),
	checkForUpdateByHand: () => invoke('checkForUpdateByHand'),
	downloadUpdate: () => invoke('downloadUpdate'),
	installUpdate: (options) => invoke('installUpdate', options),
	cancelUpdateInstall: () => invoke('cancelUpdateInstall'),
	reportUiBusy: (busy) => invoke('reportUiBusy', busy),
	terminals: () => invoke('terminals'),
	terminalAvailability: (projectId) => invoke('terminalAvailability', projectId),
	osState: () => invoke('osState'),
	saveNotificationSound: (wav) => invoke('saveNotificationSound', wav),
	openNotificationSettings: () => invoke('openNotificationSettings'),
	browserData: () => invoke('browserData'),
	clearBrowserData: (kinds) => invoke('clearBrowserData', kinds),
	exportPreview: (range) => invoke('exportPreview', range),
	exportRun: (range) => invoke('exportRun', range),
	exportCancel: () => invoke('exportCancel'),
	exportShow: (path) => invoke('exportShow', path),
	onExportProgress: (listener) => {
		const handler = (_event: unknown, progress: ExportProgress) => listener(progress)
		ipcRenderer.on('namzu:export-progress', handler)
		return () => ipcRenderer.removeListener('namzu:export-progress', handler)
	},
	revealToolServerLog: (name) => invoke('revealToolServerLog', name),
	revealToolServerConfig: () => invoke('revealToolServerConfig'),
	storageUsage: () => invoke('storageUsage'),
	projectUsage: (id) => invoke('projectUsage', id),
	projectAccess: (id) => invoke('projectAccess', id),
	setProjectComputer: (id, on) => invoke('setProjectComputer', id, on),
	chooseProjectFolder: (id) => invoke('chooseProjectFolder', id),
	grantProjectFolder: (id, path) => invoke('grantProjectFolder', id, path),
	allowProjectFolder: (id, path) => invoke('allowProjectFolder', id, path),
	setProjectStart: (id, value) => invoke('setProjectStart', id, value),
	removeProjectFolder: (id, path) => invoke('removeProjectFolder', id, path),
	projectPaused: (id) => invoke('projectPaused', id),
	projectThreadWork: (id) => invoke('projectThreadWork', id),
	pauseProject: (id) => invoke('pauseProject', id),
	resumeProject: (id) => invoke('resumeProject', id),
	clearStorage: (id) => invoke('clearStorage', id),
	trustedFolders: () => invoke('trustedFolders'),
	removeTrustedFolder: (path) => invoke('removeTrustedFolder', path),
	startNewTrustedFolders: () => invoke('startNewTrustedFolders'),
	takePendingEntries: (only) => invoke('takePendingEntries', only),
	holdQuickEntries: (entries) => invoke('holdQuickEntries', entries),
	takeScheduledRunNotices: (handled?: string) => invoke('takeScheduledRunNotices', handled),
	terminalShells: () => invoke('terminalShells'),
	openTerminal: (request) => invoke('openTerminal', request),
	attachTerminal: (tabId, viewerId, options) => invoke('attachTerminal', tabId, viewerId, options),
	detachTerminal: (tabId, viewerId) => invoke('detachTerminal', tabId, viewerId),
	showTerminal: (tabId) => invoke('showTerminal', tabId),
	writeTerminal: (tabId, viewerId, data) => invoke('writeTerminal', tabId, viewerId, data),
	resizeTerminal: (tabId, viewerId, cols, rows) =>
		invoke('resizeTerminal', tabId, viewerId, cols, rows),
	closeTerminal: (tabId) => invoke('closeTerminal', tabId),
	onTerminalEvent: (listener) => {
		const handler = (_event: unknown, data: TerminalEvent) => listener(data)
		ipcRenderer.on('namzu:terminal-event', handler)
		return () => ipcRenderer.removeListener('namzu:terminal-event', handler)
	},
	engineDelivery: () => invoke('engineDelivery'),
	useOwnEngine: () => invoke('useOwnEngine'),
	switchEngineNow: (options?: { confirmed?: boolean }) => invoke('switchEngineNow', options),
	onEngineDelivery: (listener) => {
		const handler = (_event: unknown, view: EngineDeliveryView) => listener(view)
		ipcRenderer.on('namzu:engine-delivery', handler)
		return () => ipcRenderer.removeListener('namzu:engine-delivery', handler)
	},
	engineUpdates: () => invoke('engineUpdates'),
	checkEngineUpdates: () => invoke('checkEngineUpdates'),
	documentRuntimeStatus: (request) => invoke('documentRuntimeStatus', request),
	bundledProgramsStatus: () => invoke('bundledProgramsStatus'),
	updateEngine: (request) => invoke('updateEngine', request),
	installEngine: (request) => invoke('installEngine', request),
	claimEngineUpdateAnnouncements: () => invoke('claimEngineUpdateAnnouncements'),
	onEngineUpdates: (listener) => {
		const handler = (_event: unknown, state: EngineUpdatesState) => listener(state)
		ipcRenderer.on('namzu:engine-updates', handler)
		return () => ipcRenderer.removeListener('namzu:engine-updates', handler)
	},
	onEngineUpdateNotice: (listener) => {
		const handler = (_event: unknown, notice: EngineUpdateNotice) => listener(notice)
		ipcRenderer.on('namzu:engine-update-notice', handler)
		return () => ipcRenderer.removeListener('namzu:engine-update-notice', handler)
	},
	onUpdateState: (listener) => {
		const handler = (_event: unknown, state: UpdateState) => listener(state)
		ipcRenderer.on('namzu:update-state', handler)
		return () => ipcRenderer.removeListener('namzu:update-state', handler)
	},
	onEvent: (listener) => {
		const handler = (_event: unknown, data: DesktopEvent) => listener(data)
		ipcRenderer.on('namzu:event', handler)
		return () => ipcRenderer.removeListener('namzu:event', handler)
	},
}
// Main says whether this window has the keyboard; the styles mute the accents of one that does not.
ipcRenderer.on('namzu:window-active', (_event, active: unknown) => {
	document.documentElement?.toggleAttribute('data-window-inactive', active === false)
})
ipcRenderer.on('namzu:window-full-screen', (_event, full: unknown) => {
	document.documentElement?.toggleAttribute('data-window-full-screen', full === true)
})
contextBridge.exposeInMainWorld('namzu', api)
// Report failures without transferring error text, stacks, URLs or page content.
window.addEventListener('error', (event) => {
	// The browser's own "ResizeObserver loop completed with undelivered notifications" is not a failure.
	if (typeof event.message === 'string' && event.message.startsWith('ResizeObserver loop')) return
	ipcRenderer.send('namzu:rendererDiagnostic', {
		reason:
			event.error instanceof TypeError
				? 'type-error'
				: event.error instanceof ReferenceError
					? 'reference-error'
					: undefined,
		line: event.lineno,
		column: event.colno,
	})
})
window.addEventListener('unhandledrejection', () =>
	ipcRenderer.send('namzu:rendererDiagnostic', {
		reason: 'unhandled-rejection',
	}),
)
