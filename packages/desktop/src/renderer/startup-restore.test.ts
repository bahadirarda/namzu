import { afterEach, describe, expect, it } from 'vitest'
import type { DesktopBoot } from '../shared/protocol.js'
import {
	adoptBoot,
	boxGoesOn,
	launchSeed,
	opensBeforeList,
	rememberSidebar,
	restoreDecision,
	settleLaunchSeed,
	sidebarSeed,
} from './startup-restore.js'

const base = {
	startupHome: false,
	activeTabId: 'tab',
	restoring: true,
	failed: false,
}

describe('restoreDecision', () => {
	it('restores while a saved tab is coming back, whatever its folder is doing', () => {
		expect(restoreDecision(base)).toBe('restore')
		expect(restoreDecision({ ...base, tabProject: { status: 'connecting', trusted: false } })).toBe(
			'restore',
		)
		expect(restoreDecision({ ...base, tabProject: { status: 'ready', trusted: true } })).toBe(
			'restore',
		)
	})
	it('shows home when the person chose to start there', () => {
		expect(restoreDecision({ ...base, startupHome: true })).toBe('home')
	})
	it('shows home when there is nothing to restore or the restore is over', () => {
		expect(restoreDecision({ ...base, activeTabId: '' })).toBe('home')
		expect(restoreDecision({ ...base, restoring: false })).toBe('home')
	})
	it('draws the conversation itself for every read after the first restore', () => {
		expect(restoreDecision({ ...base, restored: true })).toBe('home')
		expect(
			restoreDecision({
				...base,
				restored: true,
				tabProject: { status: 'ready', trusted: true },
			}),
		).toBe('home')
		expect(restoreDecision({ ...base, restored: false })).toBe('restore')
	})
	it('leaves a box that is in use on screen while its tab is read', () => {
		expect(restoreDecision({ ...base, boxInUse: true })).toBe('home')
	})
	it('lets the ordinary screens explain a restore that cannot finish', () => {
		expect(restoreDecision({ ...base, failed: true })).toBe('home')
		expect(restoreDecision({ ...base, tabProject: { status: 'error', trusted: true } })).toBe(
			'home',
		)
		expect(restoreDecision({ ...base, tabProject: { status: 'ready', trusted: false } })).toBe(
			'home',
		)
	})
})

describe('boxGoesOn', () => {
	const chat = {
		activeTabId: 'chat',
		sessionId: '',
		arriving: '',
		read: '',
		picked: '',
		failed: false,
	}
	it('goes on from the home of a new project to its chat', () => {
		expect(boxGoesOn({ ...chat, arriving: 'chat' })).toBe(true)
		expect(boxGoesOn({ ...chat, sessionId: 'chat', read: 'chat' })).toBe(true)
	})
	it('waits for a saved tab, and for another conversation that is opened', () => {
		expect(boxGoesOn(chat)).toBe(false)
		expect(boxGoesOn({ ...chat, sessionId: 'chat' })).toBe(false)
		expect(boxGoesOn({ ...chat, sessionId: 'other', read: 'other' })).toBe(false)
	})
	it('takes words for a picked conversation, once it is the one shown', () => {
		// The box of the conversation in front before never takes words for the one picked.
		expect(boxGoesOn({ ...chat, sessionId: 'other', picked: 'chat' })).toBe(false)
		expect(boxGoesOn({ ...chat, picked: 'chat' })).toBe(false)
		expect(boxGoesOn({ ...chat, sessionId: 'chat', read: 'other', picked: 'chat' })).toBe(true)
		expect(boxGoesOn({ ...chat, sessionId: 'chat', picked: 'chat', failed: true })).toBe(false)
	})
	it('stops for a read that failed', () => {
		expect(boxGoesOn({ ...chat, sessionId: 'chat', read: 'chat', failed: true })).toBe(false)
	})
	it('is not in use where no tab is in front', () => {
		expect(boxGoesOn({ ...chat, activeTabId: '' })).toBe(false)
	})
})

