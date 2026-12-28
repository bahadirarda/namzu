/**
 * Where every setting lives in the Settings dialog: one table, read by the page, by search and by
 * the tests. It places two kinds of row:
 *
 * - the Desktop app's own rows, by catalogue id (`settings-catalogue.ts`);
 * - the engine's rows, by config path (the engine describes them; it files them under its own
 *   taxonomy, which Desktop does not copy).
 *
 * Placement is metadata only. No setting id, config path or stored value depends on it, so moving
 * a row never migrates anything and the command line's own settings screens are untouched.
 */
import type { SettingsSection } from './settings-sections.js'

interface PageBlock {
	/** The heading the rows sit under, in the order the page draws it. */
	heading: string
	/** Desktop catalogue ids, in drawing order. */
	ids?: readonly string[]
	/** Engine config paths, in drawing order. */
	paths?: readonly string[]
	/** Inner workings few people change: drawn folded under "Advanced". */
	advanced?: true
}

const GENERAL_WHEN: readonly string[] = ['startup', 'last-settings-section']

/** The pages, in the order of the headings they draw. */
export const SETTINGS_PAGES: Readonly<Record<SettingsSection, readonly PageBlock[]>> = {
	models: [
		{
			heading: 'Your models',
			ids: ['models'],
			paths: [
				'customEndpoints',
				'shareDesktopSignIn',
				'credentialStore',
				'providers.m365copilot.baseUrl',
				'providers.m365copilot.leanTools',
				'providers.m365copilot.nudge',
			],
		},
		{
			heading: 'Choosing a model',
			ids: ['new-conversation-model'],
			paths: ['model', 'routing', 'smallModel', 'modelCatalogueRefresh'],
		},
		{ heading: 'Local model library', ids: ['model-library'] },
		{ heading: 'Decision model', paths: ['decision'] },
		{
			heading: 'Reasoning and length',
			paths: [
				'effort',
				'limits.maxResponseTokens',
				'limits.maxReasoningTokens',
				'limits.waitForProviderMs',
			],
		},
		{ heading: 'When a model fails', paths: ['refusalFallback'] },
	],
	usage: [
		{ heading: 'Your usage limits', ids: ['usage-limits'] },
		{ heading: 'Spending limits', paths: ['limits.costLimitUsd', 'limits.tokenBudget'] },
	],
	general: [
		{ heading: 'When Namzu starts', ids: GENERAL_WHEN },
		{
			heading: 'Conversations',
			ids: ['follow-up-behavior', 'confirm-move-conversation', 'open-files-in'],
		},
		{ heading: 'Import', ids: ['import-setup'] },
		{ heading: 'Region', paths: ['language', 'timeZone', 'timeFormat'] },
	],
	appearance: [
		{
			heading: 'Theme and fonts',
			ids: ['theme', 'home-scene', 'interface-font', 'response-font'],
		},
		{
			heading: 'Conversation',
			ids: [
				'transcript-detail',
				'transcript-text-size',
				'transcript-width',
				'conversation-tabs',
				'spell-check',
			],
			paths: ['statusMarks'],
		},
		{
			heading: 'Code',
			ids: ['code-theme-light', 'code-theme-dark', 'code-font', 'code-font-size'],
		},
		{ heading: 'Accessibility', ids: ['app-zoom', 'motion', 'contrast'] },
		{ heading: 'Popups', ids: ['auto-dismiss-popups'] },
	],
	'your-namzu': [
		{ heading: 'Instructions', ids: ['standingInstructions'] },
		{
			heading: 'Memory',
			ids: ['savedMemory'],
			paths: [
				'memory.fromConversations',
				'memory.searchPastConversations',
				'memory.recall',
				'memory.identifierGrounding',
				'memory.select',
				'memory.curation',
				'memory.retireAfterDays',
			],
		},
		{ heading: 'Replies', paths: ['outputStyle', 'closingSummary', 'promptSuggestions'] },
		{
			heading: 'Learning',
			paths: ['learningObservations', 'skills.suggest', 'skills.suggestMinToolCalls'],
		},
	],
	capabilities: [
		{
			heading: 'Web and browser',
			ids: [
				'browser-auto-open',
				'browser-cookies',
				'agent-browser',
				'open-links-in-browser',
				'open-local-links-in-browser',
				'browsing-history',
				'browser-data',
				'browser-allowed-sites',
				'connected-browsers',
			],
			paths: [
				'web.search',
				'web.backend',
				'web.fetch',
				'browser.enabled',
				'browser.defaultProfile',
				'browser.engine',
				'browser.headless',
				'browser.sites',
				'browser.keepOpen',
				'browser.signInWatch',
				'browser.signInDetection',
			],
		},
		{
			heading: 'Code tools',
			paths: ['codeAnalysis.enabled', 'semanticSearch.mode', 'tools.powershell'],
		},
		{ heading: 'Image generation', paths: ['imageGeneration.enabled'] },
		{
			heading: 'Helpers and teammates',
			paths: [
				'workflow.enabled',
				'workflow.sizeGuideline',
				'workflow.sizeWarningTokens',
				'workflow.maxConcurrency',
				'workflow.maxAgents',
				'hypermode',
				'teams.enabled',
				'teams.maxTeammates',
				'teams.idleExitMinutes',
				'teams.shutdownGraceSeconds',
			],
		},
		{
			heading: 'Scheduled tasks',
			// The two keep-awake paths are not drawn: this app's own sleep switches set them.
			// Handing a task back acts in scheduled runs; a conversation here never offers it.
			paths: [
				'schedule.maxConcurrentRuns',
				'handBack.enabled',
				'keepAwake.scheduledRuns',
				'keepAwake.onBattery',
			],
		},
		{
			heading: 'How far Namzu goes',
			paths: [
				'agentSettings',
				'limits.doneGate',
				'limits.maxIterations',
				'limits.timeoutMs',
				'limits.maxHookRefusals',
				'toolResultScreens',
				'progressNudge.mode',
				'progressNudge.afterSeconds',
				'progressNudge.afterCalls',
			],
		},
		{
			heading: 'Long conversations',
			advanced: true,
			paths: [
				'compaction.strategy',
				'compaction.softTargetHeadroom',
				'compaction.autoCompact',
				'compaction.autoCompactPercent',
				'compaction.autoCompactWindowTokens',
				'compaction.contextWindowTokens',
				'compaction.modelSummary',
				'compaction.precompute',
				'compaction.recallEvidence',
				'compaction.resolveEvidenceQueries',
				'compaction.retainedToolPreviewChars',
				'compaction.deduplicateObservations',
				'compaction.consolidate',
				'compaction.idleCompaction',
				'compaction.clearStaleResultsAfterIdle',
				'compaction.idleCompactionMinTokens',
				'compaction.promptCacheTtl',
			],
		},
		{
			heading: 'Your Namzu network',
			paths: [
				'network.enabled',
				'network.acceptMail',
				'network.autoAdmit',
				'network.sameComputer',
				'network.machineName',
			],
		},
	],
	'computer-use': [
		{
			heading: 'Computer Use bar',
			ids: [
				'screen-task-replies',
				'screen-task-notch',
				'screen-task-full-access',
				'screen-task-continuous-voice',
				'screen-task-voice-sounds',
				'screen-task-voice-source',
				'screen-task-voice-shares',
				'screen-task-voice-screens',
				'voice-history-recall',
			],
		},
		{
			heading: 'App permissions',
			ids: ['computer-allowed-apps'],
			paths: [
				'computerUse.enabled',
				'computerUse.browserWindows',
				'computerUse.foreground',
				'computerUse.deniedApps',
				'computerUse.screenSignal',
			],
		},
		{
			heading: 'Models and diagnostics',
			advanced: true,
			paths: [
				'computerUse.timings',
				'computerUse.smallScreenshots',
				'computerUse.model',
				'computerUse.fastModel',
				'computerUse.reasoningModel',
				'computerUse.suggestFastModel',
				'computerUse.offerLocalDecision',
				'computerUse.trail',
			],
		},
	],
	notifications: [
		{
			heading: 'Conversations',
			ids: [
				'attention-signals',
				'notify-permission',
				'notify-question',
				'notify-task-complete',
				'notify-long-reply',
				'notify-error',
				'notify-sound',
			],
		},
		{ heading: 'Scheduled tasks', paths: ['schedule.notifications'] },
	],
	privacy: [
		{ heading: 'Privacy controls', ids: ['screen-recording', 'screen-recording-voice'] },
		{ heading: 'History', paths: ['promptHistory', 'cleanupPeriodDays', 'archiveInactive'] },
		{
			heading: 'Saved conversations',
			paths: [
				'telemetry.sessionExport.destination',
				'telemetry.sessionExport.eventTypes',
				'telemetry.sessionExport.redactors',
			],
		},
		{ heading: 'Traces', paths: ['telemetry.otlp.endpoint', 'telemetry.otlp.headers'] },
	],
	plugins: [
		{
			heading: 'Plugins',
			ids: ['plugins-manage', 'plugins-extensions'],
			paths: [
				'plugins.enabled',
				'plugins.autoDiscovery',
				'plugins.hookTimeoutMs',
				'plugins.allowedScopes',
			],
		},
		{
			heading: 'Connectors',
			ids: ['mcpServers'],
			paths: ['mcpServers', 'env', 'disableMcpSkills'],
		},
		{
			heading: 'Skills',
			paths: ['skills.builtin', 'skills.disabled', 'disableSkillShellExecution'],
		},
		{ heading: 'Hooks', ids: ['runHooks', 'hooks'], paths: ['hooks', 'disableHooks'] },
	],
	projects: [
		{
			heading: 'Your projects',
			ids: ['projects', 'projects-folder', 'retrust', 'trusted-folders'],
		},
		{ heading: 'Project overview', paths: ['coordinator.enabled', 'coordinator.firstTurn'] },
		{
			heading: 'Permissions',
			paths: [
				'permissions.allowBypassMode',
				'permissions.disableAutoMode',
				'permissions.outsideRoot',
				'permissions',
				'permissionChecks',
			],
		},
		{ heading: 'Auto mode', paths: ['permissions.autoMode'] },
		{
			heading: 'Sandbox',
			paths: [
				'sandbox.enabled',
				'sandbox.allowEscape',
				'sandbox.allowUnattendedEscape',
				'sandbox.excludedCommands',
				'sandbox.requireIsolation',
				'sandbox.workspace',
				'sandbox.teardownTimeoutMs',
			],
		},
		{
			heading: 'Files',
			paths: [
				'additionalDirectories',
				'respectGitignore',
				'instructionExcludes',
				'includeGitInstructions',
			],
		},
		{ heading: 'Git', ids: ['commit-instructions', 'draft-pull-requests'] },
		{
			heading: 'Worktrees',
			ids: ['worktrees-manage'],
			paths: [
				'attribution',
				'worktrees.branchPrefix',
				'worktrees.location',
				'worktrees.sparseFolders',
				'worktrees.baseRef',
				'worktrees.symlinkDirectories',
			],
		},
	],
	// This app's own terminal tabs. The terminal app's rows are not drawn here (see below).
	terminal: [{ heading: 'Terminal tab', ids: ['terminal-shell', 'terminal-restore'] }],
	keyboard: [
		{ heading: 'Message box', ids: ['composer-enter', 'type-to-write'] },
		{ heading: 'Command shortcuts', ids: ['command-shortcuts'] },
		{
			heading: 'Global shortcuts',
			ids: [
				'quick-entry-shortcut',
				'mini-window-shortcut',
				'dictation-shortcut',
				'voice-input-way',
				'voice-shortcut',
				'control-bar-shortcut',
				'control-voice-shortcut',
				'control-stop-shortcut',
			],
		},
	],
	desktop: [
		{
			heading: 'Updates',
			ids: ['version', 'auto-download', 'pause-on-metered', 'install-when-idle'],
		},
		{ heading: 'Startup', ids: ['run-on-startup'] },
		{ heading: 'Keep awake', ids: ['keep-awake', 'keep-awake-working', 'keep-awake-battery'] },
		{
			heading: 'Voice',
			ids: [
				'microphone',
				'speaker',
				'dictate-anywhere-shortcut',
				'dictate-anywhere-hold',
				'dictate-anywhere-mute',
				'dictation-cleanup',
				'dictation-words',
				'voice',
				'voice-input',
			],
		},
		{
			heading: 'System',
			ids: [
				'hardware-acceleration',
				'system-tray',
				'virtualize-conversations',
				'schedule-background',
			],
		},
		{
			heading: 'Namzu engine',
			ids: ['engine-delivery', 'keep-engine', 'always-use-bundled-node'],
		},
		{ heading: 'Storage', ids: ['storage', 'export-data'] },
	],
	about: [
		{ heading: 'About Namzu', ids: ['about'] },
		{ heading: 'Data folders', ids: ['folders'] },
	],
}

