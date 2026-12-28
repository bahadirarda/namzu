import { describe, expect, it } from 'vitest'
import { MINI_WINDOW_SHORTCUT } from './settings-catalogue.js'
import {
	DEFAULT_DESKTOP_SETTINGS,
	desktopSettingsPatch,
	isSettingsSection,
	storedDesktopSettings,
} from './settings-protocol.js'

it('accepts only known keys with valid values in a change', () => {
	expect(desktopSettingsPatch({})).toEqual({})
	expect(desktopSettingsPatch({ startup: 'home', retrustOnConfigChange: false })).toEqual({
		startup: 'home',
		retrustOnConfigChange: false,
	})
	for (const bad of [
		undefined,
		null,
		[],
		'home',
		{ startup: 'HOME' },
		{ startup: true },
		{ autoDownloadUpdates: 'true' },
		{ keepEngineUpToDate: 'yes' },
		{ terminalShell: 'zsh' },
		{ restoreTerminals: 'yes' },
		{ screenTaskContinuousVoice: 'false' },
		{ screenTaskNotch: 1 },
		{ unknown: 1 },
		{ __proto__: { startup: 'home' }, constructor: 1 },
	])
		expect(() => desktopSettingsPatch(bad)).toThrow()
})

it('reads a stored file entry by entry and ignores what it does not know', () => {
	expect(storedDesktopSettings(undefined)).toEqual(DEFAULT_DESKTOP_SETTINGS)
	expect(storedDesktopSettings([])).toEqual(DEFAULT_DESKTOP_SETTINGS)
	expect(
		storedDesktopSettings({
			version: 1,
			startup: 'home',
			retrustOnConfigChange: 0,
			autoDownloadUpdates: false,
			keepEngineUpToDate: true,
			future: 'x',
		}),
	).toEqual({
		newConversationModel: null,
		commandShortcuts: {},
		startup: 'home',
		retrustOnConfigChange: true,
		autoDownloadUpdates: false,
		keepEngineUpToDate: true,
		terminalShell: 'auto',
		restoreTerminals: true,
		scheduleBackground: true,
		screenRecording: true,
		screenRecordingVoice: false,
		screenTaskReplies: false,
		screenTaskNotch: false,
		screenTaskFullAccess: true,
		screenTaskContinuousVoice: true,
		screenTaskVoiceSounds: true,
		screenTaskVoiceSource: 'ask',
		screenTaskVoiceShares: false,
		screenTaskVoiceScreens: 'ask',
		voiceHistoryRecall: false,
		microphone: '',
		controlBarShortcut: 'Ctrl+Alt+B',
		controlStopShortcut: 'Super+Shift+.',
		controlVoiceShortcut: '',
		hardwareAcceleration: true,
		attentionSignals: true,
		notifyPermission: 'banner',
		notifyQuestion: 'banner',
		notifyTaskComplete: 'banner',
		notifyError: 'banner',
		notifyLongReplySeconds: 30,
		notificationSound: 'system',
		showConversationTabs: false,
		responseFont: 'match',
		transcriptTextSize: 'medium',
		transcriptWidth: 'narrow',
		miniWindowShortcut: MINI_WINDOW_SHORTCUT,
		motion: 'system',
		homeScene: 'observatory',
		autoDismissPopups: true,
		confirmMoveConversation: true,
		lightCodeTheme: 'default',
		darkCodeTheme: 'default',
		codeFont: '',
		projectsFolder: '',
		codeFontSize: 13,
		virtualizeConversations: true,
		runOnStartup: false,
		systemTray: true,
		keepAwakeAppOpen: false,
		keepAwakeWhileWorking: true,
		keepAwakeOnBattery: true,
		pauseOnMetered: true,
		alwaysUseBundledNode: false,
		quickEntryShortcut: 'Ctrl+Alt+N',
		dictationShortcut: 'ctrl-d',
		dictateAnywhereShortcut: '',
		dictateAnywhereHoldKey: 'off',
		dictationCleanup: false,
		dictationMutesSound: true,
		dictationWords: [],
		voiceInputWay: 'dictate',
		voiceShortcut: '',
		autoOpenFiles: true,
		browserCookies: 'conversation',
		agentBrowser: 'pane',
		openLinksInBrowser: true,
		openLocalLinksInBrowser: true,
		appZoom: 100,
		contrast: 'system',
		commitInstructions: '',
		createDraftPullRequests: true,
		composerEnter: 'enter',
		followUpBehavior: 'steer',
		installUpdatesWhenIdle: false,
		openFilesIn: '',
		speaker: '',
		spellCheck: true,
		transcriptDetail: 'commands',
		typeToWrite: true,
		lastSettingsSection: 'general',
	})
})

