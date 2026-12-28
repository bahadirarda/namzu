import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MINI_WINDOW_SHORTCUT } from '../shared/settings-catalogue.js'
import { DEFAULT_DESKTOP_SETTINGS } from '../shared/settings-protocol.js'
import { DesktopSettingsStore } from './desktop-settings.js'

let directory: string
let file: string
beforeEach(() => {
	directory = mkdtempSync(join(tmpdir(), 'namzu-desktop-settings-'))
	file = join(directory, 'desktop-settings.json')
})
afterEach(() => {
	rmSync(directory, { recursive: true, force: true })
})

it('starts on the documented defaults without writing anything', () => {
	const onError = vi.fn()
	const store = new DesktopSettingsStore({ file, onError })
	expect(store.get()).toEqual({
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
		screenTaskVoiceScreens: 'ask',
		screenTaskVoiceShares: false,
		screenTaskVoiceSounds: true,
		screenTaskVoiceSource: 'ask',
		controlBarShortcut: 'Ctrl+Alt+B',
		controlStopShortcut: 'Super+Shift+.',
		controlVoiceShortcut: '',
		microphone: '',
		voiceHistoryRecall: false,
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
	expect(onError).not.toHaveBeenCalled()
	expect(() => readFileSync(file)).toThrow()
})

it('validates a change, saves it atomically, and survives a restart', () => {
	const changes: unknown[] = []
	const store = new DesktopSettingsStore({
		file,
		onChange: (settings, previous) => changes.push([settings, previous]),
	})
	expect(store.set({ startup: 'home', autoDownloadUpdates: false })).toEqual({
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
		screenTaskVoiceScreens: 'ask',
		screenTaskVoiceShares: false,
		screenTaskVoiceSounds: true,
		screenTaskVoiceSource: 'ask',
		controlBarShortcut: 'Ctrl+Alt+B',
		controlStopShortcut: 'Super+Shift+.',
		controlVoiceShortcut: '',
		microphone: '',
		voiceHistoryRecall: false,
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
	expect(changes).toHaveLength(1)
	expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
		version: 1,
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
		motion: 'system',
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
		voiceShortcut: '',
		autoOpenFiles: true,
		browserCookies: 'conversation',
		agentBrowser: 'pane',
		openLinksInBrowser: true,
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
	// What the released app does not know it would drop on its next save, so it is beside.
	expect(JSON.parse(readFileSync(join(directory, 'desktop-settings-more.json'), 'utf8'))).toEqual({
		version: 1,
		openLocalLinksInBrowser: true,
		screenTaskReplies: false,
		screenTaskNotch: false,
		screenTaskFullAccess: true,
		screenTaskContinuousVoice: true,
		screenTaskVoiceScreens: 'ask',
		screenTaskVoiceShares: false,
		screenTaskVoiceSounds: true,
		screenTaskVoiceSource: 'ask',
		controlBarShortcut: 'Ctrl+Alt+B',
		controlStopShortcut: 'Super+Shift+.',
		controlVoiceShortcut: '',
		miniWindowShortcut: MINI_WINDOW_SHORTCUT,
		microphone: '',
		voiceInputWay: 'dictate',
		dictateAnywhereShortcut: '',
		dictateAnywhereHoldKey: 'off',
		dictationCleanup: false,
		dictationMutesSound: true,
		voiceHistoryRecall: false,
		homeScene: 'observatory',
	})
	expect(new DesktopSettingsStore({ file }).get()).toMatchObject({
		startup: 'home',
		autoDownloadUpdates: false,
		keepEngineUpToDate: true,
	})
})

it('does not notify or rewrite for a change that changes nothing', () => {
	const onChange = vi.fn()
	const store = new DesktopSettingsStore({ file, onChange })
	store.set({ startup: 'continue' })
	expect(onChange).not.toHaveBeenCalled()
	expect(() => readFileSync(file)).toThrow()
})

it('rejects unknown keys, wrong types and values outside the set, changing nothing', () => {
	const store = new DesktopSettingsStore({ file })
	for (const bad of [
		{ nope: true },
		{ startup: 'later' },
		{ retrustOnConfigChange: 'yes' },
		{ autoDownloadUpdates: 1 },
		null,
		[],
		'startup',
	])
		expect(() => store.set(bad)).toThrow()
	// A valid key beside an unknown one refuses the whole request.
	expect(() => store.set({ startup: 'home', extra: 1 })).toThrow('Unknown setting')
	expect(store.get()).toEqual(DEFAULT_DESKTOP_SETTINGS)
	expect(() => readFileSync(file)).toThrow()
})

it('sets a damaged file aside, and reads a hand-edited one entry by entry', () => {
	const onDamaged = vi.fn()
	writeFileSync(file, '{not json')
	expect(new DesktopSettingsStore({ file, onDamaged }).get()).toEqual(DEFAULT_DESKTOP_SETTINGS)
	expect(onDamaged).toHaveBeenCalledTimes(1)
	writeFileSync(
		file,
		JSON.stringify({ version: 1, startup: 'home', retrustOnConfigChange: 'nope', extra: 1 }),
	)
	expect(new DesktopSettingsStore({ file }).get()).toEqual({
		...DEFAULT_DESKTOP_SETTINGS,
		startup: 'home',
	})
})

it('keeps the old values and says why when the file cannot be written', () => {
	const onError = vi.fn()
	const onChange = vi.fn()
	// A regular file where the folder should be makes the write fail on every platform.
	const blocker = join(directory, 'blocker')
	writeFileSync(blocker, 'x')
	const store = new DesktopSettingsStore({
		file: join(blocker, 'settings.json'),
		onError,
		onChange,
	})
	expect(() => store.set({ startup: 'home' })).toThrow('could not save')
	expect(store.get().startup).toBe('continue')
	expect(onChange).not.toHaveBeenCalled()
	expect(onError).toHaveBeenCalledWith(expect.anything(), 'write')
})

it('moves a damaged file aside even when nobody listens', () => {
	writeFileSync(file, 'garbage')
	new DesktopSettingsStore({ file })
	expect(readFileSync(`${file}.bad`, 'utf8')).toBe('garbage')
})

it('sets a damaged file aside as .bad, starts on defaults and reports it once', () => {
	writeFileSync(file, '{"startup": "home",')
	const onDamaged = vi.fn()
	const onError = vi.fn()
	const store = new DesktopSettingsStore({ file, onDamaged, onError })
	expect(store.get()).toEqual({ ...DEFAULT_DESKTOP_SETTINGS })
	expect(onDamaged).toHaveBeenCalledExactlyOnceWith(true)
	expect(onError).not.toHaveBeenCalled()
	expect(readFileSync(`${file}.bad`, 'utf8')).toBe('{"startup": "home",')
	store.set({ startup: 'home' })
	expect(readFileSync(`${file}.bad`, 'utf8')).toBe('{"startup": "home",')
	expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ startup: 'home' })
})

it('sets aside a file that is valid JSON but not an object', () => {
	writeFileSync(file, '[1,2]')
	const onDamaged = vi.fn()
	new DesktopSettingsStore({ file, onDamaged })
	expect(onDamaged).toHaveBeenCalledWith(true)
	expect(readFileSync(`${file}.bad`, 'utf8')).toBe('[1,2]')
})

it('keeps a file with some bad entries: only the bad entries fall back', () => {
	writeFileSync(file, JSON.stringify({ version: 1, startup: 'home', restoreTerminals: 'yes' }))
	const onDamaged = vi.fn()
	const store = new DesktopSettingsStore({ file, onDamaged })
	expect(store.get()).toMatchObject({ startup: 'home', restoreTerminals: true })
	expect(onDamaged).not.toHaveBeenCalled()
})

it('saves the attention signals choice and reads it back after a restart', () => {
	const store = new DesktopSettingsStore({ file })
	expect(store.set({ attentionSignals: false }).attentionSignals).toBe(false)
	expect(new DesktopSettingsStore({ file }).get().attentionSignals).toBe(false)
	expect(() => store.set({ attentionSignals: 'off' })).toThrow()
})

it('reads older files and round trips a fixed new-conversation model', () => {
	writeFileSync(file, JSON.stringify({ version: 1, startup: 'home' }))
	const store = new DesktopSettingsStore({ file })
	expect(store.get()).toMatchObject({ startup: 'home', newConversationModel: null })
	const choice = { engine: 'namzu', provider: 'fixture', model: 'one', label: 'First' }
	store.set({ newConversationModel: choice })
	expect(new DesktopSettingsStore({ file }).get().newConversationModel).toEqual(choice)
	expect(() => store.set({ newConversationModel: { ...choice, model: '' } })).toThrow()
	store.set({ newConversationModel: null })
	expect(new DesktopSettingsStore({ file }).get().newConversationModel).toBeNull()
})

it('reads a stored Agent, Tools or Updates page as the page that took its rows, and rewrites it on the next change', () => {
	for (const [old, now] of [
		['agent', 'your-namzu'],
		['tools', 'capabilities'],
		['telemetry', 'privacy'],
		['updates', 'desktop'],
		['speech', 'desktop'],
	] as const) {
		writeFileSync(file, JSON.stringify({ lastSettingsSection: old }))
		const store = new DesktopSettingsStore({ file, onError: vi.fn() })
		expect(store.get().lastSettingsSection, old).toBe(now)
	}
	writeFileSync(file, JSON.stringify({ lastSettingsSection: 'agent' }))
	const store = new DesktopSettingsStore({ file, onError: vi.fn() })
	store.set({ lastSettingsSection: 'about' })
	expect(JSON.parse(readFileSync(file, 'utf8')).lastSettingsSection).toBe('about')
})

it('keeps what the released app does not know through a save that app makes', () => {
	const beside = join(directory, 'desktop-settings-more.json')
	new DesktopSettingsStore({ file }).set({
		screenTaskFullAccess: false,
		microphone: 'USB',
		voiceHistoryRecall: true,
		attentionSignals: false,
	})
	// The released app writes the settings file whole, with only the keys it knows.
	const main = JSON.parse(readFileSync(file, 'utf8'))
	writeFileSync(file, JSON.stringify({ ...main, attentionSignals: true }))
	expect(new DesktopSettingsStore({ file }).get()).toMatchObject({
		screenTaskFullAccess: false,
		microphone: 'USB',
		voiceHistoryRecall: true,
		attentionSignals: true,
	})
	expect(readFileSync(file, 'utf8')).not.toContain('microphone')
	expect(readFileSync(beside, 'utf8')).toContain('microphone')
})

it('reads a new setting an earlier build left in the settings file and moves it at the next save', () => {
	writeFileSync(
		file,
		JSON.stringify({ version: 1, screenTaskFullAccess: false, microphone: 'USB' }),
	)
	const store = new DesktopSettingsStore({ file })
	expect(store.get()).toMatchObject({ screenTaskFullAccess: false, microphone: 'USB' })
	store.set({ attentionSignals: false })
	expect(readFileSync(file, 'utf8')).not.toContain('screenTaskFullAccess')
	expect(new DesktopSettingsStore({ file }).get()).toMatchObject({
		screenTaskFullAccess: false,
		microphone: 'USB',
		attentionSignals: false,
	})
})

it('reads an older file that still holds the voice agreement, and drops it at the next change', () => {
	writeFileSync(file, JSON.stringify({ version: 1, voiceInputAccepted: false, startup: 'home' }))
	writeFileSync(
		file.replace(/\.json$/, '-more.json'),
		JSON.stringify({
			version: 1,
			screenTaskVoiceSource: 'local',
			microphone: 'Studio Microphone',
		}),
	)
	const onDamaged = vi.fn()
	const store = new DesktopSettingsStore({ file, onDamaged })
	expect(store.get()).toEqual({
		...DEFAULT_DESKTOP_SETTINGS,
		startup: 'home',
		screenTaskVoiceSource: 'local',
		microphone: 'Studio Microphone',
	})
	expect(onDamaged).not.toHaveBeenCalled()
	store.set({ startup: 'continue' })
	expect(readFileSync(file, 'utf8')).not.toContain('voiceInputAccepted')
})

it('keeps the words to spell right in a file of their own, whatever their length', () => {
	const words = Array.from({ length: 200 }, (_, at) => `${'ş'.repeat(56)}${at}`)
	const store = new DesktopSettingsStore({ file })
	store.set({ dictationWords: words, dictationCleanup: true })
	const beside = file.replace(/\.json$/, '-words.json')
	expect(JSON.parse(readFileSync(beside, 'utf8')).dictationWords).toEqual(words)
	expect(readFileSync(file, 'utf8')).not.toContain('dictationWords')
	expect(readFileSync(file.replace(/\.json$/, '-more.json'), 'utf8')).not.toContain(
		'dictationWords',
	)
	const damaged = vi.fn()
	const again = new DesktopSettingsStore({ file, onDamaged: damaged })
	expect(again.get().dictationWords).toEqual(words)
	expect(again.get().dictationCleanup).toBe(true)
	expect(damaged).not.toHaveBeenCalled()
})