describe('launch seed', () => {
	afterEach(() => adoptBoot(undefined))
	const boot = (launch: boolean): DesktopBoot => ({
		launch,
		settings: {
			newConversationModel: null,
			commandShortcuts: {},
			composerEnter: 'enter',
			followUpBehavior: 'steer',
			startup: 'continue',
			retrustOnConfigChange: true,
			spellCheck: true,
			autoDownloadUpdates: true,
			keepEngineUpToDate: true,
			terminalShell: 'auto',
			restoreTerminals: true,
			scheduleBackground: true,
			screenRecording: true,
			screenRecordingVoice: false,
			screenTaskReplies: false,
			screenTaskNotch: false,
			screenTaskFullAccess: false,
			screenTaskContinuousVoice: true,
			hardwareAcceleration: true,
			attentionSignals: true,
			responseFont: 'match',
			transcriptTextSize: 'medium',
			transcriptWidth: 'narrow',
			transcriptDetail: 'commands',
			motion: 'system',
			homeScene: 'observatory',
			autoDismissPopups: true,
			confirmMoveConversation: true,
			commitInstructions: '',
			createDraftPullRequests: true,
			lightCodeTheme: 'default',
			darkCodeTheme: 'default',
			codeFont: '',
			projectsFolder: '',
			codeFontSize: 13,
			virtualizeConversations: true,
			notifyPermission: 'banner',
			notifyQuestion: 'banner',
			notifyTaskComplete: 'banner',
			notifyError: 'banner',
			notifyLongReplySeconds: 30,
			notificationSound: 'system',
			showConversationTabs: false,
			runOnStartup: false,
			systemTray: true,
			keepAwakeAppOpen: false,
			keepAwakeWhileWorking: true,
			keepAwakeOnBattery: true,
			pauseOnMetered: true,
			alwaysUseBundledNode: false,
			quickEntryShortcut: 'Ctrl+Alt+N',
			dictationShortcut: 'ctrl-d',
			voiceInputWay: 'dictate',
			voiceShortcut: '',
			autoOpenFiles: true,
			browserCookies: 'quit',
			typeToWrite: true,
			installUpdatesWhenIdle: false,
			openFilesIn: '',
			appZoom: 100,
			contrast: 'system',
			agentBrowser: 'pane',
			openLinksInBrowser: true,
			openLocalLinksInBrowser: true,
			lastSettingsSection: 'general',
		},
		workspace: {} as DesktopBoot['workspace'],
		projects: [],
		conversations: [],
	})
	it('is available to the launch commit only, once settled it is gone', () => {
		adoptBoot(boot(true))
		expect(launchSeed()).toBeDefined()
		expect(launchSeed()).toBeDefined() // StrictMode renders twice
		settleLaunchSeed()
		expect(launchSeed()).toBeUndefined()
	})
	it('is never offered to a window that did not launch with the app', () => {
		adoptBoot(boot(false))
		expect(launchSeed()).toBeUndefined()
		adoptBoot(undefined)
		expect(launchSeed()).toBeUndefined()
	})
})