it('keeps what was remembered about live voice, and drops a value it cannot read', () => {
	const kept = {
		microphone: 'Desk microphone',
		screenTaskVoiceSource: 'plan',
		screenTaskVoiceShares: true,
		screenTaskVoiceScreens: 'one',
		screenTaskVoiceSounds: false,
		voiceHistoryRecall: true,
	} as const
	expect(storedDesktopSettings(kept)).toMatchObject(kept)
	expect(desktopSettingsPatch(kept)).toEqual(kept)
	for (const bad of [
		{ microphone: 3 },
		{ screenTaskVoiceSource: 'cloud' },
		{ screenTaskVoiceShares: 'yes' },
		{ screenTaskVoiceScreens: 'two' },
		{ voiceHistoryRecall: 1 },
		{ controlStopShortcut: true },
	]) {
		expect(() => desktopSettingsPatch(bad), JSON.stringify(bad)).toThrow()
		expect(storedDesktopSettings(bad), JSON.stringify(bad)).toEqual(DEFAULT_DESKTOP_SETTINGS)
	}
})

it('documents the defaults the spec names', () => {
	expect(DEFAULT_DESKTOP_SETTINGS).toEqual({
		newConversationModel: null,
		commandShortcuts: {},
		startup: 'continue',
		retrustOnConfigChange: true,
		autoDownloadUpdates: true,
		keepEngineUpToDate: true,
		terminalShell: 'auto',
		restoreTerminals: true,
		scheduleBackground: true,
		screenRecording: true,
		screenRecordingVoice: false,
		screenTaskReplies: false,
		screenTaskNotch: false,
		screenTaskFullAccess: true,
		screenTaskContinuousVoice: true,
		screenTaskVoiceSounds: true,
		screenTaskVoiceSource: 'ask',
		screenTaskVoiceShares: false,
		screenTaskVoiceScreens: 'ask',
		voiceHistoryRecall: false,
		microphone: '',
		controlBarShortcut: 'Ctrl+Alt+B',
		controlStopShortcut: 'Super+Shift+.',
		controlVoiceShortcut: '',
		hardwareAcceleration: true,
		attentionSignals: true,
		notifyPermission: 'banner',
		notifyQuestion: 'banner',
		notifyTaskComplete: 'banner',
		notifyError: 'banner',
		notifyLongReplySeconds: 30,
		notificationSound: 'system',
		showConversationTabs: false,
		responseFont: 'match',
		transcriptTextSize: 'medium',
		transcriptWidth: 'narrow',
		miniWindowShortcut: MINI_WINDOW_SHORTCUT,
		motion: 'system',
		homeScene: 'observatory',
		autoDismissPopups: true,
		confirmMoveConversation: true,
		lightCodeTheme: 'default',
		darkCodeTheme: 'default',
		codeFont: '',
		projectsFolder: '',
		codeFontSize: 13,
		virtualizeConversations: true,
		runOnStartup: false,
		systemTray: true,
		keepAwakeAppOpen: false,
		keepAwakeWhileWorking: true,
		keepAwakeOnBattery: true,
		pauseOnMetered: true,
		alwaysUseBundledNode: false,
		quickEntryShortcut: 'Ctrl+Alt+N',
		dictationShortcut: 'ctrl-d',
		dictateAnywhereShortcut: '',
		dictateAnywhereHoldKey: 'off',
		dictationCleanup: false,
		dictationMutesSound: true,
		dictationWords: [],
		voiceInputWay: 'dictate',
		voiceShortcut: '',
		autoOpenFiles: true,
		browserCookies: 'conversation',
		agentBrowser: 'pane',
		openLinksInBrowser: true,
		openLocalLinksInBrowser: true,
		appZoom: 100,
		contrast: 'system',
		commitInstructions: '',
		createDraftPullRequests: true,
		composerEnter: 'enter',
		followUpBehavior: 'steer',
		installUpdatesWhenIdle: false,
		openFilesIn: '',
		speaker: '',
		spellCheck: true,
		transcriptDetail: 'commands',
		typeToWrite: true,
		lastSettingsSection: 'general',
	})
})

