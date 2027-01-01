import { Fragment, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ConfigSettingSection } from '../shared/config-settings-protocol.js'
import type { EngineDeliveryView } from '../shared/engine-delivery-protocol.js'
import type { KernelNewer } from '../shared/engine-update-protocol.js'
import type { LocalListeningState } from '../shared/local-listening-protocol.js'
import type { LocalSpeechState } from '../shared/local-speech-protocol.js'
import type { OsState } from '../shared/os-state.js'
import type { ProjectView } from '../shared/protocol.js'
import { ENGINE_SECTION_SUCCESSOR } from '../shared/settings-placement.js'
import {
	DEFAULT_DESKTOP_SETTINGS,
	type DesktopInfo,
	type DesktopSettings,
	SETTINGS_SECTIONS,
	type SettingsSection,
} from '../shared/settings-protocol.js'
import type { StorageReport } from '../shared/storage-protocol.js'
import {
	DATA_FOLDER_NOTES,
	SETTINGS_ENTRIES,
	SETTINGS_SECTION_TITLES,
	aboutDetailsText,
	entryIsDrawn,
	supportsCameraNotch,
} from './settings-model.js'
import {
	AgentSleepRows,
	DictateAnywhereRows,
	DictationCleanupRows,
	DictationWordsRows,
	ENGINE_ROW_SECTIONS,
	GlobalShortcutRows,
	KeepAwakeRows,
	MeteredRow,
	ScreenTaskRows,
	SettingsPage,
	type SettingsPageProps,
	SettingsSidebar,
	StartupRows,
	SystemRows,
	TerminalSettings,
	defaultMarked,
	escapeRevertsDraft,
} from './settings-page.js'
import { StoragePanel, TrustedFoldersPanel } from './settings-storage.js'
import { EngineDeliveryContext } from './use-engine-delivery.js'
import { EngineUpdatesContext } from './use-engine-updates.js'
import type { LocalListeningControls } from './use-local-listening.js'
import type { LocalSpeechControls } from './use-local-speech.js'

const speechState = (
	installation: LocalSpeechState['installation'] = 'ready',
): LocalSpeechState => ({
	settings: { enabled: true, language: 'tr', engine: 'ema-lightning', idleUnloadSeconds: 300 },
	installation,
	worker: 'unloaded',
	device: 'cpu',
	resources: {
		modelDownloadBytes: 34_389_147,
		runtimeDownloadBytes: null,
		diskBytes: 500_000_000,
		ramBytes: null,
		cpuPercent: null,
		vramBytes: null,
		firstAudioMs: null,
		measuredAt: null,
	},
})
const speech = (installation?: LocalSpeechState['installation']): LocalSpeechControls => ({
	state: speechState(installation),
	supported: true,
	loading: false,
	busy: false,
	configure: vi.fn(),
	install: vi.fn(),
	uninstall: vi.fn(),
	preview: vi.fn(),
	readAloud: vi.fn(),
	stop: vi.fn(),
})
const listeningControls = (
	installation: LocalListeningState['installation'] = 'ready',
): LocalListeningControls => ({
	state: {
		installation,
		engine: 'unloaded',
		device: 'cpu',
		downloadBytes: 1_037_257_645,
		diskBytes: installation === 'ready' ? 1_037_257_645 : null,
	},
	supported: true,
	loading: false,
	busy: false,
	install: vi.fn(),
	cancelInstall: vi.fn(),
	uninstall: vi.fn(),
})
const project = (over: Partial<ProjectView>): ProjectView => ({
	id: 'p1',
	path: '/work/app',
	name: 'App',
	trusted: true,
	status: 'ready',
	...over,
})
const info: DesktopInfo = {
	version: '0.1.0',
	cliVersion: '25.3.0',
	sdkVersion: '25.2.1',
	platform: 'win32 x64',
	folders: [
		{ kind: 'app', label: 'Desktop app data', path: 'C:/Users/me/AppData/Roaming/Namzu' },
		{
			kind: 'speech',
			label: 'Downloaded voice',
			path: 'C:/Users/me/AppData/Roaming/Namzu/local-speech',
		},
	],
}

/** Whether the input carrying this value is checked, whatever order the attributes print in. */
const isChecked = (markup: string, value: string) =>
	(markup.match(/<input[^>]*>/g) ?? []).some(
		(tag) => tag.includes(`value="${value}"`) && tag.includes('checked=""'),
	)

function page(
	section: SettingsSection,
	over: Partial<SettingsPageProps> = {},
	kernel?: KernelNewer,
	delivery?: EngineDeliveryView,
) {
	const element = createElement(SettingsPage, {
		section,
		onSection: () => {},
		settings: {
			settings: { ...DEFAULT_DESKTOP_SETTINGS },
			error: '',
			change: async () => {},
			confirmation: undefined,
			confirm: async () => {},
			dismiss: () => {},
		},
		appearance: 'dark',
		onAppearanceChange: () => {},
		projects: [
			project({}),
			project({ id: 'p2', name: 'Docs', path: '/work/docs', trusted: false }),
		],
		onRemoveProject: () => {},
		update: {
			state: { status: 'idle' },
			info: { currentVersion: '0.1.0', lastCheckedAt: 1_000 },
			onOpen: () => {},
			onCheck: () => {},
		},
		speech: speech(),
		listening: listeningControls(),
		info,
		onOpenFolder: () => {},
		now: 1_000 + 5 * 60_000,
		...over,
	})
	const withKernel = kernel
		? createElement(
				EngineUpdatesContext.Provider,
				{
					value: {
						state: { items: [], checking: false, kernel },
						check: () => {},
						update: async () => ({ ok: false as const, reason: '' }),
						install: async () => ({ ok: false as const, reason: '' }),
						openUpdates: () => {},
						registerOpenUpdates: () => () => {},
					},
				},
				element,
			)
		: element
	return renderToStaticMarkup(
		delivery
			? createElement(
					EngineDeliveryContext.Provider,
					{
						value: {
							view: delivery,
							chooseOwn: async () => {},
							switchNow: async () => ({ switched: false, needsConfirm: false }),
						},
					},
					withKernel,
				)
			: withKernel,
	)
}

/** What the closed drop-down of that name shows. */
const chosen = (markup: string, label: string) =>
	new RegExp(`<button[^>]*aria-label="${label}"[^>]*><span[^>]*>([^<]*)</span>`).exec(markup)?.[1]

describe('the engine rows on the settings page', () => {
	it('are drawn in every section the engine files a row under', () => {
		// Written as a record so a section added to the protocol fails to compile until it is listed.
		const filed: Record<ConfigSettingSection, true> = {
			general: true,
			models: true,
			projects: true,
			appearance: true,
			updates: true,
			agent: true,
			tools: true,
			telemetry: true,
			terminal: true,
		}
		for (const section of Object.keys(filed)) {
			expect(ENGINE_ROW_SECTIONS).toContain(ENGINE_SECTION_SUCCESSOR[section])
		}
	})
})

