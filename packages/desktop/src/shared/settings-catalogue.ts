import { APP_ZOOM_MAX, APP_ZOOM_MIN } from './app-zoom.js'
/**
 * Every setting the Desktop app owns, described once.
 *
 * The engine describes its own settings (`cli/src/config/settings-descriptors.ts`); this file does the
 * same for the ones the app keeps itself: the preferences in `desktop-settings.json`, the
 * appearance choices the page mirrors for first paint, and the panels (projects, voice, versions)
 * that have no single value. Three things read it and none keeps a second copy:
 *
 * - the validator for a saved or requested change (`settings-protocol.ts`),
 * - the label, help line, default and apply time a row shows (`settings-page.tsx`),
 * - the search list (`settings-model.ts`), which is this file plus the engine's descriptors.
 *
 * Add an entry here and it is validated, drawn, searchable and defaulted with no second edit.
 */
import {
	CODE_FONT_SIZE_DEFAULT,
	CODE_FONT_SIZE_MAX,
	CODE_FONT_SIZE_MIN,
	CODE_THEMES,
} from './code-themes.js'
import { isDictationWords } from './dictation-words.js'
import { readRememberedModel } from './model-memory.js'
import { MAC_NOTICE_SOUNDS, customNoticeSound } from './notification-sound.js'
import { placementOfId } from './settings-placement.js'
import type { DesktopSettings } from './settings-protocol.js'
import { SETTINGS_SECTIONS, type SettingsSection } from './settings-sections.js'
import { DICTATION_CHOICES, isShortcutSetting } from './shortcuts.js'
import { SHELL_CHOICES, SHELL_CHOICE_LABELS } from './terminal-tabs.js'

/** The response font's value when it follows the interface font. */
export const RESPONSE_FONT_MATCH = 'match'

/** What an installed font's name is stored under, so it can never be read as `match`, `app` or `system`. */
export const FONT_FAMILY_PREFIX = 'family:'

/** The font name inside a stored `family:<name>` value, if it holds a safe one. */
export function storedFamily(value: unknown): string | undefined {
	if (typeof value !== 'string' || !value.startsWith(FONT_FAMILY_PREFIX)) return undefined
	const name = value.slice(FONT_FAMILY_PREFIX.length)
	return isSafeFontName(name) ? name : undefined
}

/**
 * What a font name may hold. Letters, digits, spaces and a few marks: nothing that could close a
 * quoted CSS string or start another declaration. `public/theme-boot.js` keeps the same test.
 */
export const FONT_NAME_PATTERN = /^[\p{L}\p{N} ._()+&-]+$/u

/** Whether `value` is a name a font-family declaration can carry safely. */
export function isSafeFontName(value: unknown): value is string {
	return typeof value === 'string' && value.length <= 80 && FONT_NAME_PATTERN.test(value)
}

/** The seconds a turn must run before a "finished" notice is worth showing, with nothing saved. */
export const FINISHED_NOTICE_AFTER_SECONDS = 30

/** The range of the long-response time: under 5 seconds it would notify about nearly everything; over an hour it never would. */
export const NOTICE_LONG_REPLY_MIN_SECONDS = 5
export const NOTICE_LONG_REPLY_MAX_SECONDS = 3600

/** When a change reaches the work. The same five words the engine uses. */
export type CatalogueAppliesWhen =
	| 'now'
	| 'next-turn'
	| 'next-conversation'
	| 'next-start'
	| 'next-launch'

export const CATALOGUE_APPLIES_TEXT: Readonly<Record<CatalogueAppliesWhen, string>> = {
	now: 'Applies at once.',
	'next-turn': 'Applies from your next message.',
	'next-conversation': 'Applies to new conversations. Open ones keep what they have.',
	'next-start': 'Applies the next time Namzu starts.',
	'next-launch': 'Applies the next time the app opens.',
}

export interface CatalogueOption {
	value: string
	label: string
	help?: string
}

export type CatalogueControl =
	| { kind: 'model' }
	| { kind: 'toggle' }
	| { kind: 'select'; options: readonly CatalogueOption[] }
	/** A short piece of text such as a font name. Letters, digits, spaces and `. _ ( ) + & -` only. */
	| { kind: 'text'; maxLength: number; placeholder?: string }
	/** A whole number from `min` to `max`, drawn as a list of the sizes. */
	| { kind: 'number'; min: number; max: number; unit: string }
	/** A list of names and words a person adds to and takes from. */
	| { kind: 'words' }
	/** A key combination pressed into a box, stored as `Ctrl+Alt+Space`; empty is off. */
	| { kind: 'shortcut'; placeholder?: string }
	/** A page of its own or a list: there is no single value to validate. */
	| { kind: 'panel' }
	| { kind: 'command-shortcuts' }

export type CatalogueOwner =
	/** `desktop-settings.json`, written by the main process. */
	| 'desktop'
	/** The renderer's own storage, mirrored so the first paint is right. */
	| 'renderer-mirror'
	/** A view over state another part of the app owns (projects, versions, voice). */
	| 'view'

export interface CatalogueEntry {
	/** The element id suffix of the row: the page scrolls to `setting-<id>`. */
	id: string
	/** The `DesktopSettings` key it saves to. Absent for a panel and a renderer-owned row. */
	key?: keyof DesktopSettings
	owner: CatalogueOwner
	section: SettingsSection
	label: string
	description: string
	control: CatalogueControl
	/** The value with nothing saved: a switch's on or off, or the chosen option. */
	default?: boolean | string | number | Readonly<Record<string, string>> | readonly string[] | null
	appliesWhen: CatalogueAppliesWhen
	/** Replaces the sentence for `appliesWhen` when the plain one would say too much. */
	appliesNote?: string
	/** Search words beyond the label and description. */
	keywords?: readonly string[]
	/** Kept and validated, but with no row of its own, so search does not offer it. */
	hidden?: boolean
}

const NOTICE_LEVEL_OPTIONS: readonly CatalogueOption[] = [
	{ value: 'off', label: 'Off' },
	{ value: 'badge', label: 'Badge only' },
	{ value: 'banner', label: 'Banner' },
]
const BANNER_LEVEL_OPTIONS: readonly CatalogueOption[] = [
	{ value: 'off', label: 'Off' },
	{ value: 'banner', label: 'Banner' },
]

/** This file runs in main and in the window, which has no `process`. */
const MAC =
	typeof process !== 'undefined'
		? process.platform === 'darwin'
		: /Mac/.test(globalThis.navigator?.platform ?? '')
/** The keys that show and hide the mini window: Option+Space on a Mac, Win+Alt+P elsewhere. */
export const MINI_WINDOW_SHORTCUT = MAC ? 'Alt+Space' : 'Super+Alt+P'
const toggle: CatalogueControl = { kind: 'toggle' }
const panel: CatalogueControl = { kind: 'panel' }