describe('sidebar seed', () => {
	afterEach(() => adoptBoot(undefined))
	const boot = (launch: boolean): DesktopBoot => ({
		launch,
		settings: {
			newConversationModel: null,
			commandShortcuts: {},
			composerEnter: 'enter',
			followUpBehavior: 'steer',
			startup: 'continue',
			retrustOnConfigChange: true,
			spellCheck: true,
			autoDownloadUpdates: true,
			keepEngineUpToDate: true,
			terminalShell: 'auto',
			restoreTerminals: true,
			scheduleBackground: true,
			screenRecording: true,
			screenRecordingVoice: false,
			screenTaskReplies: false,
			screenTaskNotch: false,
			screenTaskFullAccess: false,
			screenTaskContinuousVoice: true,
			hardwareAcceleration: true,
			attentionSignals: true,
			responseFont: 'match',
			transcriptTextSize: 'medium',
			transcriptWidth: 'narrow',
			transcriptDetail: 'commands',
			motion: 'system',
			homeScene: 'observatory',
			autoDismissPopups: true,
			confirmMoveConversation: true,
			commitInstructions: '',
			createDraftPullRequests: true,
			lightCodeTheme: 'default',
			darkCodeTheme: 'default',
			codeFont: '',
			projectsFolder: '',
			codeFontSize: 13,
			virtualizeConversations: true,
			notifyPermission: 'banner',
			notifyQuestion: 'banner',
			notifyTaskComplete: 'banner',
			notifyError: 'banner',
			notifyLongReplySeconds: 30,
			notificationSound: 'system',
			showConversationTabs: false,
			runOnStartup: false,
			systemTray: true,
			keepAwakeAppOpen: false,
			keepAwakeWhileWorking: true,
			keepAwakeOnBattery: true,
			pauseOnMetered: true,
			alwaysUseBundledNode: false,
			quickEntryShortcut: 'Ctrl+Alt+N',
			dictationShortcut: 'ctrl-d',
			voiceInputWay: 'dictate',
			voiceShortcut: '',
			autoOpenFiles: true,
			browserCookies: 'quit',
			typeToWrite: true,
			installUpdatesWhenIdle: false,
			openFilesIn: '',
			appZoom: 100,
			contrast: 'system',
			agentBrowser: 'pane',
			openLinksInBrowser: true,
			openLocalLinksInBrowser: true,
			lastSettingsSection: 'general',
		},
		workspace: {} as DesktopBoot['workspace'],
		projects: [{ id: 'p', path: '/p', name: 'p', trusted: true, status: 'ready' }],
		conversations: [],
		collapsedSections: ['projects'],
		sidebar: { v: 1, pals: [], conversations: [], expandedProjects: ['p'] },
	})
	it('is offered to a reloaded window too, with the folds and the picture', () => {
		adoptBoot(boot(false))
		expect(launchSeed()).toBeUndefined()
		expect(sidebarSeed()?.projects.map((item) => item.id)).toEqual(['p'])
		expect(sidebarSeed()?.collapsedSections).toEqual(['projects'])
		expect(sidebarSeed()?.snapshot?.expandedProjects).toEqual(['p'])
	})
	it('follows what a pane last drew, so a pane that mounts later starts from it', () => {
		adoptBoot(boot(true))
		rememberSidebar({ collapsedSections: [] })
		expect(sidebarSeed()?.collapsedSections).toEqual([])
		expect(sidebarSeed()?.projects).toHaveLength(1)
	})
	it('has the pins, the marks, the icons and the projects put away from the first frame', () => {
		const marks = {
			projectPins: ['/work/a'],
			archivedProjects: ['p2'],
			projectIcons: { p1: { name: 'book' as const, color: 'blue' as const } },
			unread: { ids: ['c1'], sequence: 4 },
		}
		adoptBoot({ ...boot(true), ...marks })
		expect(sidebarSeed()).toMatchObject(marks)
	})
	it('is absent when main did not answer', () => {
		adoptBoot(undefined)
		expect(sidebarSeed()).toBeUndefined()
	})
})

describe('opensBeforeList', () => {
	const saved = {
		id: 'blank',
		projectId: 'app',
		title: 'New conversation',
		updatedAt: '2026-10-05T00:00:00.000Z',
		unsent: true as const,
	}
	const folder = {
		id: 'app',
		path: '/work/app',
		name: 'app',
		status: 'ready' as const,
		trusted: true,
	}
	it('opens a saved conversation in a connected and trusted folder', () => {
		expect(opensBeforeList(saved, folder)).toBe(true)
		expect(opensBeforeList({ ...saved, unsent: undefined }, folder)).toBe(true)
	})
	it('waits for the list for anything else, so that each keeps its own screen', () => {
		expect(opensBeforeList(undefined, folder)).toBe(false)
		expect(opensBeforeList({ ...saved, palId: 'pal' }, folder)).toBe(false)
		expect(opensBeforeList(saved, undefined)).toBe(false)
		expect(opensBeforeList(saved, { ...folder, trusted: false })).toBe(false)
		expect(opensBeforeList(saved, { ...folder, status: 'connecting' })).toBe(false)
		expect(opensBeforeList(saved, { ...folder, status: 'error' })).toBe(false)
		expect(opensBeforeList(saved, { ...folder, missing: true })).toBe(false)
	})
})
