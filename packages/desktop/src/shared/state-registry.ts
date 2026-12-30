/**
 * The interface-state registry: every key the window may keep across a close, declared once.
 *
 * A key the registry does not know is refused on write and dropped on load, so nothing lands in
 * the store by accident, and each key says how large it may grow and what a restart does with it.
 * Key names are the strings the renderer already used in `localStorage`, so the migration is a
 * copy and a stored layout is never reshaped on its way in.
 *
 * Never stored, by design: secrets and tokens, the contents of a page or an extension view, the
 * clipboard, a live shell, and transient dialogs and menus. Those have no entry here, so they
 * cannot be written.
 */

/** Whose state a key is. A conversation or a project that no longer exists takes its keys with it. */
export type StateScope = 'app' | 'window' | 'project' | 'conversation'

/**
 * What a restart does with a key.
 * - `always`: restored after a quit, an update, a reboot and a crash (from the last checkpoint).
 * - `soft`: restored after a quit, an update and a reboot; after a crash it resets to its default,
 *   because a selection made just before a crash may be what crashed.
 */
export type StateRestore = 'always' | 'soft'

export interface StateKeyDef {
	/** Stable name, for logs and docs. */
	readonly id: string
	readonly scope: StateScope
	/** The key's exact name, or the start of a family of names. */
	readonly match: { readonly exact: string } | { readonly prefix: string }
	/** The most bytes one value may take. A larger value is refused, never cut. */
	readonly maxBytes: number
	readonly restore: StateRestore
	/**
	 * For a family of keys: the most entries kept. Past it the entry written longest ago goes, so a
	 * family that grows with use (one key per file or conversation) cannot grow without end.
	 */
	readonly maxEntries?: number
	/** For a `conversation` key: the id its name carries, so it can be pruned with the conversation. */
	readonly ownerOf?: (key: string) => string | undefined
	/**
	 * A key Desktop 0.8.105 does not know. It drops such a key when it rewrites the state file, so
	 * the key is kept in a file beside it.
	 */
	readonly apart?: true
	/** For a `conversation` key: what an archived conversation must still have when it comes back. */
	readonly keptArchived?: true
}

const after = (prefix: string) => (key: string) => key.slice(prefix.length) || undefined

const KIB = 1024

const BROWSER_TABS_PREFIX = 'browser.tabs.'

export const browserTabsKey = (conversationId: string): string =>
	`${BROWSER_TABS_PREFIX}${conversationId}`

const UNSENT_HOME_PREFIX = 'namzu.unsent-home.'

/** A pane's messages that were not sent from a new conversation's box. */
export const unsentHomeKey = (pane: string): string => `${UNSENT_HOME_PREFIX}${pane}`

const SHELL_DRAFT_PREFIX = 'namzu.shell-draft.'

/** Where the box of a conversation or a new one keeps that it holds a command, beside its draft. */
export const shellDraftKey = (owner: string): string => `${SHELL_DRAFT_PREFIX}${owner}`