describe('the settings page', () => {
	it('is a labelled region whose one h1 is the section, never a second "Settings" heading', () => {
		for (const section of SETTINGS_SECTIONS) {
			const markup = page(section)
			expect(markup).toContain('aria-label="Settings"')
			expect(markup.match(/<h1>/g)).toHaveLength(1)
			expect(markup).toContain(`<h1>${SETTINGS_SECTION_TITLES[section]}</h1>`)
			expect(markup).not.toContain('<h1>Settings</h1>')
			// The search lives in the dialog's title bar, not in the page header.
			expect(markup).not.toContain('aria-label="Search settings"')
			// Sub-headings are h2; the page heading is the h1, so none is named Settings.
			expect(markup).not.toContain('<h2 class="settings-section-title">Settings</h2>')
		}
	})

	it('General offers both startup choices, with the default selected', () => {
		const markup = page('general')
		expect(markup).toContain('aria-label="Resume, Continue where I left off"')
		expect(markup).toContain('aria-label="Home screen, Start on the home screen"')
		expect(markup).toContain('<span>Resume</span>')
		expect(markup).toContain('<span>Home screen</span>')
		const sentence = '<p>Continue where you left off, or start on the home screen.</p>'
		expect(markup).toContain(sentence)
		// The sentence stays in view: there is no help button to open.
		expect(markup).not.toContain('aria-label="About When Namzu starts"')
		expect(isChecked(markup, 'continue')).toBe(true)
		expect(isChecked(markup, 'home')).toBe(false)
		const home = page('general', {
			settings: {
				settings: { ...DEFAULT_DESKTOP_SETTINGS, startup: 'home' },
				error: '',
				change: async () => {},
				confirmation: undefined,
				confirm: async () => {},
				dismiss: () => {},
			},
		})
		expect(isChecked(home, 'home')).toBe(true)
		expect(isChecked(home, 'continue')).toBe(false)
		expect(home).toContain(sentence)
	})

	it('shows the recording switch and consent notice before optional recording details', () => {
		const markup = page('privacy')
		expect(markup).toContain(
			'Each recording needs your permission and your review before it is sent to the model.',
		)
		const details = markup.indexOf(
			'<details class="settings-advanced"><summary>What gets recorded and shared?',
		)
		expect(details).toBeGreaterThan(markup.indexOf('id="setting-screen-recording"'))
		expect(markup.indexOf('Password fields are never recorded.')).toBeGreaterThan(details)
	})

	it('Projects lists name, path, trust state and a Remove button per project, plus the switch', () => {
		const markup = page('projects')
		expect(markup).toContain('App')
		expect(markup).toContain('/work/docs')
		expect(markup).toContain('Trusted')
		expect(markup).toContain('Not trusted yet')
		expect(markup).toContain('aria-label="Remove project App…"')
		expect(markup).toContain('aria-label="Remove project Docs…"')
		expect(markup).toMatch(/<input[^>]*role="switch"[^>]*>/)
		expect((markup.match(/<input[^>]*role="switch"[^>]*>/) ?? [''])[0]).toContain('checked=""')
		expect(markup).toContain('Ask again when a trusted project changes')
		expect(page('projects', { onRemoveProject: undefined })).not.toContain('Remove project')
		expect(page('projects', { projects: [] })).toContain('No projects yet')
	})

	it('Appearance has the three themes with the current one selected', () => {
		const markup = page('appearance', { appearance: 'light' })
		for (const label of ['Light', 'Dark', 'System']) expect(markup).toContain(label)
		expect(isChecked(markup, 'light')).toBe(true)
		expect(isChecked(markup, 'dark')).toBe(false)
	})

	it('Updates shows the version, the last check, the status and the automatic switch', () => {
		const markup = page('desktop')
		expect(markup).toContain('0.1.0')
		expect(markup).toContain('Last checked: 5 minutes ago')
		expect(markup).toContain('Up to date.')
		expect(markup).toContain('Check for updates')
		expect(markup).toContain('Download updates automatically')
		const off = page('desktop', {
			settings: {
				settings: { ...DEFAULT_DESKTOP_SETTINGS, autoDownloadUpdates: false },
				error: '',
				change: async () => {},
				confirmation: undefined,
				confirm: async () => {},
				dismiss: () => {},
			},
		})
		expect((off.match(/<input[^>]*role="switch"[^>]*>/) ?? [''])[0]).not.toContain('checked=""')
		expect(off).toMatch(/<input[^>]*role="switch"/)
	})

	it('a fresh profile shows the automatic download switch on, with the default button out of reach', () => {
		const markup = page('desktop')
		const tag = (markup.match(/<input[^>]*aria-label="Download updates automatically"[^>]*>/) ?? [
			'',
		])[0]
		expect(tag).toContain('checked=""')
		// The reset icon only exists once the saved value differs from the default (on).
		const row = markup.slice(markup.indexOf('Download updates automatically'))
		expect(row.slice(0, row.indexOf('role="switch"'))).not.toContain('settings-reset')
	})

	it('every section opens with the same header: a title and one subtitle line', () => {
		for (const section of SETTINGS_SECTIONS) {
			const header = page(section).match(/<header class="settings-page-header">(.*?)<\/header>/s)
			expect(header?.[1], section).toMatch(/<h1>[^<]+<\/h1><p>[^<]+<\/p>/)
		}
	})

	it('names one re-check button and does not claim a check this copy cannot make', () => {
		const disabled = page('desktop', {
			update: {
				state: { status: 'disabled' },
				info: { currentVersion: '0.1.0' },
				onOpen: () => {},
				onCheck: () => {},
			},
		})
		expect(disabled).not.toContain('Last checked')
		expect(disabled).not.toContain('Check the programs')
		expect(page('desktop')).toContain('Last checked: 5 minutes ago')
	})

	it('Updates hides the automatic-download switch where the app cannot update itself', () => {
		const disabled = page('desktop', {
			update: {
				state: { status: 'disabled' },
				info: { currentVersion: '0.1.0' },
				onOpen: () => {},
				onCheck: () => {},
			},
		})
		expect(disabled).not.toContain('Download updates automatically')
		expect(disabled).toContain('Desktop app version')
		// The generic heading is gone: the engine's rows sit under their own group heading.
		expect(disabled).not.toContain('Namzu settings')
		expect(page('desktop', { update: undefined })).not.toContain('Download updates automatically')
	})

	it('Default terminal shell is a row only where there is a shell to choose', () => {
		const settings = {
			settings: { ...DEFAULT_DESKTOP_SETTINGS },
			error: '',
			change: async () => {},
			confirmation: undefined,
			confirm: async () => {},
			dismiss: () => {},
		}
		const render = (shells: { value: string; label: string }[] | null | undefined) =>
			renderToStaticMarkup(createElement(TerminalSettings, { settings, shells }))
		expect(render([{ value: 'auto', label: 'Login shell' }])).not.toContain(
			'Default terminal shell',
		)
		expect(render(undefined)).not.toContain('Default terminal shell')
		expect(render(null)).toBe('')
		const windows = render([
			{ value: 'auto', label: 'Automatic' },
			{ value: 'cmd', label: 'Command Prompt' },
		])
		expect(windows).toContain('Default terminal shell')
		expect(windows).toContain('Command Prompt')
		expect(windows).toContain('Restore terminal tabs')
		// The row says where it works, and Desktop's own process rows are not here any more.
		expect(windows).toContain('<p>The shell new terminal tabs open.</p>')
		expect(windows).not.toContain('Use hardware acceleration')
		// The page draws the heading ("Terminal tab") over it.
		expect(windows.indexOf('Default terminal shell')).toBeLessThan(
			windows.indexOf('Restore terminal tabs'),
		)
	})

	it('General no longer holds the terminal rows or the graphics card; Desktop app holds the card', () => {
		const general = page('general')
		for (const gone of [
			'Default terminal shell',
			'Restore terminal tabs',
			'Use hardware acceleration',
		])
			expect(general).not.toContain(gone)
		expect(general).not.toContain('Notification sound')
		expect(page('notifications')).toContain('Notification sound')
		const desktop = page('desktop')
		expect(desktop).toContain('id="setting-hardware-acceleration"')
		expect(desktop).toContain('Use hardware acceleration')
		expect(desktop).toContain('<h1>Desktop app</h1>')
	})

	it('the Terminal section draws no tab rows and no heading where there are no terminals', () => {
		const terminal = page('terminal')
		expect(terminal).not.toContain('Terminal tabs')
		expect(terminal).not.toContain('Restore terminal tabs')
	})

	it('every row search can offer is drawn on the page of the section it names', () => {
		// No bridge here, so there are no terminals: the shell and restore rows are not drawn, and
		// search must not offer them. Everything else must land on a drawn row.
		const facts = { shells: null, hasAppUpdater: true, canFetchEngines: false }
		const drawn = SETTINGS_ENTRIES.filter((entry) => entryIsDrawn(entry.id, facts))
		expect(drawn.map((entry) => entry.id)).not.toContain('terminal-shell')
		expect(drawn.map((entry) => entry.id)).not.toContain('terminal-restore')
		expect(drawn.map((entry) => entry.id)).not.toContain('keep-engine')
		const sections = new Map<string, string>()
		for (const entry of drawn) {
			if (!sections.has(entry.section)) sections.set(entry.section, page(entry.section))
			// Some panels draw their rows from a live connection, which a static render has none of.
			// The tool servers open from a connector's row in Plugins, which the page draws then.
			if (
				[
					'models',
					'runHooks',
					'hooks',
					'standingInstructions',
					'savedMemory',
					'mcpServers',
				].includes(entry.id)
			)
				continue
			expect(sections.get(entry.section), `${entry.id} in ${entry.section}`).toContain(
				`id="setting-${entry.id}"`,
			)
		}
		// The moved rows are among them, in their new sections.
		const byId = new Map(drawn.map((entry) => [entry.id, entry.section]))
		expect(byId.get('hardware-acceleration')).toBe('desktop')
	})

	it('Updates offers Download for an offered update and disables Check while busy', () => {
		const offered = page('desktop', {
			update: {
				state: { status: 'available', version: '2.0.0' },
				info: { currentVersion: '0.1.0' },
				onOpen: () => {},
				onCheck: () => {},
				onDownload: () => {},
			},
		})
		expect(offered).toContain('Update available: version 2.0.0.')
		expect(offered).toContain('Download update')
		expect(offered).toMatch(/<button[^>]*disabled[^>]*>(?:(?!<\/button>).)*Check for updates/s)
		expect(offered).toContain('Last checked: Not checked yet')
		expect(page('desktop', { update: undefined })).toContain('managed outside')
	})

	it('Speech shows size, no raw path, with Remove for an installed voice', () => {
		const markup = page('desktop')
		expect(markup).toContain('Voice')
		expect(markup).toContain('On this device')
		expect(markup).toContain('Space used')
		expect(markup).not.toContain('Roaming')
		expect(markup).not.toContain('AppData')
		expect(markup).toContain('Remove voice…')
		const missing = page('desktop', { speech: speech('missing') })
		expect(missing).toContain('Download voice')
		expect(missing).not.toContain('Remove voice…')
	})

	it('Speech also holds the Voice input card beside the read-aloud voice', () => {
		const ready = page('desktop')
		expect(ready).toContain('id="setting-voice"')
		expect(ready).toContain('id="setting-voice-input"')
		expect(ready).toContain('Voice input')
		expect(ready).toContain('Remove voice input…')
		const missing = page('desktop', { listening: listeningControls('missing') })
		expect(missing).toContain('Download voice input')
		expect(missing).toContain('about 1 GB')
		expect(missing).not.toContain('Remove voice input…')
	})

	it('About shows the versions, and the folders with Open buttons', () => {
		const markup = page('about')
		for (const text of [
			'0.1.0',
			'<dt>Namzu command line (bundled with this app)</dt><dd>25.3.0</dd>',
			'25.2.1',
			'Windows (64-bit Intel or AMD)',
			'Desktop app data',
			'aria-label="Copy version details"',
		])
			expect(markup).toContain(text)
		expect(markup).not.toContain('win32 x64')
		// Raw paths appear only under Data folders.
		expect(markup.slice(0, markup.indexOf('Data folders'))).not.toContain('AppData')
		expect(markup).toContain('aria-label="Open Desktop app data"')
		expect(page('about', { info: { ...info, cliVersion: undefined } })).toContain('Not found')
		expect(markup).not.toContain('installed separately')
		const both = page('about', { info: { ...info, installedCliVersion: '35.0.0' } })
		expect(both).toContain('<dt>Namzu command line (installed separately)</dt><dd>35.0.0</dd>')
		// Folders say what is safe to delete and what holds the person's work.
		expect(both).toContain('Safe to delete; it downloads again when needed.')
		expect(both).toContain('Deleting it resets the app.')
		expect(both).toContain('but keep the Namzu home folder.')
		expect(page('about', { info: undefined })).toContain('Loading')
		expect(page('about', { onOpenFolder: undefined })).not.toContain('aria-label="Open Desktop')
	})

	it('shows a failed save as an alert', () => {
		const markup = page('general', {
			settings: {
				settings: undefined,
				error: 'Namzu could not save this setting.',
				change: async () => {},
				confirmation: undefined,
				confirm: async () => {},
				dismiss: () => {},
			},
		})
		expect(markup).toContain('role="alert"')
		expect(markup).toContain('could not save')
		expect(markup).toMatch(/<fieldset[^>]*disabled/)
	})
})