it('knows the sections, the Desktop app one among them', () => {
	for (const section of [
		'general',
		'projects',
		'appearance',
		'your-namzu',
		'capabilities',
		'about',
		'desktop',
		'terminal',
	])
		expect(isSettingsSection(section)).toBe(true)
	expect(isSettingsSection('plugins')).toBe(true)
	// The old name of that page redirects to it (settings-sections.test.ts).
	expect(isSettingsSection('extensions')).toBe(false)
	// The pages that were split are no longer sections; their ids redirect (settings-sections.test.ts).
	for (const old of ['agent', 'tools', 'telemetry', 'updates', 'speech'])
		expect(isSettingsSection(old)).toBe(false)
	expect(isSettingsSection(undefined)).toBe(false)
})

it('reads past the voice agreement an older build saved, and refuses to write it', () => {
	// Full access is on until the person turns it off, and turning it off is kept.
	expect(DEFAULT_DESKTOP_SETTINGS.screenTaskFullAccess).toBe(true)
	expect(storedDesktopSettings({ screenTaskFullAccess: false }).screenTaskFullAccess).toBe(false)
	expect(storedDesktopSettings({ screenTaskFullAccess: 'false' }).screenTaskFullAccess).toBe(true)
	const old = storedDesktopSettings({
		voiceInputAccepted: false,
		screenTaskVoiceSource: 'local',
		microphone: 'Studio Microphone',
	})
	expect(old).toEqual({
		...DEFAULT_DESKTOP_SETTINGS,
		screenTaskVoiceSource: 'local',
		microphone: 'Studio Microphone',
	})
	expect(() => desktopSettingsPatch({ voiceInputAccepted: true })).toThrow('Unknown setting.')
})

it('turns the attention signals on by default and round trips the choice', () => {
	expect(DEFAULT_DESKTOP_SETTINGS.attentionSignals).toBe(true)
	expect(desktopSettingsPatch({ attentionSignals: false })).toEqual({ attentionSignals: false })
	expect(() => desktopSettingsPatch({ attentionSignals: 'no' })).toThrow()
	expect(storedDesktopSettings({ attentionSignals: false }).attentionSignals).toBe(false)
	expect(storedDesktopSettings({ attentionSignals: 'x' }).attentionSignals).toBe(true)
})

it('names the notification defaults: every level a banner, 30 seconds, sound none', () => {
	expect(DEFAULT_DESKTOP_SETTINGS).toMatchObject({
		notifyPermission: 'banner',
		notifyQuestion: 'banner',
		notifyTaskComplete: 'banner',
		notifyError: 'banner',
		notifyLongReplySeconds: 30,
		notificationSound: 'system',
		showConversationTabs: false,
	})
	expect(desktopSettingsPatch({ notificationSound: 'system' })).toEqual({
		notificationSound: 'system',
	})
	expect(() => desktopSettingsPatch({ notifyTaskComplete: 'yes' })).toThrow()
	expect(() => desktopSettingsPatch({ notifyFinished: true })).toThrow('Unknown setting.')
	expect(storedDesktopSettings({ notificationSound: 'x', notifyError: 'off' })).toMatchObject({
		notificationSound: 'system',
		showConversationTabs: false,
		notifyError: 'off',
	})
})