export const STATE_KEYS: readonly StateKeyDef[] = [
	{
		id: 'ui.home.unsent',
		apart: true,
		scope: 'window',
		match: { prefix: UNSENT_HOME_PREFIX },
		maxBytes: 256 * KIB,
		maxEntries: 20,
		restore: 'always',
	},
	{
		// The place the person used last: a project's id, or `none` for no project.
		id: 'ui.home.place',
		apart: true,
		scope: 'app',
		match: { exact: 'namzu.home-place' },
		maxBytes: 512,
		restore: 'always',
	},
	{
		id: 'ui.sidebar.collapsed',
		scope: 'app',
		match: { exact: 'namzu.sidebar-collapsed' },
		maxBytes: 16,
		restore: 'always',
	},
	{
		id: 'ui.code.wrap',
		apart: true,
		scope: 'app',
		match: { exact: 'namzu.code-wrap' },
		maxBytes: 8,
		restore: 'always',
	},
	{
		// The size each diagram was drawn at, so its room is there before it is drawn again.
		id: 'ui.diagram.sizes',
		apart: true,
		scope: 'app',
		match: { exact: 'namzu.diagram-sizes' },
		maxBytes: 4 * 1024,
		restore: 'always',
	},
	{
		// Whether files are shown with who changed each line.
		id: 'ui.git.blame',
		apart: true,
		scope: 'app',
		match: { exact: 'namzu.git-blame' },
		maxBytes: 8,
		restore: 'always',
	},
	{
		// Whether a new conversation in this project is given a Git worktree of its own.
		id: 'ui.worktree',
		apart: true,
		scope: 'project',
		match: { prefix: 'namzu.worktree.' },
		maxBytes: 8,
		maxEntries: 200,
		restore: 'always',
	},
	{
		// Whether what is typed in the file panel saves itself; kept only when turned off.
		id: 'ui.files.autoSave',
		apart: true,
		scope: 'app',
		match: { exact: 'namzu.files.auto-save' },
		maxBytes: 8,
		restore: 'always',
	},
	{
		id: 'ui.schedule.supported',
		scope: 'app',
		match: { exact: 'namzu.schedule-supported' },
		maxBytes: 8,
		restore: 'always',
	},
	{
		id: 'ui.overview.on',
		scope: 'app',
		match: { exact: 'namzu.overview.on' },
		maxBytes: 8,
		restore: 'always',
	},
	{
		id: 'ui.status-marks.on',
		scope: 'app',
		match: { exact: 'namzu.status-marks.on' },
		maxBytes: 8,
		restore: 'always',
	},
	{
		// Whether the Browser pane shows its development server's log, and how high.
		id: 'ui.serverLog.open',
		apart: true,
		scope: 'app',
		match: { exact: 'namzu.server-log.open' },
		maxBytes: 8,
		restore: 'always',
	},
	{
		id: 'ui.serverLog.height',
		apart: true,
		scope: 'app',
		match: { exact: 'namzu.server-log.height' },
		maxBytes: 8,
		restore: 'always',
	},
	{
		id: 'ui.surface',
		scope: 'app',
		match: { exact: 'namzu.surface' },
		maxBytes: 16,
		restore: 'always',
	},
	{
		id: 'ui.showConversationTabs',
		scope: 'app',
		match: { exact: 'namzu.show-conversation-tabs' },
		maxBytes: 16,
		restore: 'always',
	},
	{
		id: 'ui.conversationTabs',
		scope: 'window',
		match: { exact: 'namzu.conversation-tabs' },
		maxBytes: 64 * KIB,
		restore: 'always',
	},
	{
		id: 'ui.appearance',
		scope: 'app',
		match: { exact: 'namzu.appearance' },
		maxBytes: 32,
		restore: 'always',
	},
	{
		id: 'ui.appearancePrefs',
		scope: 'app',
		match: { exact: 'namzu.appearance-prefs' },
		maxBytes: 4 * KIB,
		restore: 'always',
	},
	{
		id: 'ui.interfaceFont',
		scope: 'app',
		match: { exact: 'namzu.interface-font' },
		maxBytes: 64,
		restore: 'always',
	},
	{
		id: 'usage.limitBudgets',
		scope: 'app',
		match: { exact: 'namzu.limit-budgets' },
		maxBytes: 4 * KIB,
		restore: 'always',
	},
	{
		id: 'usage.lastLimits',
		scope: 'app',
		match: { exact: 'namzu.last-limits' },
		maxBytes: 16 * KIB,
		restore: 'always',
	},
	{
		id: 'ui.sessionPanel.open',
		scope: 'app',
		match: { exact: 'namzu.session-panel-open' },
		maxBytes: 16,
		restore: 'always',
	},
	{
		id: 'ui.sessionPanel.overviewShown',
		scope: 'app',
		match: { exact: 'namzu.overview-panel-shown' },
		maxBytes: 8 * KIB,
		restore: 'always',
	},
	{
		id: 'ui.panes',
		scope: 'window',
		match: { prefix: 'namzu.panes.1.' },
		maxBytes: 8 * KIB,
		maxEntries: 50,
		restore: 'always',
	},
	{
		id: 'changes.display',
		scope: 'app',
		match: { exact: 'namzu.changes.display' },
		maxBytes: KIB,
		restore: 'always',
	},
	{
		// The files a person marked as viewed in a review.
		id: 'changes.viewed',
		scope: 'app',
		match: { prefix: 'namzu.changes.viewed.' },
		maxBytes: 64 * KIB,
		maxEntries: 300,
		restore: 'always',
	},
	{
		id: 'changes.position',
		scope: 'conversation',
		match: { prefix: 'namzu.changes.position.' },
		maxBytes: 64 * KIB,
		maxEntries: 500,
		restore: 'soft',
		ownerOf: after('namzu.changes.position.'),
	},
	{
		// The reverts of a project that can still be taken back from Changes.
		id: 'changes.undo',
		apart: true,
		scope: 'project',
		match: { prefix: 'namzu.changes.undo.' },
		maxBytes: 64 * KIB,
		maxEntries: 200,
		restore: 'always',
	},
	{
		// What each review asked from the app compared against, so its links open in Changes.
		id: 'changes.reviews',
		apart: true,
		scope: 'project',
		match: { prefix: 'namzu.review.' },
		maxBytes: 16 * KIB,
		maxEntries: 200,
		restore: 'always',
	},
	{
		// The review findings the person put aside in a conversation.
		id: 'review.dismissed',
		scope: 'conversation',
		match: { prefix: 'namzu.findings.dismissed.' },
		maxBytes: 64 * KIB,
		maxEntries: 500,
		restore: 'always',
		ownerOf: after('namzu.findings.dismissed.'),
	},
	{
		id: 'browser.tabs',
		scope: 'conversation',
		match: { prefix: BROWSER_TABS_PREFIX },
		maxBytes: 128 * KIB,
		maxEntries: 500,
		restore: 'always',
		ownerOf: after(BROWSER_TABS_PREFIX),
	},
	{
		id: 'conv.presentation',
		scope: 'conversation',
		match: { prefix: 'namzu.workspace.presentation:' },
		maxBytes: 4 * KIB,
		maxEntries: 500,
		restore: 'soft',
		ownerOf: after('namzu.workspace.presentation:'),
	},
	{
		// The last message the reader has seen, which says where the unseen replies begin.
		id: 'conv.seen',
		apart: true,
		scope: 'conversation',
		match: { prefix: 'namzu.conversation.seen:' },
		maxBytes: 512,
		maxEntries: 500,
		restore: 'always',
		ownerOf: after('namzu.conversation.seen:'),
	},
	{
		// The replies the person pinned as chapters, with the names they go by.
		id: 'conv.chapters',
		apart: true,
		keptArchived: true,
		scope: 'conversation',
		match: { prefix: 'namzu.conversation.chapters:' },
		// Sixty chapters with the longest names a person can type, in any script.
		maxBytes: 64 * KIB,
		maxEntries: 500,
		restore: 'always',
		ownerOf: after('namzu.conversation.chapters:'),
	},
	{
		// Words changed in the editor of the person's last message and not sent yet.
		id: 'conv.edit',
		apart: true,
		keptArchived: true,
		scope: 'conversation',
		match: { prefix: 'namzu.conversation.edit:' },
		// A message as long as one can be sent, in any script, and what was named after it.
		maxBytes: 256 * KIB,
		maxEntries: 200,
		restore: 'always',
		ownerOf: after('namzu.conversation.edit:'),
	},
	{
		id: 'conv.panelTabs',
		scope: 'conversation',
		match: { prefix: 'namzu.workspace.files:' },
		maxBytes: 16 * KIB,
		maxEntries: 500,
		restore: 'always',
		ownerOf: after('namzu.workspace.files:'),
	},
	{
		id: 'conv.backgroundTasks',
		scope: 'conversation',
		match: { prefix: 'namzu.background-tasks.1.' },
		maxBytes: 4 * KIB,
		maxEntries: 500,
		restore: 'soft',
		ownerOf: after('namzu.background-tasks.1.'),
	},
	{
		// Questions left beside a conversation that the person skipped, so they stay gone.
		id: 'conv.asides',
		apart: true,
		keptArchived: true,
		scope: 'conversation',
		match: { prefix: 'namzu.asides.' },
		maxBytes: 16 * KIB,
		maxEntries: 500,
		restore: 'always',
		ownerOf: after('namzu.asides.'),
	},
	{
		// Suggested tasks a person started or dismissed, so they are not offered again.
		id: 'conv.tasks',
		apart: true,
		keptArchived: true,
		scope: 'conversation',
		match: { prefix: 'namzu.tasks.' },
		maxBytes: 16 * KIB,
		maxEntries: 500,
		restore: 'always',
		ownerOf: after('namzu.tasks.'),
	},
	{
		// The box holds a command typed after "!", not a message: kept as long as its draft is.
		id: 'conv.shellDraft',
		apart: true,
		keptArchived: true,
		scope: 'conversation',
		match: { prefix: SHELL_DRAFT_PREFIX },
		maxBytes: 8,
		maxEntries: 500,
		restore: 'always',
		ownerOf: after(SHELL_DRAFT_PREFIX),
	},
	{
		id: 'ui.panelWidth',
		scope: 'window',
		match: { prefix: 'namzu.workspace.panel-width:' },
		maxBytes: 32,
		maxEntries: 50,
		restore: 'always',
	},
	{
		// Maximized and full-screen flags of a window, written by the main process only.
		id: 'window.mode',
		scope: 'window',
		match: { prefix: 'window.mode:' },
		maxBytes: 64,
		maxEntries: 50,
		restore: 'always',
	},
]

/** The definition that covers a key, or `undefined` when the key may not be stored. */
export function defineOf(key: string): StateKeyDef | undefined {
	if (typeof key !== 'string' || key.length === 0 || key.length > 300) return undefined
	return STATE_KEYS.find((def) =>
		'exact' in def.match ? def.match.exact === key : key.startsWith(def.match.prefix),
	)
}