describe('the settings sidebar', () => {
	it('starts with the sections in four groups; the search is in the title bar', () => {
		const markup = renderToStaticMarkup(
			createElement(SettingsSidebar, { section: 'general', onSection: () => {} }),
		)
		expect(markup).not.toContain('aria-label="Search settings"')
		expect(markup.indexOf('settings-sidebar-navigation')).toBeLessThan(
			markup.indexOf('settings-nav-group'),
		)
		expect(markup.match(/settings-nav-group/g)).toHaveLength(4)
	})

	it('lists only the sections with a match while a search is typed', () => {
		const markup = renderToStaticMarkup(
			createElement(SettingsSidebar, {
				section: 'general',
				onSection: () => {},
				matches: [{ id: 'theme', section: 'appearance', label: 'Theme', description: '' }],
			}),
		)
		expect(markup).toContain('<span>Appearance</span>')
		expect(markup).not.toContain('<span>About</span>')
		expect(markup.match(/settings-nav-group/g)).toHaveLength(1)
	})

	it('lists every section as a button and marks the current one', () => {
		const markup = renderToStaticMarkup(
			createElement(SettingsSidebar, { section: 'desktop', onSection: () => {} }),
		)
		expect(markup).toContain('aria-label="Settings sections"')
		for (const title of [
			'General',
			'Projects',
			'Appearance',
			'Desktop app',
			'Your Namzu',
			'Capabilities',
			'Privacy',
			'About',
		])
			expect(markup).toContain(`<span>${title}</span>`)
		expect(markup.match(/aria-current="page"/g)).toHaveLength(1)
		expect(markup).toMatch(/aria-current="page"[^>]*>(?:(?!<\/button>).)*Desktop app/s)
	})
})