const CATALOGUE_ROWS: readonly Omit<CatalogueEntry, 'section'>[] = [
	{
		id: 'command-shortcuts',
		key: 'commandShortcuts',
		owner: 'desktop',
		label: 'Command shortcuts',
		description: 'Change, clear or reset keys for commands inside Namzu.',
		control: { kind: 'command-shortcuts' },
		default: Object.freeze({}),
		appliesWhen: 'now',
		keywords: ['keys', 'keybindings', 'remap'],
	},

	// General
	{
		id: 'import-setup',
		owner: 'view',
		label: 'Import your setup',
		description: 'Bring over instructions, skills, connectors and hooks from Claude Code or Codex.',
		control: panel,
		appliesWhen: 'now',
		keywords: ['claude', 'codex', 'migrate', 'setup', 'mcp', 'prompts'],
	},
	{
		id: 'startup',
		key: 'startup',
		owner: 'desktop',
		label: 'When Namzu starts',
		description: 'Continue where you left off, or start on the home screen.',
		control: {
			kind: 'select',
			options: [
				{
					value: 'continue',
					label: 'Continue where I left off',
					help: 'Your windows, tabs and drafts come back.',
				},
				{
					value: 'home',
					label: 'Start on the home screen',
					help: 'Your tabs are kept but not opened.',
				},
			],
		},
		default: 'continue',
		appliesWhen: 'next-launch',
		keywords: [
			'startup',
			'launch',
			'open',
			'restore',
			'resume',
			'tabs',
			'home',
			'restart',
			'on start',
		],
	},
	{
		id: 'projects-folder',
		key: 'projectsFolder',
		owner: 'desktop',
		label: 'Default projects folder',
		description:
			'Where Namzu makes the folder of a new project when you do not pick one. Use a full folder path. Empty keeps Documents/Namzu.',
		control: { kind: 'text', maxLength: 400, placeholder: 'Documents/Namzu' },
		default: '',
		appliesWhen: 'now',
		// New projects are no longer made there; the value is still read, to know the folders an
		// earlier version made and renames with their project.
		hidden: true,
		keywords: [
			'projects folder',
			'new project',
			'location',
			'where projects are created',
			'documents',
			'onedrive',
			'folder',
		],
	},
	{
		id: 'follow-up-behavior',
		key: 'followUpBehavior',
		owner: 'desktop',
		label: 'Messages during a reply',
		description: 'Add a new message to the reply in progress, or keep it until the reply ends.',
		control: {
			kind: 'select',
			options: [
				{ value: 'steer', label: 'Add to the reply' },
				{ value: 'queue', label: 'Queue for later' },
			],
		},
		default: 'steer',
		appliesWhen: 'now',
		keywords: ['queue', 'steer', 'follow-up', 'send', 'enter', 'running', 'wait'],
	},
	{
		id: 'composer-enter',
		key: 'composerEnter',
		owner: 'desktop',
		label: 'Send with',
		description: 'Choose whether Enter sends or adds a new line.',
		control: {
			kind: 'select',
			options: [
				{ value: 'enter', label: 'Enter' },
				{ value: 'multiline', label: 'Ctrl+Enter for multiline messages' },
				{ value: 'always', label: 'Ctrl+Enter for every message' },
			],
		},
		default: 'enter',
		appliesWhen: 'now',
		keywords: ['enter', 'return', 'new line', 'newline', 'send', 'keyboard', 'shortcut', 'cmd'],
	},

	// Notifications. Every row is about this computer, so the page has one heading for them.
	{
		id: 'attention-signals',
		key: 'attentionSignals',
		owner: 'desktop',
		label: 'Draw attention when a conversation needs you',
		description:
			'Show a count on the app icon and draw attention to it when a conversation is waiting for you.',
		control: toggle,
		default: true,
		appliesWhen: 'now',
		keywords: [
			'Draw attention on notifications',
			'Show when a conversation needs you',
			'badge',
			'flash',
			'taskbar',
			'dock',
			'bounce',
			'dock',
			'attention',
			'approval',
			'notify',
			'icon',
			'tray',
		],
	},
	{
		id: 'notify-permission',
		key: 'notifyPermission',
		owner: 'desktop',
		label: 'Permission requests',
		description: 'When Namzu needs your approval to use a tool.',
		control: { kind: 'select', options: NOTICE_LEVEL_OPTIONS },
		default: 'banner',
		appliesWhen: 'now',
		keywords: [
			'Permission requests and questions',
			'Notify me when a conversation needs my answer',
			'notification',
			'notify',
			'banner',
			'badge',
			'alert',
			'approval',
			'background',
		],
	},
	{
		id: 'notify-question',
		key: 'notifyQuestion',
		owner: 'desktop',
		label: 'Questions',
		description: 'When Namzu asks you to choose.',
		control: { kind: 'select', options: NOTICE_LEVEL_OPTIONS },
		default: 'banner',
		appliesWhen: 'now',
		keywords: [
			'Permission requests and questions',
			'Notify me when a conversation needs my answer',
			'notification',
			'notify',
			'banner',
			'badge',
			'alert',
			'question',
			'ask',
			'background',
		],
	},
	{
		id: 'notify-task-complete',
		key: 'notifyTaskComplete',
		owner: 'desktop',
		label: 'Task complete',
		description: 'When Namzu finishes a response that took longer than the time set below.',
		control: { kind: 'select', options: BANNER_LEVEL_OPTIONS },
		default: 'banner',
		appliesWhen: 'now',
		keywords: [
			'Finished long responses',
			'Finished responses',
			'Notify me when a long reply finishes',
			'notification',
			'notify',
			'banner',
			'alert',
			'finished',
			'done',
			'complete',
			'background',
		],
	},
	{
		id: 'notify-long-reply',
		key: 'notifyLongReplySeconds',
		owner: 'desktop',
		label: 'Long response time',
		description:
			'A response that finishes in fewer seconds than this never sends a Task complete notification.',
		control: {
			kind: 'number',
			min: NOTICE_LONG_REPLY_MIN_SECONDS,
			max: NOTICE_LONG_REPLY_MAX_SECONDS,
			unit: 'seconds',
		},
		default: FINISHED_NOTICE_AFTER_SECONDS,
		appliesWhen: 'now',
		keywords: [
			'Finished long responses',
			'long reply',
			'threshold',
			'seconds',
			'how long',
			'notify',
			'notification',
			'finished',
		],
	},
	{
		id: 'notify-error',
		key: 'notifyError',
		owner: 'desktop',
		label: 'Response errors',
		description:
			'When a response stops with an error while Namzu is in the background, however long it ran.',
		control: { kind: 'select', options: BANNER_LEVEL_OPTIONS },
		default: 'banner',
		appliesWhen: 'now',
		keywords: [
			'Notify me when a conversation stops with an error',
			'notification',
			'notify',
			'banner',
			'alert',
			'error',
			'failed',
			'background',
		],
	},
	{
		id: 'notify-sound',
		key: 'notificationSound',
		owner: 'desktop',
		label: 'Notification sound',
		description: 'Play a sound when a notification is shown.',
		control: {
			kind: 'select',
			options: [
				{ value: 'system', label: 'System sound' },
				{ value: 'none', label: 'None' },
				// Drawn on macOS only, the system that has them.
				...MAC_NOTICE_SOUNDS.map((name) => ({ value: name, label: name })),
			],
		},
		default: 'system',
		appliesWhen: 'now',
		keywords: [
			'Play a sound with notifications',
			'notification',
			'sound',
			'chime',
			'audio',
			'silent',
		],
	},
	{
		id: 'terminal-shell',
		key: 'terminalShell',
		owner: 'desktop',
		label: 'Default terminal shell',
		description: 'The shell new terminal tabs open.',
		control: {
			kind: 'select',
			options: SHELL_CHOICES.map((value) => ({ value, label: SHELL_CHOICE_LABELS[value] })),
		},
		default: 'auto',
		appliesWhen: 'now',
		appliesNote: 'Applies to new terminal tabs. Open ones keep their shell.',
		keywords: ['terminal', 'shell', 'powershell', 'cmd', 'command prompt', 'wsl', 'console'],
	},
	{
		id: 'terminal-restore',
		key: 'restoreTerminals',
		owner: 'desktop',
		label: 'Restore terminal tabs',
		description:
			'Bring terminal tabs back after a restart as ended terminals with their last screen.',
		control: toggle,
		default: true,
		appliesWhen: 'next-launch',
		keywords: ['Bring terminal tabs back', 'terminal', 'restore', 'restart', 'tabs'],
	},

	{
		id: 'hardware-acceleration',
		key: 'hardwareAcceleration',
		owner: 'desktop',
		label: 'Use hardware acceleration',
		description:
			"Turn this off if Namzu's windows flicker, go blank or stop working soon after they open.",
		control: toggle,
		default: true,
		appliesWhen: 'next-launch',
		keywords: [
			'Use the graphics card',
			'Turn this off if Namzu’s windows flicker, go blank or stop working soon after they open.',
			'gpu',
			'graphics',
			'acceleration',
			'flicker',
			'blank',
			'crash',
			'rendering',
		],
	},
	{
		id: 'run-on-startup',
		key: 'runOnStartup',
		owner: 'desktop',
		label: 'Run on startup',
		description: 'Start Namzu when you sign in to your computer.',
		control: toggle,
		default: false,
		appliesWhen: 'now',
		keywords: [
			'Open Namzu by itself when you sign in to this computer. Available on Windows and macOS.',
			'login',
			'sign in',
			'boot',
			'autostart',
			'launch',
			'startup items',
			'open at login',
		],
	},
	{
		id: 'system-tray',
		key: 'systemTray',
		owner: 'desktop',
		label: 'System tray',
		description:
			'Keep Namzu running when you close the window, until you choose Quit from its icon.',
		control: toggle,
		default: true,
		appliesWhen: 'now',
		keywords: [
			'Show a Namzu icon in the system tray (the menu bar on macOS). Closing the window then leaves Namzu running, so conversations keep working. Choose Quit from the icon to close it. Off, closing the last window quits Namzu.',
			'tray',
			'menu bar',
			'notification area',
			'background',
			'keep running',
			'close',
			'quit',
		],
	},
	{
		id: 'keep-awake',
		key: 'keepAwakeAppOpen',
		owner: 'desktop',
		label: 'Keep awake while Namzu is open',
		description: 'Keep your computer from sleeping on its own as long as Namzu is open.',
		control: toggle,
		default: false,
		appliesWhen: 'now',
		keywords: [
			'Keep computer awake',
			'Stop the computer from going to sleep on its own while Namzu is open. The screen can still turn off, and closing a laptop lid still puts it to sleep.',
			'sleep',
			'suspend',
			'idle',
			'power',
			'awake',
			'scheduled',
			'caffeine',
		],
	},
	{
		id: 'pause-on-metered',
		key: 'pauseOnMetered',
		owner: 'desktop',
		label: 'Pause downloads on metered connections',
		description: 'On a metered connection, wait with the downloads Namzu starts by itself.',
		control: toggle,
		default: true,
		appliesWhen: 'now',
		keywords: [
			'Pause downloads on low data',
			'While this connection is metered, wait with the downloads Namzu starts by itself, such as a new version of the app or its engine. Downloads you start yourself still go. Available on Windows.',
			'metered',
			'data',
			'cellular',
			'hotspot',
			'bandwidth',
			'download',
			'low data',
		],
	},
	{
		id: 'storage',
		owner: 'view',
		label: 'Storage',
		description: 'See the space Namzu uses on this computer and clear its logs and caches.',
		control: panel,
		appliesWhen: 'now',
		keywords: ['space', 'disk', 'size', 'clear', 'cache', 'logs', 'free up', 'manage'],
	},
	{
		id: 'export-data',
		owner: 'view',
		label: 'Export',
		description: 'Save your Namzu conversations and files from this computer as a zip file.',
		control: panel,
		appliesWhen: 'now',
		keywords: [
			'export',
			'backup',
			'save',
			'download',
			'zip',
			'chats',
			'conversations',
			'data',
			'copy',
		],
	},
	{
		id: 'trusted-folders',
		owner: 'view',
		label: 'Trusted folders',
		description: 'Folders Namzu may use, and the folders inside them, until you remove one.',
		control: panel,
		appliesWhen: 'now',
		keywords: ['trust', 'trusted', 'folder', 'allow', 'permission', 'untrust', 'manage', 'remove'],
	},
	{
		id: 'worktrees-manage',
		owner: 'view',
		label: 'Managed worktrees',
		description:
			'The worktrees Namzu made in your open projects, each removable while its branch and conversations stay.',
		control: panel,
		appliesWhen: 'now',
		keywords: ['worktree', 'worktrees', 'delete', 'remove', 'branch', 'copy', 'manage', 'git'],
	},
	{
		id: 'plugins-manage',
		owner: 'view',
		label: 'Plugins',
		description:
			'The plugins, skills, connectors and programs you added: what is on, what each one includes, and how to turn it off, update it or remove it.',
		control: panel,
		appliesWhen: 'now',
		keywords: [
			'plugins',
			'plugin',
			'manage',
			'install',
			'extension',
			'extensions',
			'connectors',
			'skills',
			'marketplace',
			'add from file',
			'licence',
			'license',
			'notice',
			'background',
			'sign in',
			'remove',
		],
	},
	{
		id: 'plugins-extensions',
		owner: 'view',
		label: 'Extensions',
		description:
			'Signed programs you add from a file or a plugin, each showing its notice before it turns on.',
		control: panel,
		appliesWhen: 'now',
		keywords: [
			'extension',
			'extensions',
			'eklenti',
			'eklentiler',
			'manifest',
			'add-on',
			'addon',
			'nzx',
			'program',
		],
	},
	{
		id: 'quick-entry-shortcut',
		key: 'quickEntryShortcut',
		owner: 'desktop',
		label: 'Quick Entry shortcut',
		description: 'Open a box from anywhere to start a new conversation with one line.',
		// Ctrl+Alt+N, not Ctrl+Alt+Space: another desktop assistant often holds that one on Windows,
		// and the box would then start unregistered.
		control: { kind: 'shortcut', placeholder: 'Ctrl+Alt+N' },
		default: 'Ctrl+Alt+N',
		appliesWhen: 'now',
		keywords: [
			'Quick Entry shortcut',
			'Press it anywhere to open a small box. Type a line and press Enter to start a new conversation with it. Escape closes the box.',
			'hotkey',
			'global',
			'quick',
			'launcher',
			'new conversation',
			'shortcut',
			'keys',
		],
	},
	{
		id: 'mini-window-shortcut',
		key: 'miniWindowShortcut',
		owner: 'desktop',
		label: 'Mini window shortcut',
		description:
			'Show or hide, from anywhere, a small window of conversations that are running or need you.',
		control: { kind: 'shortcut', placeholder: MINI_WINDOW_SHORTCUT },
		default: MINI_WINDOW_SHORTCUT,
		appliesWhen: 'now',
		keywords: [
			'mini window',
			'floating',
			'status',
			'approve',
			'hotkey',
			'global',
			'shortcut',
			'keys',
		],
	},
	{
		id: 'dictation-shortcut',
		key: 'dictationShortcut',
		owner: 'desktop',
		label: 'Dictation shortcut',
		description: 'Start or stop voice input in the message box you are typing in.',
		control: {
			kind: 'select',
			options: DICTATION_CHOICES.map(({ value, label }) => ({ value, label })),
		},
		default: 'ctrl-d',
		appliesWhen: 'now',
		keywords: [
			'In the message box, start or stop voice input with these keys.',
			// What a Mac shows for the Ctrl choice.
			'Cmd+D',
			'hotkey',
			'voice',
			'microphone',
			'speak',
			'dictate',
			'shortcut',
			'keys',
		],
	},
	{
		id: 'voice-input-way',
		key: 'voiceInputWay',
		owner: 'desktop',
		label: 'Message box microphone',
		description: 'Whether the microphone writes into the message box or sends at each pause.',
		control: {
			kind: 'select',
			options: [
				{ value: 'dictate', label: 'Dictation' },
				{ value: 'hands-free', label: 'Hands-free' },
			],
		},
		default: 'dictate',
		appliesWhen: 'now',
		// Chosen at the microphone itself.
		hidden: true,
		keywords: ['voice', 'microphone', 'dictate', 'hands-free'],
	},
	{
		id: 'voice-shortcut',
		key: 'voiceShortcut',
		owner: 'desktop',
		label: 'Voice shortcut',
		description: 'Bring Namzu forward from anywhere and start voice input.',
		control: { kind: 'shortcut', placeholder: 'Off' },
		default: '',
		appliesWhen: 'now',
		keywords: [
			'Press it anywhere to bring Namzu forward and start voice input in the message box. Off until you set it.',
			'hotkey',
			'global',
			'voice',
			'microphone',
			'speak',
			'shortcut',
			'keys',
		],
	},
	{
		id: 'control-bar-shortcut',
		key: 'controlBarShortcut',
		owner: 'desktop',
		label: 'Computer Use shortcut',
		description:
			'On macOS, open or hide the Computer Use bar from anywhere once Computer Use is set up.',
		// Not Option+Space and not Ctrl+Alt+Space: other assistants and macOS itself hold those.
		control: { kind: 'shortcut', placeholder: 'Ctrl+Alt+B' },
		default: 'Ctrl+Alt+B',
		appliesWhen: 'now',
		keywords: ['computer use', 'control bar', 'screen', 'hotkey', 'global', 'shortcut', 'keys'],
	},
	{
		id: 'control-stop-shortcut',
		key: 'controlStopShortcut',
		owner: 'desktop',
		label: 'Stop Computer Use shortcut',
		description: 'On macOS, stop what Namzu is doing on this computer from anywhere.',
		control: { kind: 'shortcut', placeholder: 'Cmd+Shift+.' },
		default: 'Super+Shift+.',
		appliesWhen: 'now',
		keywords: ['computer use', 'control bar', 'stop', 'hotkey', 'global', 'shortcut', 'keys'],
	},
	{
		id: 'control-voice-shortcut',
		key: 'controlVoiceShortcut',
		owner: 'desktop',
		label: 'Start talking shortcut',
		description:
			'Open the Computer Use bar and start listening from anywhere, and press again to end.',
		control: { kind: 'shortcut', placeholder: 'Off' },
		default: '',
		appliesWhen: 'now',
		keywords: [
			'computer use',
			'control bar',
			'voice',
			'microphone',
			'talk',
			'speak',
			'hotkey',
			'global',
			'shortcut',
			'keys',
		],
	},
	{
		id: 'microphone',
		key: 'microphone',
		owner: 'desktop',
		label: 'Microphone',
		description:
			'The microphone for live voice and voice input, or the system default when it is not connected.',
		control: { kind: 'text', maxLength: 256 },
		default: '',
		appliesWhen: 'now',
		keywords: ['voice', 'mic', 'headset', 'input device', 'audio', 'dictation'],
	},
	{
		id: 'speaker',
		key: 'speaker',
		owner: 'desktop',
		label: 'Speaker',
		description: 'Where replies are read aloud, or the system default when it is not connected.',
		control: { kind: 'text', maxLength: 256 },
		default: '',
		appliesWhen: 'now',
		keywords: ['voice', 'sound', 'headphones', 'headset', 'output device', 'audio', 'read aloud'],
	},
	{
		id: 'dictate-anywhere-shortcut',
		key: 'dictateAnywhereShortcut',
		owner: 'desktop',
		label: 'Dictate anywhere',
		description:
			'Keys that start and end speaking into the app you are in. Your words are typed there.',
		control: { kind: 'shortcut', placeholder: 'Off' },
		default: '',
		appliesWhen: 'now',
		keywords: ['dictation', 'voice', 'speak', 'microphone', 'type', 'hotkey', 'global', 'shortcut'],
	},
	{
		id: 'dictate-anywhere-hold',
		key: 'dictateAnywhereHoldKey',
		owner: 'desktop',
		label: 'Hold to dictate',
		description:
			'Hold this key to speak into the app you are in, and let go to end. Tap it twice to keep talking, then press it once to end.',
		control: {
			kind: 'select',
			options: [
				{ value: 'off', label: 'Off' },
				{ value: 'right-command', label: 'Right Command' },
				{ value: 'right-option', label: 'Right Option' },
				{ value: 'right-control', label: 'Right Control' },
				{ value: 'right-shift', label: 'Right Shift' },
				{ value: 'fn', label: 'Fn' },
			],
		},
		default: 'off',
		appliesWhen: 'now',
		keywords: [
			'dictation',
			'voice',
			'speak',
			'microphone',
			'push to talk',
			'hold',
			'hotkey',
			'key',
		],
	},
	{
		id: 'dictate-anywhere-mute',
		key: 'dictationMutesSound',
		owner: 'desktop',
		label: 'Mute other sound while dictating',
		description:
			'The computer is muted while you speak into the app you are in, and its sound comes back when you stop.',
		control: toggle,
		default: true,
		appliesWhen: 'now',
		keywords: ['dictation', 'voice', 'speak', 'mute', 'music', 'audio', 'sound', 'volume'],
	},
	{
		id: 'dictation-cleanup',
		key: 'dictationCleanup',
		owner: 'desktop',
		label: 'Clean up dictation',
		description:
			'Slips, repeats and punctuation are put right before dictated words are written. The words then leave this computer for your model service and use your plan.',
		control: toggle,
		default: false,
		appliesWhen: 'now',
		keywords: ['dictation', 'voice', 'speak', 'microphone', 'punctuation', 'tidy', 'transcript'],
	},
	{
		id: 'dictation-words',
		key: 'dictationWords',
		owner: 'desktop',
		label: 'Words to spell right',
		description:
			'Names and words to write your way when you say them. They are sent along with everything that is cleaned up.',
		control: { kind: 'words' },
		default: Object.freeze([]),
		appliesWhen: 'now',
		keywords: ['dictation', 'spelling', 'names', 'vocabulary', 'dictionary', 'voice'],
	},
	{
		id: 'voice-history-recall',
		key: 'voiceHistoryRecall',
		owner: 'desktop',
		label: 'Remember recent voice sessions',
		description:
			'Send ChatGPT a short summary of recent voice sessions when subscription voice starts.',
		control: toggle,
		default: false,
		appliesWhen: 'now',
		keywords: ['voice', 'history', 'memory', 'remember', 'earlier sessions', 'computer use'],
	},
	{
		id: 'computer-allowed-apps',
		owner: 'view',
		label: 'Always allowed apps',
		description:
			'Apps you chose Always allow for, which Namzu still asks about before closing, deleting or sending.',
		control: panel,
		appliesWhen: 'now',
		keywords: ['computer use', 'allowed apps', 'always allow', 'permissions', 'take back'],
	},

	{
		id: 'schedule-background',
		key: 'scheduleBackground',
		owner: 'desktop',
		label: 'Run scheduled tasks in the background',
		description: 'Tasks keep running when Namzu is closed.',
		control: toggle,
		default: true,
		appliesWhen: 'now',
		keywords: ['scheduled tasks', 'background', 'service', 'closed'],
	},

	// Privacy. What Namzu records, and the one switch that removes the way in.
	{
		id: 'screen-recording',
		key: 'screenRecording',
		owner: 'desktop',
		label: 'Record your screen to make skills',
		description:
			'Each recording needs your permission and your review before it is sent to the model.',
		control: toggle,
		default: true,
		appliesWhen: 'now',
		keywords: [
			'screen recording',
			'record',
			'recorder',
			'privacy',
			'skill',
			'teach',
			'demonstrate',
			'watch me',
		],
	},
	{
		id: 'screen-task-replies',
		key: 'screenTaskReplies',
		owner: 'desktop',
		label: 'Show short replies on screen',
		description: 'Replies appear near the pointer and may be visible to others.',
		control: toggle,
		default: false,
		appliesWhen: 'now',
		keywords: ['computer use', 'bubble', 'overlay', 'answer'],
	},
	{
		id: 'screen-task-notch',
		key: 'screenTaskNotch',
		owner: 'desktop',
		label: 'Use the camera notch',
		description:
			'Place status and controls on either side of the camera on supported Mac displays.',
		control: toggle,
		default: false,
		appliesWhen: 'now',
		keywords: ['computer use', 'MacBook', 'notch', 'camera', 'position', 'control bar'],
	},
	{
		id: 'screen-task-full-access',
		key: 'screenTaskFullAccess',
		owner: 'desktop',
		label: 'Full access',
		description:
			'Skip action prompts in the bar, but still ask before sending, deleting or paying; screenshots may go to your provider, and a change ends the session.',
		control: toggle,
		default: true,
		appliesWhen: 'now',
		keywords: ['computer use', 'control bar', 'permissions', 'full access'],
	},
	{
		id: 'screen-task-continuous-voice',
		key: 'screenTaskContinuousVoice',
		owner: 'desktop',
		label: 'Keep listening after each request',
		description:
			'A pause sends your request while the microphone stays on until you mute or close it.',
		control: toggle,
		default: true,
		appliesWhen: 'now',
		keywords: [
			'computer use',
			'voice',
			'microphone',
			'dictation',
			'continuous',
			'hands-free',
			'pause',
		],
	},
	{
		id: 'screen-task-voice-sounds',
		key: 'screenTaskVoiceSounds',
		owner: 'desktop',
		label: 'Voice sounds',
		description:
			'A short sound tells when the bar, or speaking into the app you are in, starts and stops listening.',
		control: toggle,
		default: true,
		appliesWhen: 'now',
		keywords: ['computer use', 'voice', 'microphone', 'sound', 'listening', 'cue'],
	},
	{
		id: 'screen-task-voice-source',
		key: 'screenTaskVoiceSource',
		owner: 'desktop',
		label: 'Voice source',
		description:
			'The voice source the Computer Use bar used last. The next one starts the same way.',
		control: {
			kind: 'select',
			options: [
				{ value: 'ask', label: 'Ask' },
				{ value: 'plan', label: 'Subscription' },
				{ value: 'local', label: 'On this device' },
			],
		},
		default: 'ask',
		appliesWhen: 'now',
		hidden: true,
		keywords: ['computer use', 'voice', 'microphone'],
	},
	{
		id: 'screen-task-voice-shares',
		key: 'screenTaskVoiceShares',
		owner: 'desktop',
		label: 'Share the screen with voice',
		description:
			'Subscription voice was last chosen with screen sharing, so the next start shares it too.',
		control: toggle,
		default: false,
		appliesWhen: 'now',
		hidden: true,
		keywords: ['computer use', 'voice', 'screen sharing'],
	},
	{
		id: 'screen-task-voice-screens',
		key: 'screenTaskVoiceScreens',
		owner: 'desktop',
		label: 'Other screens with voice',
		description:
			'With more than one screen, whether Subscription voice that shares the screen is sent the others too.',
		control: {
			kind: 'select',
			options: [
				{ value: 'ask', label: 'Ask' },
				{ value: 'all', label: 'All screens' },
				{ value: 'one', label: 'This screen only' },
			],
		},
		default: 'ask',
		appliesWhen: 'now',
		hidden: true,
		keywords: ['computer use', 'voice', 'screen sharing', 'monitor', 'display'],
	},
	{
		id: 'screen-recording-voice',
		key: 'screenRecordingVoice',
		owner: 'desktop',
		label: 'Record voice narration',
		description: 'The last recording had voice narration on; the next one starts the same way.',
		control: toggle,
		default: false,
		appliesWhen: 'now',
		hidden: true,
		keywords: ['Voice narration for screen recording', 'narration', 'microphone'],
	},

	// Usage. One panel: the limits of every provider, and the optional spending budget under them.
	{
		id: 'usage-limits',
		owner: 'view',
		label: 'Usage limits',
		description:
			"How much of each provider's limit is used and when it starts over, with budgets for the rest.",
		control: panel,
		appliesWhen: 'now',
		keywords: [
			'usage',
			'limits',
			'limit',
			'quota',
			'plan',
			'5-hour',
			'weekly',
			'resets',
			'credit',
			'balance',
			'spend',
			'spending',
			'budget',
			'cost',
			'percent',
		],
	},

	// Agent
	{
		id: 'standingInstructions',
		owner: 'view',
		label: 'Instructions',
		description:
			'Kept in mind in every conversation, with the first 4,000 characters sent to the live voice service.',
		control: panel,
		appliesWhen: 'next-turn',
		keywords: [
			'standing instructions',
			'custom instructions',
			'global instructions',
			'keep explanations brief',
			'AGENTS.md',
			'preferences',
			'always',
		],
	},
	{
		id: 'savedMemory',
		owner: 'view',
		label: 'Namzu’s memory',
		description: 'See, edit or delete what Namzu has saved for the open project.',
		control: panel,
		appliesWhen: 'now',
		keywords: [
			'manage memory',
			'saved memory',
			'memories',
			'forget',
			'delete memory',
			'edit memory',
		],
	},
	{
		id: 'keep-awake-working',
		key: 'keepAwakeWhileWorking',
		owner: 'desktop',
		label: 'Keep awake while Namzu works',
		description:
			'Keep your computer from sleeping while a conversation or scheduled task is working.',
		control: toggle,
		default: true,
		appliesWhen: 'now',
		keywords: [
			'Keep computer awake while Namzu works',
			'Keep computer awake while working',
			'Stop the computer from going to sleep on its own while a conversation is working. It ends when none is.',
			'sleep',
			'suspend',
			'idle',
			'power',
			'awake',
			'running',
			'turn',
		],
	},
	{
		id: 'keep-awake-battery',
		key: 'keepAwakeOnBattery',
		owner: 'desktop',
		label: 'Keep awake on battery',
		description:
			'Also stay awake on battery power while Namzu works, when the setting above is on.',
		control: toggle,
		default: true,
		appliesWhen: 'now',
		keywords: [
			'Keep awake on battery power',
			'Also keep the computer awake while it runs on battery. Off, Namzu lets it sleep whenever it is unplugged.',
			'sleep',
			'battery',
			'unplugged',
			'laptop',
			'power',
		],
	},

	// Models
	{
		id: 'model-library',
		owner: 'view',
		label: 'Local model library',
		description: 'Search, download and choose models for voice input, speech and computer use.',
		control: panel,
		appliesWhen: 'now',
		keywords: [
			'Hugging Face',
			'Ollama',
			'STT',
			'TTS',
			'SLM',
			'Whisper',
			'offline',
			'Piper',
			'language',
			'speech recognition',
			'download',
			'Türkçe',
		],
	},
	{
		id: 'models',
		owner: 'view',
		label: 'Providers and API keys',
		description: 'Connect a provider with an API key or a sign-in found on this computer.',
		control: panel,
		appliesWhen: 'next-conversation',
		keywords: [
			'Models and API keys',
			'Connect a provider: paste an API key',
			'provider',
			'api key',
			'key',
			'anthropic',
			'claude',
			'openai',
			'chatgpt',
			'codex',
			'gemini',
			'google',
			'sign in',
			'connect',
			'login',
			'zen',
		],
	},

	// Tools
	{
		id: 'mcpServers',
		owner: 'view',
		label: 'Connectors',
		description: 'Connectors give Namzu more tools and are managed on the Plugins page.',
		control: panel,
		appliesWhen: 'next-conversation',
		keywords: [
			'tool servers',
			'connected servers',
			'connected',
			'servers',
			'mcp',
			'connectors',
			'approve',
			'mcp.json',
		],
	},
	{
		id: 'runHooks',
		owner: 'view',
		label: 'Run hooks',
		description:
			"Commands that run by themselves at set moments, except an administrator's, which always run.",
		control: panel,
		appliesWhen: 'next-conversation',
		keywords: [
			'Switch off the commands your settings, plugins, skills and agent files start by themselves at set moments',
			'hooks',
			'disable',
			'turn off',
			'automatic',
			'commands',
			'disableHooks',
		],
	},
	{
		id: 'hooks',
		owner: 'view',
		label: 'Hooks',
		description:
			'What runs by itself in the open project: each hook, when it runs, where it comes from and whether it is on.',
		control: panel,
		appliesWhen: 'next-conversation',
		keywords: ['hooks', 'automatic', 'commands', 'plugin', 'skill', 'agent', 'pre_tool_use'],
	},
	{
		id: 'browser-auto-open',
		key: 'autoOpenFiles',
		owner: 'desktop',
		label: 'Auto-open files Namzu writes',
		description:
			'Open a page, picture or PDF beside the conversation when Namzu writes or hands you one.',
		control: toggle,
		default: true,
		appliesWhen: 'now',
		keywords: [
			'open files',
			'outputs',
			'preview',
			'html',
			'page',
			'picture',
			'image',
			'browser pane',
			'automatically',
		],
	},
	{
		id: 'browser-cookies',
		key: 'browserCookies',
		owner: 'desktop',
		label: 'Keep cookies',
		description: 'How long a site you sign in to in the built-in browser remembers you.',
		control: {
			kind: 'select',
			options: [
				{
					value: 'quit',
					label: 'Until you quit',
					help: 'Every conversation shares one set of sign-ins, forgotten when Namzu closes. A page Namzu opens for a task can use a sign-in made in another conversation.',
				},
				{
					value: 'restarts',
					label: 'Across restarts',
					help: 'Sign-ins are kept on this computer and shared by every conversation. A page Namzu opens for a task can use a sign-in made in another conversation.',
				},
				{
					value: 'conversation',
					label: 'Per conversation',
					help: 'Each conversation has its own sign-ins, forgotten when Namzu closes.',
				},
			],
		},
		default: 'conversation',
		appliesWhen: 'now',
		appliesNote:
			'Applies to new browser tabs. Tabs that are already open keep their sign-ins. Leaving Across restarts forgets the sign-ins it saved.',
		keywords: [
			'cookies',
			'sign-in',
			'sign in',
			'login',
			'session',
			'browser pane',
			'privacy',
			'remember',
		],
	},
	{
		id: 'agent-browser',
		key: 'agentBrowser',
		owner: 'desktop',
		label: 'Where Namzu browses',
		description: 'Where the pages Namzu opens for you show up.',
		control: {
			kind: 'select',
			options: [
				{
					value: 'pane',
					label: 'In the built-in browser',
					help: 'Namzu works in a tab you can watch, and you sign in there yourself.',
				},
				{
					value: 'window',
					label: 'In its own window',
					help: 'Namzu opens a separate browser window, with sign-ins of its own.',
				},
			],
		},
		default: 'pane',
		appliesWhen: 'next-conversation',
		appliesNote:
			'Applies to a conversation the next time its project opens. A browser Namzu is using now stays where it is.',
		keywords: [
			'browser',
			'browse',
			'browser pane',
			'tab',
			'window',
			'chromium',
			'agent browser',
			'web',
			'sign-in',
		],
	},
	{
		id: 'open-links-in-browser',
		key: 'openLinksInBrowser',
		owner: 'desktop',
		label: 'Open links in built-in browser',
		description:
			"Web links in replies open in the built-in browser instead of your computer's default browser.",
		control: toggle,
		default: true,
		appliesWhen: 'now',
		keywords: ['links', 'urls', 'default browser', 'system browser', 'external', 'web address'],
	},
	{
		id: 'open-local-links-in-browser',
		key: 'openLocalLinksInBrowser',
		owner: 'desktop',
		label: 'Open local addresses in built-in browser',
		description:
			'Links to a server on this computer, such as localhost, open in the built-in browser.',
		control: toggle,
		default: true,
		appliesWhen: 'now',
		keywords: ['links', 'localhost', '127.0.0.1', 'dev server', 'local', 'port', 'default browser'],
	},
	{
		id: 'always-use-bundled-node',
		key: 'alwaysUseBundledNode',
		owner: 'desktop',
		label: "Use Namzu's own Node",
		description: 'Run connectors, plugins and hooks on the Node that comes with Namzu.',
		control: toggle,
		default: false,
		appliesWhen: 'next-conversation',
		keywords: ['node', 'npx', 'npm', 'git', 'tool servers', 'mcp', 'runtime', 'bundled', 'install'],
	},
	{
		id: 'browsing-history',
		owner: 'view',
		label: 'Browsing history',
		description: 'Pages you visited in the built-in browser.',
		control: panel,
		appliesWhen: 'now',
		keywords: ['browser', 'history', 'visited', 'addresses', 'suggestions', 'remove'],
	},
	{
		id: 'browser-data',
		owner: 'view',
		label: 'Browsing data',
		description: "History, cookies, site data and cached files of Namzu's own browser.",
		control: panel,
		appliesWhen: 'now',
		keywords: [
			'browser',
			'history',
			'cookies',
			'cache',
			'clear',
			'delete',
			'sign out',
			'site data',
		],
	},
	{
		id: 'browser-allowed-sites',
		owner: 'view',
		label: 'Always allowed sites',
		description:
			'Sites you chose Always allow for, where Namzu still asks before it sends, deletes or pays.',
		control: panel,
		appliesWhen: 'now',
		keywords: ['browser', 'allowed sites', 'always allow', 'permissions', 'take back'],
	},
	{
		id: 'connected-browsers',
		owner: 'view',
		label: 'Connected browsers',
		description: 'The browsers Namzu can use, and whether each is ready.',
		control: panel,
		appliesWhen: 'now',
		keywords: ['browser', 'chrome', 'edge', 'chromium', 'status', 'recheck', 'windows browser'],
	},

	// Projects
	{
		id: 'projects',
		owner: 'view',
		label: 'Your projects',
		description:
			'Removing a project only takes it out of Namzu, and Locate points a moved one at its new folder.',
		control: panel,
		appliesWhen: 'now',
		keywords: ['remove', 'folder', 'trusted', 'forget', 'locate', 'move', 'trust'],
	},
	{
		id: 'retrust',
		key: 'retrustOnConfigChange',
		owner: 'desktop',
		label: 'Ask again when a trusted project changes',
		description:
			'Before a trusted project loads hooks, servers or plugins that changed since you trusted it, Namzu asks again.',
		control: toggle,
		default: true,
		appliesWhen: 'next-turn',
		appliesNote:
			'Applies the next time a project opens, or at your next message in one that is open.',
		keywords: [
			'Ask again when a project’s automatic settings change',
			'trust',
			'hooks',
			'mcp',
			'config',
			'security',
		],
	},

	// Appearance
	{
		id: 'theme',
		owner: 'renderer-mirror',
		label: 'Theme',
		description: 'Light, dark or the same as your device.',
		control: {
			kind: 'select',
			options: [
				{ value: 'system', label: 'System', help: 'Follows your device’s light or dark setting.' },
				{ value: 'light', label: 'Light' },
				{ value: 'dark', label: 'Dark' },
			],
		},
		default: 'system',
		appliesWhen: 'now',
		keywords: [
			'System follows your device’s light or dark setting.',
			'dark',
			'light',
			'system',
			'color',
			'colour',
			'mode',
		],
	},
	{
		id: 'home-scene',
		key: 'homeScene',
		owner: 'desktop',
		label: 'New conversation background',
		description: 'The drawing behind a new conversation.',
		control: {
			kind: 'select',
			options: [
				{ value: 'observatory', label: 'Open dome' },
				{ value: 'snow', label: 'First snow' },
				{ value: 'moon', label: 'Moon print' },
				{ value: 'sprout', label: 'Sprout garden' },
				{ value: 'frost', label: 'Frost' },
				{ value: 'exposure', label: 'Long exposure' },
				{ value: 'viaduct', label: 'Stone viaduct' },
				{ value: 'balloons', label: 'Balloons' },
				{ value: 'paper-fish', label: 'Paper fish' },
				{ value: 'whales', label: 'Whales' },
				{ value: 'off', label: 'Off' },
			],
		},
		default: 'observatory',
		appliesWhen: 'now',
		keywords: [
			'background',
			'scene',
			'wallpaper',
			'animation',
			'observatory',
			'winter',
			'snow',
			'moon',
			'garden',
			'frost',
			'stars',
			'viaduct',
			'train',
			'balloons',
			'fish',
			'whales',
			'sea',
			'empty',
		],
	},
	{
		id: 'interface-font',
		owner: 'renderer-mirror',
		label: 'Interface font',
		description: 'The font of menus, sidebars and panels.',
		control: {
			kind: 'select',
			options: [
				{ value: 'app', label: 'Namzu’s own', help: 'Geist, with Geist Mono for code.' },
				{
					value: 'system',
					label: 'Your device’s',
					help: 'The fonts your system uses for text and code.',
				},
			],
		},
		default: 'app',
		appliesWhen: 'now',
		keywords: [
			'The typeface of the interface: Namzu’s own, your device’s, or a font installed on this computer. Code and the terminal use the Code font below.',
			'font',
			'typeface',
			'type',
			'geist',
			'system',
			'text',
			'mono',
			'code',
			'ui font',
			'chat font',
			'text size',
			'size',
			'installed',
		],
	},
	{
		id: 'response-font',
		key: 'responseFont',
		owner: 'desktop',
		label: 'Response font',
		description: 'The font of replies in a conversation.',
		control: { kind: 'text', maxLength: 90, placeholder: 'Match interface' },
		default: RESPONSE_FONT_MATCH,
		appliesWhen: 'now',
		keywords: [
			'The typeface of the replies in a conversation. Match interface follows the interface font. Code keeps the code font.',
			'Your device’s',
			'Namzu’s own',
			'font',
			'typeface',
			'reply',
			'replies',
			'answer',
			'chat font',
			'serif',
			'reading',
		],
	},
	{
		id: 'transcript-detail',
		key: 'transcriptDetail',
		owner: 'desktop',
		label: 'Transcript view',
		description: 'How much of the work a conversation shows.',
		control: {
			kind: 'select',
			options: [
				{
					value: 'answers',
					label: 'Answers only',
					help: 'The work and the thinking are folded away.',
				},
				{
					value: 'commands',
					label: 'Commands',
					help: 'Work lines and commands, with output folded.',
				},
				{
					value: 'everything',
					label: 'Everything',
					help: 'Output open, and the thinking shown.',
				},
			],
		},
		default: 'commands',
		appliesWhen: 'now',
		keywords: ['detail', 'thinking', 'output', 'tool calls', 'commands', 'focus', 'verbose'],
	},
	{
		id: 'transcript-text-size',
		key: 'transcriptTextSize',
		owner: 'desktop',
		label: 'Transcript text size',
		description: 'How large the words of a conversation are, and the space between its lines.',
		control: {
			kind: 'select',
			options: [
				{ value: 'small', label: 'Small', help: '14 px text on a 20 px line.' },
				{ value: 'medium', label: 'Medium', help: '15 px text on a 22 px line.' },
				{ value: 'large', label: 'Large', help: '17 px text on a 26 px line.' },
			],
		},
		default: 'medium',
		appliesWhen: 'now',
		keywords: ['font size', 'text size', 'zoom', 'bigger', 'smaller', 'reading', 'line height'],
	},
	{
		id: 'transcript-width',
		key: 'transcriptWidth',
		owner: 'desktop',
		label: 'Transcript width',
		description: 'Maximum width of the conversation and the box you type in.',
		control: {
			kind: 'select',
			options: [
				{ value: 'narrow', label: 'Narrow', help: 'The width Namzu has always had.' },
				{ value: 'medium', label: 'Medium', help: '128 px wider.' },
				{ value: 'wide', label: 'Wide', help: '256 px wider.' },
			],
		},
		default: 'narrow',
		appliesWhen: 'now',
		keywords: [
			'How wide the conversation and the box you type in are.',
			'column',
			'wide',
			'narrow',
			'layout',
			'width',
			'measure',
		],
	},
	{
		id: 'type-to-write',
		key: 'typeToWrite',
		owner: 'desktop',
		label: 'Type anywhere to write a message',
		description: 'With nothing else selected, what you type goes into the message box.',
		control: toggle,
		default: true,
		appliesWhen: 'now',
		keywords: ['keyboard', 'typing', 'focus', 'composer', 'start typing'],
	},
	{
		id: 'open-files-in',
		key: 'openFilesIn',
		owner: 'desktop',
		label: 'Open files in',
		description: 'The editor that opens a file or a project folder.',
		control: {
			kind: 'select',
			options: [
				{ value: '', label: 'First found' },
				{ value: 'vscode', label: 'VS Code' },
				{ value: 'cursor', label: 'Cursor' },
			],
		},
		default: '',
		appliesWhen: 'now',
		keywords: ['editor', 'ide', 'code', 'VS Code', 'Cursor'],
	},
	{
		id: 'app-zoom',
		key: 'appZoom',
		owner: 'desktop',
		label: 'Zoom',
		description: 'Make everything in Namzu larger or smaller.',
		control: { kind: 'number', min: APP_ZOOM_MIN, max: APP_ZOOM_MAX, unit: '%' },
		default: 100,
		appliesWhen: 'now',
		keywords: ['accessibility', 'size', 'scale', 'larger', 'smaller', 'bigger', 'magnify'],
	},
	{
		id: 'contrast',
		key: 'contrast',
		owner: 'desktop',
		label: 'Contrast',
		description: "Stronger lines and text, or follow your device's contrast setting.",
		control: {
			kind: 'select',
			options: [
				{ value: 'system', label: 'System' },
				{ value: 'more', label: 'Increased' },
			],
		},
		default: 'system',
		appliesWhen: 'now',
		keywords: ['accessibility', 'faint', 'borders', 'lines', 'legibility', 'high contrast'],
	},
	{
		id: 'motion',
		key: 'motion',
		owner: 'desktop',
		label: 'Motion',
		description: "Less animation, or follow your device's reduce-motion setting.",
		control: {
			kind: 'select',
			options: [
				{ value: 'system', label: 'System' },
				{ value: 'reduce', label: 'Reduce' },
				{ value: 'full', label: 'Full' },
			],
		},
		default: 'system',
		appliesWhen: 'now',
		keywords: [
			'System follows your device’s reduce-motion setting. Reduce stops the streaming and panel animations. Full keeps them even when your device asks for less.',
			'animation',
			'animations',
			'reduce motion',
			'reduced motion',
			'accessibility',
			'transition',
		],
	},
	{
		id: 'code-theme-light',
		key: 'lightCodeTheme',
		owner: 'desktop',
		label: 'Light code theme',
		description: 'Code colors while Namzu is light, shown in the sample below.',
		control: {
			kind: 'select',
			options: CODE_THEMES.map(({ value, label, help }) => ({ value, label, help })),
		},
		default: 'default',
		appliesWhen: 'now',
		keywords: [
			'Light code colours',
			'The colours of code in replies, diffs and file views while Namzu is light. The card below shows a sample.',
			'code',
			'syntax',
			'highlight',
			'colour',
			'color',
			'theme',
			'diff',
			'light',
		],
	},
	{
		id: 'code-theme-dark',
		key: 'darkCodeTheme',
		owner: 'desktop',
		label: 'Dark code theme',
		description: 'Code colors while Namzu is dark, shown in the sample below.',
		control: {
			kind: 'select',
			options: CODE_THEMES.map(({ value, label, help }) => ({ value, label, help })),
		},
		default: 'default',
		appliesWhen: 'now',
		keywords: [
			'Dark code colours',
			'The colours of code in replies, diffs and file views while Namzu is dark. The card below shows a sample.',
			'code',
			'syntax',
			'highlight',
			'colour',
			'color',
			'theme',
			'diff',
			'dark',
		],
	},
	{
		id: 'code-font',
		key: 'codeFont',
		owner: 'desktop',
		label: 'Code font',
		description: "A monospace font for code and the terminal, or empty for Namzu's own.",
		control: { kind: 'text', maxLength: 80, placeholder: 'Namzu’s own' },
		default: '',
		appliesWhen: 'now',
		keywords: [
			'A monospace font, such as one installed on this computer. Used by code blocks, diffs, file views and the terminal in Namzu. Empty keeps Namzu’s own.',
			'font',
			'monospace',
			'mono',
			'typeface',
			'terminal',
			'diff',
			'code',
			'ligature',
		],
	},
	{
		id: 'code-font-size',
		key: 'codeFontSize',
		owner: 'desktop',
		label: 'Code font size',
		description: 'Applies to code blocks, diffs, file views and the terminal.',
		control: { kind: 'number', min: CODE_FONT_SIZE_MIN, max: CODE_FONT_SIZE_MAX, unit: 'px' },
		default: CODE_FONT_SIZE_DEFAULT,
		appliesWhen: 'now',
		keywords: [
			'The size of text in code blocks, diffs, file views and the terminal.',
			...Array.from(
				{ length: CODE_FONT_SIZE_MAX - CODE_FONT_SIZE_MIN + 1 },
				(_, index) => `${CODE_FONT_SIZE_MIN + index} px`,
			),
			'font size',
			'text size',
			'code',
			'terminal',
			'bigger',
			'smaller',
			'zoom',
		],
	},
	{
		id: 'conversation-tabs',
		key: 'showConversationTabs',
		owner: 'desktop',
		label: 'Show conversation tabs',
		description: 'Show a tab for each open conversation above the conversation.',
		control: toggle,
		default: false,
		appliesWhen: 'now',
		keywords: ['tabs', 'strip', 'bar', 'conversations', 'window', 'layout'],
	},
	{
		id: 'spell-check',
		key: 'spellCheck',
		owner: 'desktop',
		label: 'Spell check',
		description: 'Underlines misspelled words as you type.',
		control: toggle,
		default: true,
		appliesWhen: 'now',
		keywords: ['spelling', 'spell', 'typo', 'underline', 'dictionary', 'suggestions'],
	},
	{
		id: 'commit-instructions',
		key: 'commitInstructions',
		owner: 'desktop',
		label: 'Commit instructions',
		description: 'Followed when a commit message is written for you.',
		control: { kind: 'text', maxLength: 4000 },
		default: '',
		appliesWhen: 'now',
		keywords: ['git', 'commit', 'message', 'style', 'convention'],
	},
	{
		id: 'draft-pull-requests',
		key: 'createDraftPullRequests',
		owner: 'desktop',
		label: 'Create draft pull requests',
		description: 'A pull request you create here is a draft unless you choose otherwise.',
		control: toggle,
		default: true,
		appliesWhen: 'now',
		keywords: ['git', 'pull request', 'pr', 'draft', 'github'],
	},
	{
		id: 'confirm-move-conversation',
		key: 'confirmMoveConversation',
		owner: 'desktop',
		label: 'Confirm before moving conversations',
		description: 'Show what stays behind before a conversation moves to another project.',
		control: toggle,
		default: true,
		appliesWhen: 'now',
		keywords: ['move', 'project', 'folder', 'conversation', 'confirm', 'ask', 'dialog'],
	},
	{
		id: 'auto-dismiss-popups',
		key: 'autoDismissPopups',
		owner: 'desktop',
		label: 'Auto-dismiss popups',
		description: "Close short notices, such as 'Copied to clipboard', after a few seconds.",
		control: toggle,
		default: true,
		appliesWhen: 'now',
		keywords: [
			'Close popups by themselves',
			'The short notices at the bottom of a conversation leave after a few seconds. Off, each one stays until you close it.',
			'toast',
			'toasts',
			'notice',
			'notification',
			'popup',
			'dismiss',
			'timeout',
			'banner',
		],
	},
	{
		id: 'virtualize-conversations',
		key: 'virtualizeConversations',
		owner: 'desktop',
		label: 'Render long conversations lazily',
		description: 'Leave messages off screen undrawn so long conversations stay fast.',
		control: toggle,
		default: true,
		appliesWhen: 'now',
		keywords: [
			'Skip drawing what is off screen',
			'Long conversations and the conversation list leave the parts you cannot see undrawn until you scroll to them. Turn it off to draw everything, which can be slower in a long conversation.',
			'virtualize',
			'virtualise',
			'performance',
			'long conversation',
			'scroll',
			'lag',
			'slow',
			'render',
		],
	},

	{
		id: 'last-settings-section',
		key: 'lastSettingsSection',
		owner: 'desktop',
		label: 'Last section of Settings',
		description: 'Settings opens on the section you looked at last.',
		control: {
			kind: 'select',
			options: SETTINGS_SECTIONS.map((value) => ({
				value,
				label: value.charAt(0).toUpperCase() + value.slice(1),
			})),
		},
		default: 'general',
		appliesWhen: 'now',
		hidden: true,
	},

	{
		id: 'new-conversation-model',
		key: 'newConversationModel',
		owner: 'desktop',
		label: 'Model for new conversations',
		description: 'Use the last picked model or choose a specific model.',
		control: { kind: 'model' },
		default: null,
		appliesWhen: 'now',
		appliesNote: 'Applies to new conversations on the chosen engine.',
	},

	// Updates
	{
		id: 'version',
		owner: 'view',
		label: 'Desktop app version',
		description: 'The version you have, when Namzu last checked, and a button to check now.',
		control: panel,
		appliesWhen: 'now',
		keywords: [
			'Namzu Desktop version',
			'update',
			'updates',
			'güncelle',
			'güncelleme',
			'version',
			'upgrade',
			'download',
			'restart',
			'latest',
			'check for updates',
		],
	},
	{
		id: 'auto-download',
		key: 'autoDownloadUpdates',
		owner: 'desktop',
		label: 'Download updates automatically',
		description:
			'When off, a new version is only offered with a badge, and nothing is downloaded until you ask.',
		control: toggle,
		default: true,
		appliesWhen: 'now',
		appliesNote: 'Applies from the next check for updates.',
		keywords: ['update', 'background', 'badge'],
	},
	{
		id: 'install-when-idle',
		key: 'installUpdatesWhenIdle',
		owner: 'desktop',
		label: 'Update when the computer is idle',
		description:
			'After an hour without use, restart into a downloaded update, unless Namzu is busy or a message is unsent.',
		control: toggle,
		default: false,
		appliesWhen: 'now',
		keywords: ['update', 'restart', 'idle', 'inactive', 'automatic', 'unattended'],
	},
	{
		id: 'engine-delivery',
		owner: 'view',
		label: 'Namzu engine',
		description: 'The engine Namzu runs, its version and whether an update is waiting.',
		control: panel,
		appliesWhen: 'now',
		keywords: ['engine', 'kernel', 'command line', 'version', 'feed'],
	},
	{
		id: 'keep-engine',
		key: 'keepEngineUpToDate',
		owner: 'desktop',
		label: 'Keep the engine up to date',
		description:
			'Fetch newer engines in the background and use them the next time a project opens.',
		control: toggle,
		default: true,
		appliesWhen: 'now',
		appliesNote: 'A newer engine starts the next time a project opens.',
		keywords: ['engine', 'kernel', 'update', 'background', 'command line'],
	},

	// Speech
	{
		id: 'voice',
		owner: 'view',
		label: 'Read replies aloud',
		description: 'Replies are read aloud by a voice that runs on this device.',
		control: panel,
		appliesWhen: 'now',
		keywords: [
			'Voice',
			'Turkish speech that runs on this device: download, remove and options.',
			'speech',
			'tts',
			'read aloud',
			'install',
			'remove',
			'turkish',
			'language',
		],
	},
	{
		id: 'voice-input',
		owner: 'view',
		label: 'Voice input',
		description: 'What you say is turned into text on this computer and never sent as audio.',
		control: panel,
		appliesWhen: 'now',
		keywords: [
			'Talk to Namzu in Turkish: download, remove and microphone permission.',
			'microphone',
			'mic',
			'speech to text',
			'dictation',
			'talk',
			'listen',
			'turkish',
		],
	},

	// About
	{
		id: 'about',
		owner: 'view',
		label: 'About Namzu',
		description: 'Versions of the app and its command line.',
		control: panel,
		appliesWhen: 'now',
		keywords: ['version', 'update', 'check for updates', 'güncelle', 'cli', 'sdk', 'build'],
	},
	{
		id: 'folders',
		owner: 'view',
		label: 'Data folders',
		description:
			'Logs, crash reports and the downloaded voice are safe to delete, but keep the Namzu home folder.',
		control: panel,
		appliesWhen: 'now',
		keywords: [
			'Where Namzu keeps its files, and a way to open them',
			'explorer',
			'finder',
			'logs',
			'diagnostics',
			'crash',
			'crash reports',
			'storage',
			'open',
		],
	},
]