/**
 * Engine settings that change only the terminal app or the command line, so this app draws no row
 * for them and its search offers none. They stay in the terminal's own settings screens and the
 * config file, and a saved value is left as it is. A trailing dot names every key under it.
 */
const TERMINAL_ONLY_PATHS: readonly string[] = [
	'tui.',
	'composerTriggers.',
	'updates.',
	'statusLine',
	'format',
	'quiet',
	'profiles',
	'fast',
	'workflow.keywordTrigger',
	// The terminal app's starting mode; this app starts in the mode last picked for the project.
	'permissions.defaultMode',
	// Goal rounds and learning by itself run only where the terminal app drives the conversation.
	'goal.',
	'learningGenerator.',
	// Only the terminal app offers to keep a finished task as a skill, keeps a history of what was
	// typed, and removes old conversations when it starts.
	'skills.suggest',
	'skills.suggestMinToolCalls',
	'promptHistory',
	'cleanupPeriodDays',
	// The terminal app is what runs the Namzu network: this app's conversations are not on it.
	'network.',
]

export function actsOnlyInTerminal(path: string): boolean {
	return TERMINAL_ONLY_PATHS.some((entry) =>
		entry.endsWith('.') ? path.startsWith(entry) : path === entry,
	)
}

/** Whether a page's heading is drawn folded under "Advanced". */
export function isAdvancedHeading(section: SettingsSection, heading: string): boolean {
	return SETTINGS_PAGES[section].some((block) => block.heading === heading && block.advanced)
}