describe('settings words and paths', () => {
	it('shows a project whose folder is gone plainly, with Locate and Remove', () => {
		const markup = page('projects', {
			projects: [project({ missing: true, status: 'error', path: '/home/me/gone' })],
			onLocateProject: () => {},
		})
		expect(markup).toContain('Folder not found')
		expect(markup).not.toContain('Needs reconnecting')
		expect(markup).toContain('Locate folder')
		expect(markup).toContain('Remove')
		expect(markup).toContain('~/gone')
		expect(markup).toContain('title="/home/me/gone"')
	})

	it('offers no Locate for a folder that is there', () => {
		expect(page('projects', { onLocateProject: () => {} })).not.toContain('Locate folder')
	})

	it('writes data folders with ~, the whole path on hover and a Copy path action', () => {
		const markup = page('about')
		expect(markup).toContain('~/AppData/Roaming/Namzu')
		expect(markup).toContain('title="C:/Users/me/AppData/Roaming/Namzu"')
		expect(markup).toContain('Copy path')
		expect(markup).toContain('Safe to delete')
	})

	// .changeset/desktop-check-for-updates-by-hand.md: About lists versions only.
	describe('About, when the registry knows a newer kernel than the one bundled', () => {
		it('says nothing of it on the page', () => {
			const markup = page('about', {}, { cli: '51.0.1', engine: '62.12.0' })
			expect(markup).toContain('<dd>25.3.0</dd>')
			expect(markup).toContain('<dd>25.2.1</dd>')
			for (const words of ['A newer', '51.0.1', '62.12.0']) expect(markup).not.toContain(words)
		})
		it('still puts it in the copied details, for a support request', () => {
			const text = aboutDetailsText(info, { cli: '51.0.1' })
			expect(text).toContain('51.0.1')
			expect(text).not.toContain('62.12.0')
		})
	})

	it('names the engine without developer words in About', () => {
		const markup = page('about')
		expect(markup).toContain('Namzu engine')
		expect(markup).not.toContain('SDK')
	})
})

describe('the engine the app keeps current', () => {
	const view = (over: Partial<EngineDeliveryView> = {}): EngineDeliveryView => ({
		available: true,
		enabled: true,
		runs: { source: 'bundled', commandLine: '25.3.0', engine: '25.2.1' },
		bundled: { commandLine: '25.3.0', engine: '25.2.1' },
		status: { kind: 'current', checkedAt: 1_000 },
		canUseOwn: false,
		...over,
	})
	// A day in 2026, so a date in November has no year beside it.
	const NOW = Date.UTC(2026, 10, 12, 12)
	const fetched = view({
		runs: {
			source: 'managed',
			commandLine: '26.0.0',
			engine: '25.9.0',
			since: Date.UTC(2026, 10, 12, 8),
		},
		canUseOwn: true,
	})

	it('changes nothing on either screen where this build has no signing key', () => {
		// No controls reach the page: the markup is what it was before engines could be fetched.
		for (const section of ['desktop', 'about'] as const) {
			const plain = page(section)
			expect(plain).not.toContain('Keep the engine up to date')
			expect(plain).not.toContain('Updated by itself')
			expect(plain).not.toContain('Use this app’s own engine')
			expect(plain).not.toContain('developer override')
		}
		expect(page('about')).toContain(
			'<dt>Namzu command line (bundled with this app)</dt><dd>25.3.0</dd>',
		)
	})

	it('Updates has the engine row, the switch and nothing to press when this app’s own engine runs', () => {
		const markup = page('desktop', { now: 1_000 + 5 * 60_000 }, undefined, view())
		expect(markup).toContain('Namzu engine')
		expect(markup).toContain('Namzu uses its own engine and keeps it up to date. Version 25.3.0.')
		expect(page('about', {}, undefined, view())).toContain('<dt>Namzu engine</dt><dd>25.2.1</dd>')
		expect(markup).toContain('The engine is up to date. Last checked: 5 minutes ago.')
		expect(markup).toContain('Keep the engine up to date')
		expect(markup).toContain('aria-label="Keep the engine up to date"')
		expect(markup).not.toContain('Use this app’s own engine')
	})

	it('Updates draws every state of the row', () => {
		const say = (status: EngineDeliveryView['status'], over: Partial<EngineDeliveryView> = {}) =>
			page('desktop', {}, undefined, view({ status, ...over }))
		expect(say({ kind: 'ready', version: '26.0.0' }, { canUseOwn: true })).toContain(
			'Update ready: version 26.0.0 starts the next time a project opens.',
		)
		expect(
			say({ kind: 'went-back', version: '26.0.0', problem: 'did-not-start', to: '25.3.0' }),
		).toContain('Version 26.0.0 didn’t start, so Namzu kept 25.3.0.')
		expect(say({ kind: 'needs-newer-app' })).toContain(
			'A newer engine is out, but it needs a newer version of this app.',
		)
		expect(say({ kind: 'cannot-check', since: Date.UTC(2026, 10, 3) })).toContain(
			'Could not check for a newer engine since',
		)
		expect(say({ kind: 'off' }, { enabled: false })).toContain(
			'Off. This app runs the engine it was installed with.',
		)
		expect(
			say({ kind: 'override' }, { runs: { source: 'override', commandLine: '99.0.0' } }),
		).toContain('A developer override is in use, so the engine is not updated.')
		expect(say({ kind: 'unknown' })).toContain('Not checked yet.')
		expect(say({ kind: 'checking' })).toContain('Checking for a newer engine…')
	})

	it('shows the switch off when the setting is off, and offers the way back when a fetched engine exists', () => {
		const off = page(
			'desktop',
			{
				now: NOW,
				settings: {
					settings: { ...DEFAULT_DESKTOP_SETTINGS, keepEngineUpToDate: false },
					error: '',
					change: async () => {},
					confirmation: undefined,
					confirm: async () => {},
					dismiss: () => {},
				},
			},
			undefined,
			fetched,
		)
		expect(off).toMatch(/aria-label="Keep the engine up to date"[^>]*/)
		expect(off).not.toMatch(/aria-label="Keep the engine up to date"[^>]*aria-checked="true"/)
		expect(off).toContain('Use this app’s own engine')
		expect(off).toMatch(/Version 26\.0\.0\. Updated by itself on (12 Nov|Nov 12)\./u)
		expect(off).toContain('<summary>Advanced</summary>')
	})

	it('the owner’s stale case: an older give-up draws no failure note and the row shows one number family', () => {
		const markup = page(
			'desktop',
			{ now: 1_000 + 5 * 60_000 },
			undefined,
			view({
				runs: { source: 'bundled', commandLine: '66.8.2', engine: '78.5.0' },
				bundled: { commandLine: '66.8.2', engine: '78.5.0' },
			}),
		)
		expect(markup).toContain('Version 66.8.2.')
		expect(markup).not.toContain('78.5.0')
		expect(markup).not.toContain('Couldn’t use')
		expect(markup).not.toContain('did not pass')
	})

	it('Updates shows the source when the running engine version is unknown', () => {
		const delivery = view({ runs: { source: 'override', commandLine: '99.0.0' } })
		const markup = page('desktop', {}, undefined, delivery)
		expect(markup).toContain('A developer override is in use.')
		expect(markup).not.toContain('Running 99.0.0.')
	})

	it('Updates draws nothing from the feed except version numbers and fixed words', () => {
		const markup = page(
			'desktop',
			{},
			undefined,
			view({ status: { kind: 'ready', version: '<script>alert(1)</script>' } }),
		)
		expect(markup).not.toContain('<script>alert')
	})

	it('About says which engine runs and where it came from', () => {
		const own = page('about', {}, undefined, view())
		expect(own).toContain('<dt>Namzu command line (bundled with this app)</dt><dd>25.3.0</dd>')
		expect(own).toContain('This app’s own engine.')
		const managed = page('about', { now: NOW }, undefined, fetched)
		expect(managed).toContain('<dt>Namzu command line</dt><dd>26.0.0</dd>')
		expect(managed).toContain('<dt>Namzu engine</dt><dd>25.9.0</dd>')
		expect(managed).toMatch(/Updated by itself on (12 Nov|Nov 12)\./u)
		// The bundled version is shown as the fallback.
		expect(managed).toContain('<dt>Namzu command line (bundled with this app)</dt><dd>25.3.0</dd>')
		expect(managed).toContain('Used if the newer engine cannot start.')
		const override = page(
			'about',
			{},
			undefined,
			view({ runs: { source: 'override', commandLine: '99.0.0', engine: '98.0.0' } }),
		)
		expect(override).toContain('Developer override.')
		expect(override).toContain('<dt>Namzu command line</dt><dd>99.0.0</dd>')
	})

	// .changeset/desktop-programs-are-not-updates.md: the line and its button are the engine settings'.
	it('offers an installed engine that is not running in the engine settings, not in About', () => {
		const differs = view({
			runs: { source: 'bundled', commandLine: '25.3.0', engine: '25.0.0' },
			installed: { commandLine: '26.0.0', engine: '25.9.0' },
		})
		const about = page('about', { now: NOW }, undefined, differs)
		expect(about).toContain('<dd>25.3.0</dd>')
		expect(about).not.toContain('Use it now')
		expect(about).not.toContain('is installed.')
		const settings = page('desktop', { now: NOW }, undefined, differs)
		expect(settings).toContain('Version 26.0.0 is installed. It starts when nothing is running.')
		expect(settings).toContain('Use it now')
		// The same engine running and installed: no offer.
		const same = page('desktop', { now: NOW }, undefined, fetched)
		expect(same).not.toContain('Use it now')
		expect(same).not.toContain('is installed.')
	})

	it('Copy details is a button that carries the same facts', () => {
		const text = aboutDetailsText(info, {}, { view: fetched, now: NOW, locale: 'en-GB' })
		expect(text).toContain('Namzu command line 26.0.0')
		expect(text).toContain('Namzu engine 25.9.0')
		expect(text).toContain('Engine source: Updated by itself on 12 Nov.')
		expect(text).toContain('this app’s own, used if the newer one cannot start) 25.3.0')
		expect(text).not.toMatch(/kernel|managed|manifest|bundle\b/iu)
		// Where no engine is fetched, the text is what it was.
		expect(aboutDetailsText(info, {})).not.toContain('Engine source')
	})
})

