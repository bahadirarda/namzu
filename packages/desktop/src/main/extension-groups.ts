import { CONTEXT_REQUEST, SET_AUTO_COMPACT_REQUEST } from '../shared/context-protocol.js'
import { GOAL_METHODS } from '../shared/goal-protocol.js'
import { SCHEDULE_ACTION_METHODS, SCHEDULE_METHODS } from '../shared/schedule-protocol.js'
import {
	TERMINAL_CLOSE_CONSOLE_METHOD,
	TERMINAL_METHODS,
	TERMINAL_ORDERED_OUTPUT_METHOD,
} from '../shared/terminal-protocol.js'
import { PAL_COMMUNICATION_METHODS } from './pal-communication.js'

/**
 * The methods the app probes for after `initialize`, in the groups it turns on together: a group is
 * on only when the host lists every method of it. One list, read by the connection and by the
 * desktop-contract test, which compares it with packages/cli/desktop-contract/inventory.json so that
 * a method the app starts relying on is recorded for the engine's guard.
 */
export const OPTIONAL_EXTENSION_GROUPS = {
	tasks: ['namzu/tasks/list'],
	agents: ['namzu/agents/list', 'namzu/agents/read', 'namzu/agents/stop'],
	agentPause: ['namzu/agents/pause'],
	agentMessage: ['namzu/agents/send'],
	workflows: ['namzu/workflows/list', 'namzu/workflows/stop', 'namzu/workflows/skip'],
	palCommunication: PAL_COMMUNICATION_METHODS,
	sideChat: ['namzu/side-chat/ask', 'namzu/side-chat/cancel'],
	goals: Object.values(GOAL_METHODS),
	computerSession: ['namzu/computer/session'],
	deniedApps: ['namzu/computer/denied-apps'],
	promptSuggestion: ['namzu/prompt-suggestion/ask'],
	/** Dictated text, tidied by the small model. */
	dictationCleanup: ['namzu/dictation/clean'],
	conversationActions: [
		'namzu/conversations/rename',
		'namzu/conversations/fork',
		'namzu/conversations/markdown',
	],
	/** A name offered while a rename field stands empty. */
	titleSuggestion: ['namzu/conversations/title/suggest'],
	conversationMove: ['namzu/conversations/move'],
	archivedConversations: ['namzu/conversations/archived', 'namzu/conversations/unarchive'],
	archiveManagement: ['namzu/conversations/delete'],
	/** A removal the engine refuses once the conversation was restored. */
	archivedOnlyDelete: ['namzu/conversations/delete_archived'],
	terminals: Object.values(TERMINAL_METHODS),
	terminalOrderedOutput: [TERMINAL_ORDERED_OUTPUT_METHOD],
	terminalCloseConsole: [TERMINAL_CLOSE_CONSOLE_METHOD],
	providerSetup: [
		'namzu/providers/connections',
		'namzu/providers/save_key',
		'namzu/providers/remove_key',
		'namzu/providers/test',
		'namzu/providers/refresh',
	],
	customEndpoints: [
		'namzu/providers/custom/list',
		'namzu/providers/custom/add',
		'namzu/providers/custom/change',
		'namzu/providers/custom/remove',
		'namzu/providers/custom/check',
	],
	providerSignIn: [
		'namzu/providers/signin/available',
		'namzu/providers/signin/start',
		'namzu/providers/signin/status',
		'namzu/providers/signin/cancel',
		'namzu/providers/signin/complete',
	],
	providerSignOut: ['namzu/providers/signin/signout'],
	projectFolders: ['namzu/project/folders'],
	projectContext: ['namzu/project/context'],
	/** Count, pause and stop a project's threads, so they are never cut short without a word. */
	projectThreads: [
		'namzu/project/threads/list',
		'namzu/project/threads/pause',
		'namzu/project/threads/stop-all',
	],
	projectThreadsOpen: ['namzu/project/threads/open'],
	sessionFolder: ['namzu/project/session-folder'],
	projectGit: ['namzu/project/git'],
	limits: ['namzu/limits/refresh'],
	usageReport: ['namzu/usage/report'],
	projectCommit: ['namzu/project/commit-preview', 'namzu/project/commit'],
	projectPush: ['namzu/project/push', 'namzu/project/pr-preview', 'namzu/project/pr-create'],
	projectPr: ['namzu/project/pr'],
	/** The person's own `!` command in a conversation's folder, and its stop. */
	shell: ['namzu/shell/run', 'namzu/shell/stop'],
	mcpActions: [
		'namzu/mcp/login',
		'namzu/mcp/login/status',
		'namzu/mcp/login/cancel',
		'namzu/mcp/logout',
		'namzu/mcp/test',
	],
	mcpServers: ['namzu/mcp/servers', 'namzu/mcp/approve'],
	userMcpServers: [
		'namzu/mcp/user-servers',
		'namzu/mcp/save-user-server',
		'namzu/mcp/remove-user-server',
	],
	mcpSwitch: ['namzu/mcp/set-enabled'],
	/** A connector's page lists its tools and takes a choice for each, and its skills switch. */
	connectorTools: ['namzu/mcp/tools', 'namzu/mcp/tool-choice', 'namzu/mcp/skills'],
	skillsList: ['namzu/skills/list'],
	commandList: ['namzu/commands/list'],
	mentionList: ['namzu/mentions/list'],
	conversationCompaction: ['namzu/conversations/compact'],
	skillsCatalog: ['namzu/skills/catalog', 'namzu/skills/files', 'namzu/skills/read_file'],
	/** Read, edit and copy a custom skill. */
	skillsChange: ['namzu/skills/change'],
	/** The Customize page adds, makes and removes skills: stage a file, install it, create, remove. */
	skillsManage: [
		'namzu/skills/stage',
		'namzu/skills/install',
		'namzu/skills/create',
		'namzu/skills/remove',
	],
	/** The Customize page adds marketplaces and installs, updates and removes plugins; `namzu/ops/cancel` stops a long step. */
	pluginsManage: [
		'namzu/marketplaces/preview',
		'namzu/marketplaces/add',
		'namzu/marketplaces/list',
		'namzu/marketplaces/remove',
		'namzu/marketplaces/update',
		'namzu/marketplaces/available',
		'namzu/plugins/plan',
		'namzu/plugins/stage',
		'namzu/plugins/install',
		'namzu/plugins/enable',
		'namzu/plugins/update_check',
		'namzu/plugins/update',
		'namzu/plugins/uninstall',
		'namzu/ops/cancel',
	],
	/** Read a marketplace and show its owner, plugin count and commit before it is added; a host without it cannot add from the app. */
	marketplaceReview: ['namzu/marketplaces/review'],
	browserStatus: ['namzu/browser/status'],
	/** The Settings section Decision model: read it, change it, test it. A host without all three shows nothing. */
	decisionModel: ['namzu/decision/read', 'namzu/decision/set', 'namzu/decision/test'],
	/** Downloading a model through Ollama, and stopping that download; only a host that lists both gets On this computer offered. */
	decisionLocal: ['namzu/decision/get', 'namzu/decision/get_cancel'],
	/** The host lists the subscriptions signed in now that can answer decisions: the app then offers that choice. */
	decisionSubscription: ['namzu/decision/subscriptions'],
	/** The offer made at the first computer-use step with no decision model: whether it is due, and the answer to it. */
	decisionOffer: ['namzu/decision/offer', 'namzu/decision/offer_answer'],
	/** "Set it up for me": the prepared conversation, and the look at the engine that says it is done. */
	decisionSetup: ['namzu/decision/setup', 'namzu/decision/setup_check'],
	hooksView: ['namzu/hooks/list'],
	/** Approving or turning off what a folder's own files add; a host without it only lists. */
	hooksAnswer: ['namzu/hooks/answer'],
	/** The Scheduled screen reads jobs, one job, its history and the service state; nothing it asks changes a file. */
	scheduleView: Object.values(SCHEDULE_METHODS),
	/** Pause, resume, run now and delete go through the engine's own lifecycle functions; the app starts no scheduler. */
	scheduleActions: Object.values(SCHEDULE_ACTION_METHODS),
	/** The switch that installs or removes the optional schedule service, through the engine's own service code. */
	scheduleService: ['namzu/schedule/service/set'],
	/** The Set up manually form: one task, built by the engine's own rules and left waiting for confirmation. */
	scheduleCreate: ['namzu/schedule/create'],
	/** Review what a held or unconfirmed task will run, then confirm it; only the person's click in Desktop sends the second. */
	scheduleConfirm: ['namzu/schedule/confirm/review', 'namzu/schedule/confirm'],
	/** What a waiting scheduled run asks, and the person's answer; the scheduler carries it out. */
	scheduleAsk: ['namzu/schedule/ask', 'namzu/schedule/answer'],
	/** Take back a rule that an approval of a waiting run added to its task. */
	scheduleAllowed: ['namzu/schedule/allowed/remove'],
	/** Change a task from its form: a review of what saving would confirm, the save, and discarding a proposal. */
	scheduleEdit: [
		'namzu/schedule/edit/review',
		'namzu/schedule/edit/save',
		'namzu/schedule/edit/drop',
	],
	/** The results a scheduled task posted to the conversation it was made in. Read only. */
	scheduleResults: ['namzu/schedule/results'],
	standingInstructions: ['namzu/instructions/get', 'namzu/instructions/set'],
	savedMemory: [
		'namzu/memory/list',
		'namzu/memory/read',
		'namzu/memory/update',
		'namzu/memory/delete',
	],
	contextPanel: [CONTEXT_REQUEST],
	/** The size a model is summarised at, picked in the context panel. */
	autoCompactSize: [SET_AUTO_COMPACT_REQUEST],
	conversationSearch: ['namzu/conversations/search'],
	savedFolders: ['namzu/folders/search', 'namzu/folders/markdown'],
	folderDates: ['namzu/folders/dates'],
	/** A saved chat of another folder, for one whose own engine is not up. */
	folderHistory: ['namzu/folders/history'],
	/** The newest turns of a long conversation, sooner than the whole of it. */
	recentHistory: ['namzu/conversations/recent'],
	/** The files conversations produced, read from their receipts, for the Library page. */
	libraryFiles: ['namzu/folders/files'],
	projectUntrust: ['namzu/project/untrust'],
	projectChanges: ['namzu/project/changes', 'namzu/project/diff'],
	projectBlame: ['namzu/project/blame'],
	projectRepositories: ['namzu/project/repositories'],
	setupImport: ['namzu/import/detect', 'namzu/import/apply'],
	projectStage: ['namzu/project/index-changes', 'namzu/project/index-diff', 'namzu/project/change'],
	projectPrReview: ['namzu/project/pr-review'],
	projectPrAction: ['namzu/project/pr-action'],
	projectBranches: ['namzu/project/branches', 'namzu/project/switch-branch'],
	// Its own group: an engine without it still answers through the list of branches.
	projectWorktreeBase: ['namzu/project/worktree-base'],
	projectReview: ['namzu/project/review'],
	/** Whether changes are checked in the browser, as the project's server file says. */
	projectAutoVerify: ['namzu/project/auto-verify'],
	/** The project's development servers: the Browser pane's menu, cards and log. */
	devServers: [
		'namzu/dev-servers/list',
		'namzu/dev-servers/run',
		'namzu/dev-servers/stop',
		'namzu/dev-servers/log',
	],
	/** Finding the project's server from its files, and writing it into the project's file. */
	devServerFind: ['namzu/dev-servers/detect', 'namzu/dev-servers/add'],
	/** Stopping the servers of a conversation nobody looks at, and starting them again. */
	devServerRest: ['namzu/dev-servers/rest', 'namzu/dev-servers/wake'],
	retryLastTurn: ['namzu/sessions/retry-last-turn'],
	turnRetry: ['namzu/sessions/retry-status', 'namzu/sessions/retry'],
	abandonPaused: ['namzu/sessions/abandon-paused'],
	toolOutput: ['namzu/tools/output'],
	toolImage: ['namzu/tools/image'],
	attachmentImage: ['namzu/conversations/attachment'],
	turnRedo: ['namzu/turns/redo-preview', 'namzu/turns/redo'],
	turnRewind: ['namzu/turns/rewind'],
	conversationRewind: ['namzu/conversations/rewind-switch'],
	turnTakeBack: ['namzu/conversations/take-back'],
	turnUndo: ['namzu/turns/undo-status', 'namzu/turns/undo-preview', 'namzu/turns/undo'],
	liveInput: ['namzu/conversations/input/status', 'namzu/conversations/input'],
	// Its own group: an engine without it still takes live messages.
	liveInputWithdraw: ['namzu/conversations/input/withdraw'],
	livePermissionMode: ['namzu/session/set-permission-mode'],
	questionAnswer: ['namzu/session/answer-question'],
	backgroundCommands: ['namzu/jobs/background'],
	browserRevoke: ['namzu/session/revoke-browser'],
	conversationAllows: ['namzu/session/conversation-allows'],
	pals: [
		'namzu/pals/list',
		'namzu/pals/get',
		'namzu/pals/create',
		'namzu/pals/update',
		'namzu/pals/conversations/list',
		'namzu/pals/conversations/claim',
		'namzu/pals/computer/status',
		'namzu/pals/computer/start',
		'namzu/pals/computer/stop',
		'namzu/pals/computer/screen',
	],
	palInboxStart: ['namzu/pals/inbox/status', 'namzu/pals/inbox/start'],
	extensions: [
		'namzu/extensions/list',
		'namzu/extensions/add',
		'namzu/extensions/license',
		'namzu/extensions/notice',
		'namzu/extensions/acknowledge',
		'namzu/extensions/enable',
		'namzu/extensions/disable',
		'namzu/extensions/unlock',
		'namzu/extensions/remove',
		'namzu/extensions/grant',
		'namzu/extensions/revoke',
		'namzu/extensions/query',
		'namzu/extensions/settings/get',
		'namzu/extensions/settings/set',
		'namzu/extensions/audit',
		'namzu/extensions/background/get',
		'namzu/extensions/background/set',
		'namzu/extensions/ui',
		'namzu/extensions/action',
		'namzu/extensions/runner',
	],
	palComputerControl: [
		'namzu/pals/computer/take_over',
		'namzu/pals/computer/return_control',
		'namzu/pals/computer/input',
	],
	/** The engine takes the Browser pane's events: the agent's browser can run in a tab of the pane. */
	agentBrowserPane: ['namzu/browser/pane/event', 'namzu/browser/pane/state'],
} as const satisfies Record<string, readonly string[]>

export type OptionalExtensionGroup = keyof typeof OPTIONAL_EXTENSION_GROUPS