it('remembers the section Settings was last on, and ignores anything that is not one', () => {
	expect(DEFAULT_DESKTOP_SETTINGS.lastSettingsSection).toBe('general')
	expect(desktopSettingsPatch({ lastSettingsSection: 'appearance' })).toEqual({
		lastSettingsSection: 'appearance',
	})
	expect(() => desktopSettingsPatch({ lastSettingsSection: 'extensions' })).toThrow()
	expect(storedDesktopSettings({ lastSettingsSection: 'about' }).lastSettingsSection).toBe('about')
	// A file saved while Settings had an Agent or Tools page opens the page that took its rows.
	expect(storedDesktopSettings({ lastSettingsSection: 'agent' }).lastSettingsSection).toBe(
		'your-namzu',
	)
	expect(storedDesktopSettings({ lastSettingsSection: 'tools' }).lastSettingsSection).toBe(
		'capabilities',
	)
	expect(storedDesktopSettings({ lastSettingsSection: 'updates' }).lastSettingsSection).toBe(
		'desktop',
	)
	expect(storedDesktopSettings({ lastSettingsSection: 'desktop' }).lastSettingsSection).toBe(
		'desktop',
	)
	expect(desktopSettingsPatch({ lastSettingsSection: 'desktop' })).toEqual({
		lastSettingsSection: 'desktop',
	})
	expect(storedDesktopSettings({ lastSettingsSection: 'nope' }).lastSettingsSection).toBe('general')
})

it('the system rows default as documented and load as the default from a file saved before they existed', () => {
	expect(DEFAULT_DESKTOP_SETTINGS).toMatchObject({
		runOnStartup: false,
		systemTray: true,
		keepAwakeAppOpen: false,
		keepAwakeWhileWorking: true,
		keepAwakeOnBattery: true,
		pauseOnMetered: true,
		alwaysUseBundledNode: false,
		quickEntryShortcut: 'Ctrl+Alt+N',
		dictationShortcut: 'ctrl-d',
		dictateAnywhereShortcut: '',
		dictateAnywhereHoldKey: 'off',
		dictationCleanup: false,
		dictationMutesSound: true,
		dictationWords: [],
		voiceInputWay: 'dictate',
		voiceShortcut: '',
	})
	const older = storedDesktopSettings({ startup: 'home', hardwareAcceleration: false })
	expect(older.systemTray).toBe(true)
	expect(older.runOnStartup).toBe(false)
	expect(older.pauseOnMetered).toBe(true)
	expect(storedDesktopSettings({ systemTray: 'yes', keepAwakeAppOpen: 1 }).systemTray).toBe(true)
	expect(desktopSettingsPatch({ runOnStartup: true, keepAwakeOnBattery: true })).toEqual({
		runOnStartup: true,
		keepAwakeOnBattery: true,
	})
	expect(() => desktopSettingsPatch({ systemTray: 'on' })).toThrow()
})

it('shortcut settings migrate from absent and refuse text that is not a shortcut', () => {
	const older = storedDesktopSettings({ startup: 'home' })
	expect(older.quickEntryShortcut).toBe('Ctrl+Alt+N')
	expect(older.dictationShortcut).toBe('ctrl-d')
	expect(older.voiceShortcut).toBe('')
	expect(storedDesktopSettings({ quickEntryShortcut: 'Shift+A' }).quickEntryShortcut).toBe(
		'Ctrl+Alt+N',
	)
	expect(storedDesktopSettings({ quickEntryShortcut: '' }).quickEntryShortcut).toBe('')
	expect(storedDesktopSettings({ dictationShortcut: 'ctrl-q' }).dictationShortcut).toBe('ctrl-d')
	expect(desktopSettingsPatch({ voiceShortcut: 'Alt+F9', dictationShortcut: 'off' })).toEqual({
		voiceShortcut: 'Alt+F9',
		dictationShortcut: 'off',
	})
	expect(() => desktopSettingsPatch({ voiceShortcut: 'Ctrl+' })).toThrow()
	// Speaking into another app has no key until a person sets one.
	expect(older.dictateAnywhereShortcut).toBe('')
	expect(desktopSettingsPatch({ dictateAnywhereShortcut: 'Ctrl+Alt+D' })).toEqual({
		dictateAnywhereShortcut: 'Ctrl+Alt+D',
	})
	expect(() => desktopSettingsPatch({ dictateAnywhereShortcut: 'D' })).toThrow()
	// Nor is any key watched to be held, and only the offered ones can be chosen.
	expect(older.dictateAnywhereHoldKey).toBe('off')
	expect(desktopSettingsPatch({ dictateAnywhereHoldKey: 'right-command' })).toEqual({
		dictateAnywhereHoldKey: 'right-command',
	})
	expect(() => desktopSettingsPatch({ dictateAnywhereHoldKey: 'left-command' })).toThrow()
})