describe('the code rows', () => {
	it('Appearance draws the two code colour rows with a sample each, the font and the size', () => {
		const markup = page('appearance')
		for (const label of ['Light code theme', 'Dark code theme', 'Code font', 'Code font size'])
			expect(markup, label).toContain(label)
		expect(markup).toContain('data-mode="light"')
		expect(markup).toContain('data-mode="dark"')
		// A drop-down is the app's own list: the closed box shows the choice in force.
		expect(chosen(markup, 'Light code theme')).toBe('Default')
		expect(chosen(markup, 'Dark code theme')).toBe('Default')
		expect(markup).toContain('placeholder="Namzu’s own"')
		expect(chosen(markup, 'Code font size')).toBe('13 px')
	})

	it('marks the default inside a drop-down only, and draws no default or apply line under a row', () => {
		const markup = page('appearance')
		// The list marks its default; the closed box and the choices side by side carry no mark.
		expect(markup).not.toContain('Default · Namzu’s own')
		expect(markup).not.toContain('Default · 13 px')
		expect(markup).not.toContain('Default · System')
		expect(markup).not.toContain('Default · Medium')
		expect(markup).not.toContain('Default · Narrow')
		expect(markup).not.toContain('Default:')
		expect(markup).not.toContain('Applies at once.')
	})

	it('groups Appearance under Conversation, Code, Accessibility and Popups, and Notifications under Conversations', () => {
		const appearance = page('appearance')
		const headings = [
			...appearance.matchAll(/<h2 class="settings-section-title">([^<]+)<\/h2>/g),
		].map((match) => match[1])
		expect(headings).toEqual(['Conversation', 'Code', 'Accessibility', 'Popups'])
		expect(appearance.indexOf('>Code</h2>')).toBeLessThan(appearance.indexOf('Light code theme'))
		expect(page('general')).not.toContain('>Notifications</h2>')
		expect(page('notifications')).toContain('<h2 class="settings-section-title">Conversations</h2>')
	})
	it('draws the notification rows in their order, each level marking its default', () => {
		const markup = page('notifications')
		const order = [
			'Draw attention when a conversation needs you',
			'Permission requests',
			'Questions',
			'Task complete',
			'Long response time',
			'Response errors',
			'Notification sound',
		].map((label) => markup.indexOf(`>${label}`))
		expect(order.every((at) => at >= 0)).toBe(true)
		expect([...order].sort((a, b) => a - b)).toEqual(order)
		for (const label of [
			'Permission requests',
			'Questions',
			'Task complete',
			'Response errors',
		] as const)
			expect(chosen(markup, label), label).toBe('Banner')
		expect(chosen(markup, 'Notification sound')).toBe('System sound')
		expect(defaultMarked('notify-permission', 'banner', 'Banner')).toBe(true)
		expect(defaultMarked('notify-permission', 'badge', 'Badge only')).toBe(false)
		expect(defaultMarked('notify-sound', 'system', 'System sound')).toBe(true)
		expect(defaultMarked('notify-sound', 'none', 'None')).toBe(false)
		expect(markup).toContain('placeholder="30"')
		expect(markup).not.toContain('Default:')
		// A conversation here can ask a question with choices, so that row is drawn.
		expect(markup).toContain('>Questions<')
	})

	it('leaves the long-response time alone while Task complete is Off', () => {
		const off = page('notifications', {
			settings: {
				settings: { ...DEFAULT_DESKTOP_SETTINGS, notifyTaskComplete: 'off' },
				error: '',
				change: async () => {},
				confirmation: undefined,
				confirm: async () => {},
				dismiss: () => {},
			},
		})
		const tag = (off.match(/<input[^>]*aria-label="Long response time"[^>]*>/) ?? [''])[0]
		expect(tag).toContain('disabled')
	})

	it('keeps the restart warning, without repeating the startup label', () => {
		const desktop = page('desktop')
		expect(desktop).toContain('settings-row-status')
		expect(desktop).toContain('Applies the next time the app opens.')
		expect(page('general')).not.toContain('Applies the next time the app opens.')
		expect(page('appearance')).not.toContain('settings-row-status')
	})

	it('explains a familiar control in a sentence that stays in view, without changing its name', () => {
		const appearance = page('appearance')
		expect(appearance).toContain(
			'<p>Show a tab for each open conversation above the conversation.</p>',
		)
		expect(appearance).not.toContain('aria-label="About Show conversation tabs"')
		expect(appearance).toMatch(/role="switch"[^>]*aria-label="Show conversation tabs"/)
		expect(page('notifications')).toContain('<p>When Namzu finishes a response that took longer')
	})

	it('Appearance draws its rows in the order the catalogue lists them', () => {
		const markup = page('appearance')
		const drawn = [...markup.matchAll(/ id="setting-([a-z-]+?)(?:-label)?"/g)].map(
			(match) => match[1],
		)
		const rows = [...new Set(drawn)]
		expect(rows).toEqual([
			'theme',
			'home-scene',
			'interface-font',
			'response-font',
			'transcript-detail',
			'transcript-text-size',
			'transcript-width',
			'conversation-tabs',
			'spell-check',
			'code-theme-light',
			'code-theme-dark',
			'code-font',
			'code-font-size',
			'app-zoom',
			'motion',
			'contrast',
			'auto-dismiss-popups',
		])
	})

	it('marks the default choice once: a choice already called Default reads Default, not Default · Default', () => {
		expect(defaultMarked('code-theme-light', 'default', 'Default')).toBe(false)
		expect(defaultMarked('code-theme-light', 'soft', 'Soft')).toBe(false)
		expect(defaultMarked('theme', 'system', 'System')).toBe(true)
	})

	it('the Terminal section no longer carries a pointer to the code rows, which live in Appearance', () => {
		expect(page('terminal')).not.toContain('Open Appearance')
		expect(SETTINGS_ENTRIES.map((entry) => entry.id)).not.toContain('terminal-code-link')
		expect(page('appearance')).toContain('id="setting-code-theme-light"')
	})
})