export interface Placement {
	section: SettingsSection
	heading: string
	/** Position on the whole page: the order the rows are drawn in. */
	order: number
}

function build(kind: 'ids' | 'paths'): ReadonlyMap<string, Placement> {
	const table = new Map<string, Placement>()
	for (const [section, blocks] of Object.entries(SETTINGS_PAGES) as [
		SettingsSection,
		readonly PageBlock[],
	][]) {
		let order = 0
		for (const block of blocks)
			for (const key of block[kind] ?? []) {
				if (table.has(key)) throw new Error(`${key} is placed twice.`)
				table.set(key, { section, heading: block.heading, order: order++ })
			}
	}
	return table
}

const BY_ID = build('ids')
const BY_PATH = build('paths')

/** Where a Desktop catalogue row lives. */
export function placementOfId(id: string): Placement | undefined {
	return BY_ID.get(id)
}

/** Where an engine setting lives; `undefined` for a path this table does not know (a newer engine). */
export function placementOfPath(path: string): Placement | undefined {
	return BY_PATH.get(path)
}

export const PLACED_IDS: readonly string[] = [...BY_ID.keys()]
export const PLACED_PATHS: readonly string[] = [...BY_PATH.keys()]

/** The headings of a page, top to bottom. */
export function pageHeadings(section: SettingsSection): string[] {
	return SETTINGS_PAGES[section].map((block) => block.heading)
}