/**
 * Every Desktop-owned setting. Which page it is on comes from the one placement table
 * (`settings-placement.ts`), so a row is moved there and nowhere else.
 */
export const SETTINGS_CATALOGUE: readonly CatalogueEntry[] = CATALOGUE_ROWS.map((row) => {
	const placed = placementOfId(row.id)
	if (!placed) throw new Error(`The setting ${row.id} has no place in the settings pages.`)
	return { ...row, section: placed.section }
})

/** The entries that save to `desktop-settings.json`. */
export const DESKTOP_KEYED_ENTRIES: readonly (CatalogueEntry & { key: keyof DesktopSettings })[] =
	SETTINGS_CATALOGUE.filter(
		(entry): entry is CatalogueEntry & { key: keyof DesktopSettings } => entry.key !== undefined,
	)

export function catalogueEntry(id: string): CatalogueEntry {
	const entry = SETTINGS_CATALOGUE.find((item) => item.id === id)
	if (!entry) throw new Error(`No setting is described as ${id}.`)
	return entry
}

/** The sentence a row says about when its change applies. */
export function appliesText(entry: CatalogueEntry): string {
	return entry.appliesNote ?? CATALOGUE_APPLIES_TEXT[entry.appliesWhen]
}

/** Whether `value` is one this entry's control can hold. */
export function catalogueAccepts(entry: CatalogueEntry, value: unknown): boolean {
	if (entry.control.kind === 'model')
		return (
			value === null ||
			(readRememberedModel(value) !== undefined &&
				Object.keys(value as object).every((key) =>
					['engine', 'provider', 'model', 'label'].includes(key),
				))
		)
	if (entry.control.kind === 'toggle') return typeof value === 'boolean'
	if (entry.control.kind === 'select')
		return (
			entry.control.options.some((option) => option.value === value) ||
			// A chosen sound file is not one of the listed values.
			(entry.key === 'notificationSound' && customNoticeSound(value) !== undefined)
		)
	if (entry.control.kind === 'number')
		return (
			typeof value === 'number' &&
			Number.isInteger(value) &&
			value >= entry.control.min &&
			value <= entry.control.max
		)
	if (entry.control.kind === 'shortcut') return isShortcutSetting(value)
	if (entry.control.kind === 'words') return isDictationWords(value)
	if (entry.control.kind === 'command-shortcuts')
		return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
	if (entry.control.kind === 'text') {
		if (typeof value !== 'string' || value.length > entry.control.maxLength) return false
		if (entry.key === 'responseFont')
			return (
				value === RESPONSE_FONT_MATCH ||
				value === 'app' ||
				value === 'system' ||
				storedFamily(value) !== undefined
			)
		// A device's own name, which may hold any mark; only control characters are refused.
		if (entry.key === 'microphone' || entry.key === 'speaker') return !/\p{Cc}/u.test(value)
		// The person's own prose: any mark and line breaks, no other control character.
		if (entry.key === 'commitInstructions') return !/(?![\t\n\r])\p{Cc}/u.test(value)
		return value === '' || isSafeFontName(value)
	}
	return false
}