describe('the code font box and Escape', () => {
	it('puts the saved name back first, and only then lets Escape close Settings', () => {
		expect(escapeRevertsDraft('Escape', 'Bad,Font', 'FreeMono')).toBe(true)
		expect(escapeRevertsDraft('Escape', '', 'FreeMono')).toBe(true)
		expect(escapeRevertsDraft('Escape', 'FreeMono', 'FreeMono')).toBe(false)
		expect(escapeRevertsDraft('Enter', 'Bad,Font', 'FreeMono')).toBe(false)
	})
})

/** The rows that follow the computer, drawn together as they were before the page was split. */
function DesktopSection(props: {
	settings: SettingsPageProps['settings']
	os: OsState | undefined
}) {
	return createElement(
		Fragment,
		null,
		createElement(StartupRows, props),
		createElement(GlobalShortcutRows, props),
		createElement(SystemRows, props),
		createElement(KeepAwakeRows, props),
		createElement(MeteredRow, props),
	)
}

describe('the rows the system applies', () => {
	const controls = (change = vi.fn(async () => {}), over: Partial<DesktopSettings> = {}) => ({
		settings: { ...DEFAULT_DESKTOP_SETTINGS, ...over },
		error: '',
		change,
		confirmation: undefined,
		confirm: async () => {},
		dismiss: () => {},
	})
	const windows: OsState = {
		platform: 'win32',
		loginItem: { enabled: true },
		tray: { shown: true },
		metered: { state: 'metered' },
	}

	it('draws the switch from what the system says, not from the saved wish', () => {
		const markup = renderToStaticMarkup(
			createElement(DesktopSection, { settings: controls(), os: windows }),
		)
		// Saved: off. System: on.
		expect(markup).toMatch(/aria-label="Run on startup"[^>]*aria-checked="true"/)
		expect(markup).toContain('id="setting-run-on-startup"')
		expect(markup).toContain('System tray')
		expect(markup).toContain('id="setting-keep-awake"')
		expect(markup).toContain('This connection is metered right now')
	})

	it('has the background-runs switch in System, with a plain label and description', () => {
		const markup = renderToStaticMarkup(
			createElement(DesktopSection, { settings: controls(), os: windows }),
		)
		expect(markup).toContain('id="setting-schedule-background"')
		expect(markup).toContain('Run scheduled tasks in the background')
		expect(markup).toContain('Tasks keep running when Namzu is closed.')
		expect(markup).toMatch(
			/aria-label="Run scheduled tasks in the background"[^>]*aria-checked="true"/,
		)
		const off = renderToStaticMarkup(
			createElement(DesktopSection, {
				settings: controls(undefined, { scheduleBackground: false }),
				os: windows,
			}),
		)
		expect(off).toMatch(
			/aria-label="Run scheduled tasks in the background"[^>]*aria-checked="false"/,
		)
		expect(SETTINGS_ENTRIES.map((entry) => entry.id)).toContain('schedule-background')
	})

	it('says plainly what the system refused, under the row', () => {
		const markup = renderToStaticMarkup(
			createElement(DesktopSection, {
				settings: controls(),
				os: {
					...windows,
					loginItem: {
						enabled: false,
						problem: 'Windows did not allow Namzu to start at sign-in, so it stays off.',
					},
					tray: {
						shown: false,
						problem:
							'Namzu could not find its icon for the system tray, so closing the window still quits.',
					},
				},
			}),
		)
		expect(markup).toContain('Windows did not allow Namzu to start at sign-in')
		expect(markup).toContain('so closing the window still quits')
	})

	it('names the tray the menu bar on macOS and draws no row the system cannot apply', () => {
		const mac = renderToStaticMarkup(
			createElement(DesktopSection, {
				settings: controls(),
				os: { platform: 'darwin', loginItem: { enabled: false }, tray: { shown: true } },
			}),
		)
		expect(mac).toContain('Menu bar')
		expect(mac).toContain('Show the Namzu icon in the menu bar.')
		expect(mac).not.toContain('when you close the window')
		expect(mac).not.toContain('Pause downloads on low data')
		const linux = renderToStaticMarkup(
			createElement(DesktopSection, {
				settings: controls(),
				os: { platform: 'linux', tray: { shown: true } },
			}),
		)
		expect(linux).not.toContain('Run on startup')
		expect(linux).toContain('System tray')
		const unknown = renderToStaticMarkup(
			createElement(DesktopSection, { settings: controls(), os: undefined }),
		)
		expect(unknown).not.toContain('System tray')
		expect(unknown).toContain('Keep awake while Namzu is open')
	})

	it.each([
		['Win32', 'Ctrl+Alt+N', 'Ctrl+D', 'Shift+Super+K'],
		['MacIntel', 'Control+Option+N', 'Cmd+D', 'Shift+Cmd+K'],
	])(
		'shows the three shortcut rows and reports registration problems on %s',
		(platform, quickEntry, dictation, voice) => {
			vi.stubGlobal('navigator', { platform })
			try {
				const ok = renderToStaticMarkup(
					createElement(DesktopSection, {
						settings: controls(undefined, { voiceShortcut: 'Shift+Super+K' }),
						os: windows,
					}),
				)
				expect(ok).toContain('id="setting-quick-entry-shortcut"')
				expect(ok).toContain(quickEntry)
				expect(ok).toContain('id="setting-dictation-shortcut"')
				expect(chosen(ok, 'Dictation shortcut')).toBe(dictation)
				expect(ok).toContain('id="setting-voice-shortcut"')
				expect(ok).toContain(voice)
				const taken = renderToStaticMarkup(
					createElement(DesktopSection, {
						settings: controls(undefined, { voiceShortcut: 'Ctrl+Alt+V' }),
						os: {
							...windows,
							shortcuts: {
								quickEntry: {
									registered: false,
									problem: 'Ctrl+Alt+Space is taken, so it is not registered.',
								},
								voice: {
									registered: false,
									problem: 'Ctrl+Alt+V is taken, so it is not registered.',
								},
							},
						},
					}),
				)
				expect(taken).toContain('Ctrl+Alt+Space is taken')
				expect(taken).toContain('Ctrl+Alt+V is taken')
				// A cleared shortcut has nothing to complain about.
				const cleared = renderToStaticMarkup(
					createElement(DesktopSection, {
						settings: controls(undefined, { quickEntryShortcut: '' }),
						os: {
							...windows,
							shortcuts: { quickEntry: { registered: false }, voice: { registered: false } },
						},
					}),
				)
				expect(cleared).not.toContain('is taken')
			} finally {
				vi.unstubAllGlobals()
			}
		},
	)

	it('keeps awake on battery under the working switch, off until that is on', () => {
		const off = renderToStaticMarkup(
			createElement(AgentSleepRows, {
				settings: controls(undefined, { keepAwakeWhileWorking: false }),
			}),
		)
		expect(off).toContain('Keep awake while Namzu works')
		expect(off).toMatch(/aria-label="Keep awake on battery"[^>]*disabled/)
		expect(off).toContain('data-child="true"')
		const on = renderToStaticMarkup(
			createElement(AgentSleepRows, {
				settings: controls(),
			}),
		)
		expect(on).toContain('aria-label="Keep awake on battery"')
		expect(on).not.toMatch(/aria-label="Keep awake on battery"[^>]*disabled/)
	})

	it('decides which rows search offers from what the system answered', () => {
		const base = { shells: null, hasAppUpdater: true, canFetchEngines: true }
		expect(entryIsDrawn('run-on-startup', { ...base, os: windows })).toBe(true)
		expect(
			entryIsDrawn('run-on-startup', { ...base, os: { platform: 'linux', tray: { shown: true } } }),
		).toBe(false)
		expect(entryIsDrawn('run-on-startup', base)).toBe(false)
		expect(entryIsDrawn('pause-on-metered', { ...base, os: windows })).toBe(true)
		expect(
			entryIsDrawn('pause-on-metered', {
				...base,
				os: { platform: 'darwin', tray: { shown: true } },
			}),
		).toBe(false)
		expect(entryIsDrawn('system-tray', { ...base, os: null })).toBe(false)
		expect(
			entryIsDrawn('system-tray', { ...base, os: { platform: 'linux', tray: { shown: false } } }),
		).toBe(true)
		expect(entryIsDrawn('keep-awake', base)).toBe(true)
	})
})