/**
 * The engine files its rows under sections the dialog used to copy. A row this table has not met
 * (an engine newer than the app) still lands on a page: the old section's successor.
 */
export const ENGINE_SECTION_SUCCESSOR: Readonly<Record<string, SettingsSection>> = {
	general: 'general',
	models: 'models',
	agent: 'your-namzu',
	tools: 'capabilities',
	projects: 'projects',
	appearance: 'appearance',
	terminal: 'terminal',
	telemetry: 'privacy',
	updates: 'desktop',
}

/** The old section name a row was filed under, as words search still answers to. */
export const ENGINE_SECTION_OLD_NAME: Readonly<Record<string, string>> = {
	agent: 'Agent',
	tools: 'Tools',
	telemetry: 'Telemetry',
	updates: 'Updates',
	terminal: 'Terminal',
	projects: 'Projects',
}

/** Old section names for Desktop rows that moved, kept as search words (`Agent`, `Tools`, `Speech`, `Updates`). */
export const LEGACY_ID_WORDS: Readonly<Record<string, readonly string[]>> = {
	voice: ['Speech'],
	'voice-input': ['Speech'],
	standingInstructions: ['Agent'],
	savedMemory: ['Agent'],
	'keep-awake-working': ['Agent', 'While Namzu works'],
	'keep-awake-battery': ['Agent', 'While Namzu works'],
	mcpServers: ['Tools'],
	runHooks: ['Tools'],
	hooks: ['Tools'],
	'browser-auto-open': ['Tools'],
	'browser-cookies': ['Tools'],
	'agent-browser': ['Tools'],
	'open-links-in-browser': ['Tools'],
	'browser-data': ['Tools'],
	'always-use-bundled-node': ['Tools'],
	'connected-browsers': ['Tools'],
	version: ['Updates'],
	'auto-download': ['Updates'],
	'install-when-idle': ['Updates'],
	'engine-delivery': ['Updates'],
	'keep-engine': ['Updates'],
	'plugins-manage': ['Extensions', 'Tools', 'Desktop app'],
	'plugins-extensions': ['Extensions'],
	'trusted-folders': ['Desktop app'],
	'quick-entry-shortcut': ['Desktop app'],
	'mini-window-shortcut': ['Desktop app'],
	'dictation-shortcut': ['Desktop app'],
	'voice-input-way': ['Desktop app'],
	'voice-shortcut': ['Desktop app'],
	'control-bar-shortcut': ['Desktop app'],
	'control-voice-shortcut': ['Desktop app'],
	'control-stop-shortcut': ['Desktop app'],
	microphone: ['Speech'],
}