describe('notifications saved as four switches', () => {
	it('loads a file from before the keys existed as the old defaults', () => {
		const settings = storedDesktopSettings({ startup: 'home' })
		expect(settings).toMatchObject({
			notifyPermission: 'banner',
			notifyQuestion: 'banner',
			notifyTaskComplete: 'banner',
			notifyError: 'banner',
			notifyLongReplySeconds: 30,
			notificationSound: 'system',
		})
	})

	it('maps an on switch to Banner and an off switch to Off', () => {
		const settings = storedDesktopSettings({
			notifyNeedsYou: true,
			notifyFailed: false,
			notifyFinished: false,
			notifySound: true,
		})
		expect(settings).toMatchObject({
			notifyPermission: 'banner',
			notifyQuestion: 'banner',
			notifyError: 'off',
			notifyTaskComplete: 'off',
			notificationSound: 'system',
		})
	})

	it('keeps the icon count of a person who only turned the banner off', () => {
		expect(storedDesktopSettings({ notifyNeedsYou: false }).notifyPermission).toBe('badge')
		expect(storedDesktopSettings({ notifyNeedsYou: false }).notifyQuestion).toBe('badge')
		expect(
			storedDesktopSettings({ notifyNeedsYou: false, attentionSignals: false }).notifyPermission,
		).toBe('off')
	})

	it('lets a saved new key win over an old switch, and rejects bad levels and times', () => {
		expect(
			storedDesktopSettings({ notifyNeedsYou: false, notifyPermission: 'banner' }).notifyPermission,
		).toBe('banner')
		expect(storedDesktopSettings({ notifyQuestion: 'loud' }).notifyQuestion).toBe('banner')
		expect(storedDesktopSettings({ notifyTaskComplete: 'badge' }).notifyTaskComplete).toBe('banner')
		expect(storedDesktopSettings({ notifyLongReplySeconds: 45 }).notifyLongReplySeconds).toBe(45)
		expect(storedDesktopSettings({ notifyLongReplySeconds: 2 }).notifyLongReplySeconds).toBe(30)
		expect(storedDesktopSettings({ notifyLongReplySeconds: 4000 }).notifyLongReplySeconds).toBe(30)
		expect(desktopSettingsPatch({ notifyQuestion: 'badge' })).toEqual({ notifyQuestion: 'badge' })
		expect(() => desktopSettingsPatch({ notifyError: 'badge' })).toThrow('Invalid setting value.')
		expect(() => desktopSettingsPatch({ notifyLongReplySeconds: 12.5 })).toThrow()
		expect(() => desktopSettingsPatch({ notificationSound: true })).toThrow()
	})
})

it('keeps the built-in browser rows: files that open by themselves, how long sign-ins last, where links go', () => {
	expect(DEFAULT_DESKTOP_SETTINGS).toMatchObject({
		autoOpenFiles: true,
		browserCookies: 'conversation',
		agentBrowser: 'pane',
		openLinksInBrowser: true,
		openLocalLinksInBrowser: true,
	})
	expect(
		desktopSettingsPatch({
			autoOpenFiles: false,
			browserCookies: 'restarts',
			openLinksInBrowser: false,
		}),
	).toEqual({ autoOpenFiles: false, browserCookies: 'restarts', openLinksInBrowser: false })
	for (const scope of ['quit', 'restarts', 'conversation'])
		expect(desktopSettingsPatch({ browserCookies: scope })).toEqual({ browserCookies: scope })
	for (const bad of [
		{ browserCookies: 'forever' },
		{ autoOpenFiles: 'yes' },
		{ openLinksInBrowser: 1 },
	])
		expect(() => desktopSettingsPatch(bad)).toThrow('Invalid setting value.')
	expect(storedDesktopSettings({ browserCookies: 'forever', autoOpenFiles: 'no' })).toMatchObject({
		browserCookies: 'conversation',
		autoOpenFiles: true,
	})
})

it("keeps each conversation's sign-ins apart until the person picks another scope", () => {
	expect(DEFAULT_DESKTOP_SETTINGS.browserCookies).toBe('conversation')
})