describe('the storage and data rows', () => {
	const report: StorageReport = {
		parts: [
			{
				id: 'conversations',
				label: 'Conversations and work',
				note: 'n',
				bytes: 2048,
				clearable: false,
			},
			{ id: 'logs', label: 'Logs', note: 'n', bytes: 1024, clearable: true },
			{ id: 'caches', label: 'Caches', note: 'n', bytes: 0, clearable: true, approximate: true },
		],
		totalBytes: 3072,
	}

	it('draws Manage for storage in Desktop app, trusted folders in Projects and no list of plugins in Plugins', () => {
		expect(page('desktop')).toContain('id="setting-storage"')
		expect(page('projects')).toContain('id="setting-trusted-folders"')
		const plugins = page('plugins', { onOpenPlugins: () => {} })
		expect(plugins).toContain('id="setting-plugins-manage"')
		// The Plugins entry opens the Plugins page itself, so no button here points at it.
		expect(plugins).not.toContain('Manage plugins')
		// The list, its chips, its filter and Add are the Plugins page's, not Settings'.
		expect(plugins).not.toContain('Filter your plugins')
		expect(plugins).not.toContain('Browse plugins')
		expect(plugins).not.toContain('Built in')
	})

	it('draws no button where the window has no Plugins page to open either', () => {
		expect(page('plugins')).not.toContain('Manage plugins')
	})

	it('lists the sizes and offers Clear only on the parts that are safe to clear', () => {
		const markup = renderToStaticMarkup(
			createElement(StoragePanel, {
				storage: { report, busy: false, clear: async () => {} },
			}),
		)
		expect(markup).toContain('2.0 KB')
		expect(markup).toContain('aria-label="Clear logs"')
		expect(markup).not.toContain('Clear conversations')
		// Nothing to clear in an empty part.
		expect(markup).toMatch(/disabled=""[^>]*aria-label="Clear caches"/)
		expect(markup).toContain('more than 0 B')
		expect(markup).toContain('never cleared from here')
	})

	it('says which trust list it shows, lists each folder with Remove, and says when it is empty', () => {
		const markup = renderToStaticMarkup(
			createElement(TrustedFoldersPanel, {
				trusted: {
					view: { file: '/home/me/.namzu/trust.json', folders: ['/work/app', '/work/lib'] },
					busy: false,
					remove: async () => {},
					startNew: async () => {},
				},
			}),
		)
		expect(markup).toContain('Namzu’s own list, kept in')
		expect(markup).toContain('trust.json')
		expect(markup).toContain('aria-label="Remove /work/app"')
		expect(markup).toContain('aria-label="Remove /work/lib"')
		const empty = renderToStaticMarkup(
			createElement(TrustedFoldersPanel, {
				trusted: {
					view: { file: '/x/trust.json', folders: [] },
					busy: false,
					remove: async () => {},
					startNew: async () => {},
				},
			}),
		)
		expect(empty).toContain('No folder is trusted')
		expect(empty).not.toContain('Start a new list')
	})

	it('offers a new list only for a list that cannot be read, and says where the old one went', () => {
		const damaged = renderToStaticMarkup(
			createElement(TrustedFoldersPanel, {
				trusted: {
					view: { file: '/home/me/.namzu/trust.json', folders: [], unreadable: true },
					busy: false,
					remove: async () => {},
					startNew: async () => {},
				},
			}),
		)
		expect(damaged).toContain('The list could not be read, so no folder counts as trusted.')
		expect(damaged).toContain('the old one is kept in ~/.namzu/backups.')
		expect(damaged).toContain('Start a new list')
		const started = renderToStaticMarkup(
			createElement(TrustedFoldersPanel, {
				trusted: {
					view: {
						file: '/home/me/.namzu/trust.json',
						folders: [],
						kept: '/home/me/.namzu/backups/trust.json.corrupted.5',
					},
					busy: false,
					remove: async () => {},
					startNew: async () => {},
				},
			}),
		)
		expect(started).toContain('Started a new list. The old one is kept in')
		expect(started).toContain('trust.json.corrupted.5')
		expect(started).not.toContain('Start a new list')
	})

	it('names the trust files correctly in the data folder notes', () => {
		expect(DATA_FOLDER_NOTES.namzu.text).toContain('trust.json')
		expect(DATA_FOLDER_NOTES.app.text).toContain('trusted-folders.json')
		expect(page('about')).not.toContain('conversations and trust list')
	})
})

it('groups bar controls under a visible heading and keeps access and voice notices in view', () => {
	const html = page('computer-use')
	expect(html).toContain('<h2 class="settings-section-title">Computer Use bar</h2>')
	expect(html).not.toContain('<h2 class="settings-section-title">Computer use</h2>')
	expect(html.indexOf('>Computer Use bar</h2>')).toBeLessThan(
		html.indexOf('id="setting-screen-task-replies"'),
	)
	expect(html).not.toContain('id="setting-screen-task-notch"')
	expect(html).toContain('id="setting-screen-task-full-access"')
	expect(html).not.toContain('aria-label="About Full access"')
	expect(html).toContain(
		'<p>Skip action prompts in the bar, but still ask before sending, deleting or paying; screenshots may go to your provider, and a change ends the session.</p>',
	)
	expect(html).toContain('id="setting-screen-task-continuous-voice"')
	expect(html).toContain(
		'A pause sends your request while the microphone stays on until you mute or close it.',
	)
	expect(page('capabilities')).not.toContain('id="setting-screen-task-full-access"')
})

it('offers the camera notch only when the host reports macOS', () => {
	const settings = {
		settings: { ...DEFAULT_DESKTOP_SETTINGS },
		error: '',
		change: vi.fn(),
		confirmation: undefined,
		confirm: vi.fn(),
		dismiss: vi.fn(),
	}
	const mac: OsState = { platform: 'darwin', tray: { shown: true } }
	const windows: OsState = { platform: 'win32', tray: { shown: true } }
	const facts = { shells: null, hasAppUpdater: true, canFetchEngines: false }
	const draw = (os?: OsState) =>
		renderToStaticMarkup(createElement(ScreenTaskRows, { settings, os }))
	expect(draw(mac)).toContain('id="setting-screen-task-notch"')
	expect(draw(mac)).toContain('Use the camera notch')
	expect(draw(mac)).toContain('Place status and controls on either side of the camera')
	for (const os of [windows, undefined]) {
		expect(draw(os)).not.toContain('id="setting-screen-task-notch"')
		expect(draw(os)).toContain('id="setting-screen-task-continuous-voice"')
		expect(supportsCameraNotch(os)).toBe(false)
		expect(entryIsDrawn('screen-task-notch', { ...facts, os })).toBe(false)
	}
	expect(supportsCameraNotch(mac)).toBe(true)
	expect(entryIsDrawn('screen-task-notch', { ...facts, os: mac })).toBe(true)
})

it('offers speaking into another app on Windows with the keys Windows can watch', () => {
	const settings = {
		settings: { ...DEFAULT_DESKTOP_SETTINGS },
		error: '',
		change: vi.fn(),
		confirmation: undefined,
		confirm: vi.fn(),
		dismiss: vi.fn(),
	}
	/** The list draws the chosen key; the others are in its popup. */
	const draw = (platform: string, dictateAnywhereHoldKey: string) =>
		renderToStaticMarkup(
			createElement(DictateAnywhereRows, {
				settings: {
					...settings,
					settings: { ...DEFAULT_DESKTOP_SETTINGS, dictateAnywhereHoldKey },
				},
				os: { platform, tray: { shown: true } } as OsState,
			}),
		)
	const windows = draw('win32', 'right-control')
	expect(windows).toContain('id="setting-dictate-anywhere-shortcut"')
	expect(windows).toContain('id="setting-dictate-anywhere-hold"')
	expect(windows).toContain('id="setting-dictate-anywhere-mute"')
	expect(windows).toContain('Mute other sound while dictating')
	expect(windows).toContain('>Right Ctrl<')
	// Windows asks no permission for it.
	expect(windows).not.toContain('Accessibility')
	// A key only the Mac has reads as off.
	expect(draw('win32', 'right-command')).toContain('>Off</span><span')
	expect(draw('darwin', 'right-command')).toContain('>Right Command<')
	expect(draw('linux', 'right-control')).toBe('')
})

it('offers muting other sound only while a key speaks into another app, on the page and in search', () => {
	const draw = (platform: string, patch: Partial<typeof DEFAULT_DESKTOP_SETTINGS>) =>
		renderToStaticMarkup(
			createElement(DictateAnywhereRows, {
				settings: {
					settings: { ...DEFAULT_DESKTOP_SETTINGS, ...patch },
					error: '',
					change: vi.fn(),
					confirmation: undefined,
					confirm: vi.fn(),
					dismiss: vi.fn(),
				},
				os: { platform, tray: { shown: true } } as OsState,
			}),
		)
	const mute = 'id="setting-dictate-anywhere-mute"'
	for (const platform of ['darwin', 'win32']) {
		expect(draw(platform, {})).not.toContain(mute)
		expect(draw(platform, { dictateAnywhereShortcut: 'CommandOrControl+Shift+D' })).toContain(mute)
		expect(draw(platform, { dictateAnywhereHoldKey: 'right-control' })).toContain(mute)
	}
	// A held key only another system offers is not watched here, so nothing could be muted for it.
	expect(draw('win32', { dictateAnywhereHoldKey: 'right-command' })).not.toContain(mute)

	const facts = { shells: null, hasAppUpdater: true, canFetchEngines: false }
	const os = (platform: string): OsState => ({ platform, tray: { shown: true } }) as OsState
	for (const platform of ['darwin', 'win32']) {
		const here = { ...facts, os: os(platform) }
		expect(entryIsDrawn('dictate-anywhere-mute', here)).toBe(false)
		expect(entryIsDrawn('dictate-anywhere-mute', { ...here, dictationKey: true })).toBe(true)
		expect(entryIsDrawn('dictate-anywhere-shortcut', here)).toBe(true)
		expect(entryIsDrawn('dictate-anywhere-hold', here)).toBe(true)
	}
	for (const id of ['dictate-anywhere-shortcut', 'dictate-anywhere-hold', 'dictate-anywhere-mute'])
		expect(entryIsDrawn(id, { ...facts, os: os('linux'), dictationKey: true })).toBe(false)
})

it('offers the clean-up of dictated words on every system, off until turned on', () => {
	const settings = {
		settings: { ...DEFAULT_DESKTOP_SETTINGS },
		error: '',
		change: vi.fn(),
		confirmation: undefined,
		confirm: vi.fn(),
		dismiss: vi.fn(),
	}
	const draw = (saved: typeof DEFAULT_DESKTOP_SETTINGS) =>
		renderToStaticMarkup(
			createElement(DictationCleanupRows, {
				settings: { ...settings, settings: saved },
			}),
		)
	expect(DEFAULT_DESKTOP_SETTINGS.dictationCleanup).toBe(false)
	const off = draw(DEFAULT_DESKTOP_SETTINGS)
	expect(off).toContain('id="setting-dictation-cleanup"')
	expect(off).toContain('go to your model service, on your plan')
	expect(off).toContain('aria-checked="false"')
	expect(draw({ ...DEFAULT_DESKTOP_SETTINGS, dictationCleanup: true })).toContain(
		'aria-checked="true"',
	)
})

it('lists the words to spell right only while the clean-up is on', () => {
	const change = vi.fn()
	const draw = (patch: Partial<typeof DEFAULT_DESKTOP_SETTINGS>) =>
		renderToStaticMarkup(
			createElement(DictationWordsRows, {
				settings: {
					settings: { ...DEFAULT_DESKTOP_SETTINGS, ...patch },
					error: '',
					change,
					confirmation: undefined,
					confirm: vi.fn(),
					dismiss: vi.fn(),
				},
			}),
		)
	expect(draw({ dictationWords: ['Lumitree'] })).toBe('')
	const on = draw({ dictationCleanup: true, dictationWords: ['Lumitree', 'Namzu'] })
	expect(on).toContain('id="setting-dictation-words"')
	expect(on).toContain('sent along with everything that is cleaned up')
	expect(on).toContain('aria-label="Remove Lumitree"')
	expect(on).toContain('aria-label="Remove Namzu"')
	expect(on).toContain('placeholder="Add a name or a word"')
	expect(draw({ dictationCleanup: true })).not.toContain('<ul')
	const facts = { shells: null, hasAppUpdater: true, canFetchEngines: false }
	expect(entryIsDrawn('dictation-words', facts)).toBe(false)
	expect(entryIsDrawn('dictation-words', { ...facts, cleanup: true })).toBe(true)
})
